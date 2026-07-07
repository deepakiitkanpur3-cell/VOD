import { FastifyInstance } from 'fastify';
import { pipeline } from 'stream/promises';
import { Readable } from 'stream';
import { createWriteStream, mkdirSync } from 'fs';
import { unlink, writeFile, readFile, rm, readdir, stat } from 'fs/promises';
import { join, extname, basename } from 'path';
import { randomUUID } from 'crypto';
import { config } from '../config';
import { db } from '../db/client';
import { redis } from '../lib/redis';
import { writeAuditLog } from '../lib/audit';
import { enterTenantOrg, withCrossTenantLookup } from '../lib/tenant-context';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ALLOWED_MIME = new Set([
  'video/mp4',
  'video/quicktime',
  'video/x-matroska',
  'video/webm',
]);

const VIDEO_MAGIC: Record<string, Buffer[]> = {
  'video/mp4': [
    Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]),
    Buffer.from([0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79, 0x70]),
    Buffer.from([0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6F, 0x6D]),
  ],
  'video/quicktime': [
    Buffer.from([0x00, 0x00, 0x00, 0x14, 0x66, 0x74, 0x79, 0x70]),
  ],
  'video/x-matroska': [
    Buffer.from([0x1A, 0x45, 0xDF, 0xA3]),
  ],
  'video/webm': [
    Buffer.from([0x1A, 0x45, 0xDF, 0xA3]),
  ],
};

// Exported so tests can verify the constant without hard-coding 5242880
export const CHUNK_SIZE  = 5 * 1024 * 1024;  // 5 MB
const SESSION_TTL        = 24 * 60 * 60;      // 24 h
const MAX_CHUNKS         = 5_000;
const MAX_RETRIES        = 3;
const ASSEMBLY_LOCK_TTL  = 60;                // seconds

// Safety margin against sweeping a session whose first chunk is still in
// flight — HSET on the session key always happens before mkdirSync in
// /upload/init, so "session key missing" already implies safe-to-delete, but
// this adds defense-in-depth against any timing pathology.
const ORPHAN_SWEEP_STALE_MS = 10 * 60 * 1000; // 10 minutes

function hasValidMagicBytes(buffer: Buffer, mimetype: string): boolean {
  const signatures = VIDEO_MAGIC[mimetype];
  if (!signatures) return false;
  return signatures.some(sig => buffer.slice(0, sig.length).equals(sig));
}

const ALLOWED_THUMBNAIL_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

const THUMBNAIL_EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png':  '.png',
  'image/webp': '.webp',
};

// WEBP's signature isn't a contiguous prefix (bytes 4-7 are a file-size field),
// so it needs its own check rather than fitting hasValidMagicBytes' simple
// prefix-match shape.
function hasValidImageMagicBytes(buffer: Buffer, mimetype: string): boolean {
  if (mimetype === 'image/jpeg') {
    return buffer.slice(0, 3).equals(Buffer.from([0xFF, 0xD8, 0xFF]));
  }
  if (mimetype === 'image/png') {
    return buffer.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]));
  }
  if (mimetype === 'image/webp') {
    return buffer.slice(0, 4).toString('ascii') === 'RIFF' && buffer.slice(8, 12).toString('ascii') === 'WEBP';
  }
  return false;
}

export async function uploadRoutes(app: FastifyInstance) {
  app.addHook('onRequest', app.authenticate);
  // RLS backstop (migrations/000010): scope every query below to the
  // caller's own org via the app.org_id GUC.
  app.addHook('onRequest', async (request) => {
    enterTenantOrg(request.user.org_id);
  });

  // Parser for raw chunk bodies — scoped to this plugin, does not affect multipart routes
  app.addContentTypeParser(
    'application/octet-stream',
    { parseAs: 'buffer' },
    (_req, body, done) => done(null, body)
  );

  // ─── Legacy single-shot upload (kept intact from Phase 2) ────────────────
  app.post<{ Params: { id: string } }>('/:id/upload', async (request, reply) => {
    const { id } = request.params;

    if (!UUID_RE.test(id)) {
      return reply.status(400).send({ error: 'Invalid video ID' });
    }

    // Unscoped on purpose — this needs the row's real org to tell "doesn't
    // exist" apart from "exists in another org" below (see tenant-context.ts).
    const { rows } = await withCrossTenantLookup(() => db.query(
      'SELECT id, org_id, status FROM videos WHERE id = $1',
      [id]
    ));
    // Cross-org → 404, not 403 (OWASP-08: don't confirm existence to an
    // unauthorized caller), matching every other tenant-scoped route.
    if (rows.length === 0 || rows[0].org_id !== request.user.org_id) {
      return reply.status(404).send({ error: 'Video not found' });
    }
    if (rows[0].status !== 'pending') {
      return reply.status(409).send({ error: 'File already uploaded for this video' });
    }

    const data = await request.file();
    if (!data) return reply.status(400).send({ error: 'No file provided' });

    if (!ALLOWED_MIME.has(data.mimetype)) {
      return reply.status(415).send({
        error: `File type "${data.mimetype}" is not allowed. Use MP4, MOV, MKV, or WebM.`,
      });
    }

    const iter = data.file[Symbol.asyncIterator]();
    const { value: rawChunk, done } = await iter.next();
    const firstChunk: Buffer = done || !rawChunk
      ? Buffer.alloc(0)
      : Buffer.from(rawChunk as Uint8Array);

    if (!hasValidMagicBytes(firstChunk, data.mimetype)) {
      if (!done && iter.return) await iter.return(undefined).catch(() => {});
      return reply.status(415).send({
        error: 'Unsupported file type. Accepted: mp4, mkv, webm, mov',
      });
    }

    mkdirSync(config.uploadDir, { recursive: true });
    const ext = extname(data.filename) || '.mp4';
    const filename = `${randomUUID()}${ext}`;
    const filePath = join(config.uploadDir, filename);

    const combined = Readable.from((async function* () {
      yield firstChunk;
      for await (const chunk of iter) {
        yield chunk as Buffer;
      }
    })());

    let fileSize = 0;
    combined.on('data', (chunk: Buffer) => { fileSize += chunk.length; });

    try {
      await pipeline(combined, createWriteStream(filePath));
    } catch {
      await unlink(filePath).catch(() => {});
      return reply.status(500).send({ error: 'File write failed' });
    }

    if (fileSize > config.maxFileSizeBytes) {
      await unlink(filePath).catch(() => {});
      return reply.status(413).send({ error: 'File exceeds the 10 GB limit' });
    }

    const safeOriginalName = basename(data.filename ?? 'untitled')
      .replace(/[^\w.\-]/g, '_')
      .slice(0, 255);

    const { rows: updated } = await db.query(
      `UPDATE videos
       SET file_path = $1, file_size_bytes = $2, original_filename = $3,
           status = 'ready'
       WHERE id = $4
       RETURNING *`,
      [filePath, fileSize, safeOriginalName, id]
    );

    // Best-effort: an audit write failure shouldn't fail an upload that
    // already succeeded — logged with context instead.
    writeAuditLog({
      orgId:        request.user.org_id,
      actorId:      request.user.sub,
      action:       'video.upload',
      resourceType: 'video',
      resourceId:   id,
      metadata:     { fileSizeBytes: fileSize, originalFilename: safeOriginalName },
      ip:           request.ip,
      userAgent:    request.headers['user-agent'],
    }).catch((err) => request.log.error({ err }, 'audit log write failed (video.upload)'));

    return reply.send(updated[0]);
  });

  // ─── Thumbnail upload (optional, user-supplied — no auto-extraction) ──────
  app.post<{ Params: { id: string } }>('/:id/thumbnail', async (request, reply) => {
    const { id } = request.params;
    if (!UUID_RE.test(id)) {
      return reply.status(400).send({ error: 'Invalid video ID' });
    }

    // Unscoped on purpose — needs the row's real org to tell "doesn't exist"
    // apart from "exists in another org" below (see tenant-context.ts).
    const { rows } = await withCrossTenantLookup(() => db.query(
      'SELECT org_id, thumbnail_path FROM videos WHERE id = $1',
      [id]
    ));
    // Cross-org → 404, matching every other tenant-scoped route.
    if (rows.length === 0 || rows[0].org_id !== request.user.org_id) {
      return reply.status(404).send({ error: 'Video not found' });
    }

    const data = await request.file();
    if (!data) return reply.status(400).send({ error: 'No file provided' });

    if (!ALLOWED_THUMBNAIL_MIME.has(data.mimetype)) {
      return reply.status(415).send({
        error: `Image type "${data.mimetype}" is not allowed. Use JPEG, PNG, or WebP.`,
      });
    }

    const buffer = await data.toBuffer();
    if (buffer.length > config.maxThumbnailSizeBytes) {
      return reply.status(413).send({ error: 'Thumbnail exceeds the 5 MB limit' });
    }
    if (!hasValidImageMagicBytes(buffer, data.mimetype)) {
      return reply.status(415).send({ error: 'Unsupported image type. Accepted: JPEG, PNG, WebP' });
    }

    const thumbnailDir = join(config.uploadDir, 'thumbnails');
    mkdirSync(thumbnailDir, { recursive: true });
    const filename = `${randomUUID()}${THUMBNAIL_EXT_BY_MIME[data.mimetype]}`;
    const filePath = join(thumbnailDir, filename);
    await writeFile(filePath, buffer);

    const previousPath: string | null = rows[0].thumbnail_path;
    await db.query('UPDATE videos SET thumbnail_path = $1 WHERE id = $2', [filePath, id]);

    // Best-effort cleanup of the replaced file — a leftover orphan thumbnail
    // is harmless disk usage, not a correctness or security issue.
    if (previousPath) {
      await unlink(previousPath).catch(() => {});
    }

    return reply.status(200).send({ ok: true });
  });

  // ─── Resumable chunked upload ─────────────────────────────────────────────

  // POST /api/videos/:id/upload/init
  app.post<{
    Params: { id: string };
    Body: {
      totalChunks: number;
      originalFilename: string;
      mimetype: string;
      fileSizeBytes: number;
    };
  }>(
    '/:id/upload/init',
    {
      schema: {
        body: {
          type: 'object',
          required: ['totalChunks', 'originalFilename', 'mimetype', 'fileSizeBytes'],
          additionalProperties: false,
          properties: {
            totalChunks:      { type: 'integer', minimum: 1, maximum: MAX_CHUNKS },
            originalFilename: { type: 'string', minLength: 1, maxLength: 255 },
            mimetype:         { type: 'string', minLength: 1 },
            fileSizeBytes:    { type: 'number', minimum: 1 },
          },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params;
      if (!UUID_RE.test(id)) return reply.status(400).send({ error: 'Invalid video ID' });

      const { totalChunks, originalFilename, mimetype, fileSizeBytes } = request.body;

      if (!ALLOWED_MIME.has(mimetype)) {
        return reply.status(415).send({ error: `Mimetype "${mimetype}" is not allowed.` });
      }

      // Unscoped on purpose — this only checks uploaded_by, not org, and
      // needs to see the row regardless of the caller's own org to make that
      // distinction (see tenant-context.ts).
      const { rows } = await withCrossTenantLookup(() => db.query(
        'SELECT id, uploaded_by, status FROM videos WHERE id = $1',
        [id]
      ));
      if (rows.length === 0) return reply.status(404).send({ error: 'Video not found' });
      if (rows[0].uploaded_by !== request.user.sub) return reply.status(403).send({ error: 'Forbidden' });
      if (rows[0].status !== 'pending') {
        return reply.status(409).send({ error: 'File already uploaded for this video' });
      }

      const uploadId   = randomUUID();
      const sessionKey = `upload:session:${uploadId}`;
      const chunksKey  = `upload:chunks:${uploadId}`;

      await redis.hset(sessionKey, {
        videoId:          id,
        totalChunks:      String(totalChunks),
        originalFilename,
        mimetype,
        fileSizeBytes:    String(fileSizeBytes),
        createdAt:        new Date().toISOString(),
        ownerId:          request.user.sub,
      });
      await redis.expire(sessionKey, SESSION_TTL);
      // Seed TTL on the chunks Set key; EXPIRE on a non-existent key is a no-op,
      // so we re-apply it after every SADD in the chunk route too.
      await redis.expire(chunksKey, SESSION_TTL);

      mkdirSync(join(config.uploadDir, 'tmp', uploadId), { recursive: true });

      return reply.status(201).send({ uploadId, chunkSizeBytes: CHUNK_SIZE });
    }
  );

  // POST /api/videos/:id/upload/chunk
  // bodyLimit must exceed CHUNK_SIZE — Fastify's default 1MB would reject 2-5 MB chunks
  app.post<{ Params: { id: string } }>(
    '/:id/upload/chunk',
    { bodyLimit: CHUNK_SIZE + 1024 * 1024 }, // CHUNK_SIZE (5MB) + 1MB headroom
    async (request, reply) => {
    const { id } = request.params;
    if (!UUID_RE.test(id)) return reply.status(400).send({ error: 'Invalid video ID' });

    const uploadId   = request.headers['x-upload-id'] as string | undefined;
    const rawIndex   = request.headers['x-chunk-index'] as string | undefined;
    const chunkIndex = rawIndex !== undefined ? parseInt(rawIndex, 10) : NaN;

    if (!uploadId || isNaN(chunkIndex) || chunkIndex < 0) {
      return reply.status(400).send({ error: 'Missing or invalid X-Upload-Id / X-Chunk-Index headers' });
    }

    const sessionKey = `upload:session:${uploadId}`;
    const session    = await redis.hgetall(sessionKey);

    // A genuinely nonexistent uploadId and one that exists but belongs to a
    // different video/owner must be indistinguishable — same status code AND
    // same message — otherwise the response itself confirms a given uploadId
    // is real to a caller who has no right to it (the same "don't leak
    // existence" principle applied to org-scoped reads elsewhere).
    const sessionInvalid = () =>
      reply.status(410).send({ error: 'Upload session expired. Please start a new upload.' });

    if (!session || !session.videoId) {
      return sessionInvalid();
    }

    if (session.videoId !== id) {
      return sessionInvalid();
    }

    // Matches the ownership check already on GET /:id/upload/status — this
    // route was missing it, letting any authenticated user post chunks into
    // someone else's in-progress upload session if they obtained its uploadId.
    if (session.ownerId !== request.user.sub) {
      return sessionInvalid();
    }

    const totalChunks = parseInt(session.totalChunks, 10);

    if (chunkIndex >= totalChunks) {
      return reply.status(400).send({ error: 'Chunk index out of range' });
    }

    const chunkData = request.body as Buffer;
    if (!Buffer.isBuffer(chunkData) || chunkData.length === 0) {
      return reply.status(400).send({ error: 'Empty chunk body' });
    }

    // Magic byte validation preserved from Phase 2 — runs on chunk 0 only
    if (chunkIndex === 0) {
      if (!hasValidMagicBytes(chunkData, session.mimetype)) {
        await redis.del(sessionKey, `upload:chunks:${uploadId}`);
        await rm(join(config.uploadDir, 'tmp', uploadId), { recursive: true, force: true });
        return reply.status(415).send({ error: 'Unsupported file type. Accepted: mp4, mkv, webm, mov' });
      }
    }

    const partPath  = join(config.uploadDir, 'tmp', uploadId, `${chunkIndex}.part`);
    await writeFile(partPath, chunkData);

    const chunksKey = `upload:chunks:${uploadId}`;
    await redis.sadd(chunksKey, String(chunkIndex));
    await redis.expire(chunksKey, SESSION_TTL);

    const receivedCount = await redis.scard(chunksKey);

    if (receivedCount === totalChunks) {
      // Lock the assembly trigger — a retried/duplicate send of the final
      // chunk can otherwise race two concurrent requests both past the
      // receivedCount check, and the loser would try to read .part files the
      // winner already deleted. All chunks are on disk either way once we
      // get here, so a request that loses the lock just reports completion
      // rather than re-doing (or racing) the file concatenation.
      const lockKey = `upload:assembling:${uploadId}`;
      const acquiredLock = await redis.set(lockKey, '1', 'EX', ASSEMBLY_LOCK_TTL, 'NX');
      if (!acquiredLock) {
        return reply.send({ complete: true, videoId: id, status: 'ready' });
      }

      try {
        await assembleUpload(uploadId, session, totalChunks, id, app.log, {
          orgId:     request.user.org_id,
          actorId:   request.user.sub,
          ip:        request.ip,
          userAgent: request.headers['user-agent'],
        });
      } catch (err) {
        app.log.error({ err, uploadId, videoId: id, event: 'assembly_failed' });
        // Release the lock (don't just wait out its TTL) so an immediate
        // retry — resending the last chunk, per the error message below —
        // isn't needlessly blocked. Session/chunks state is left intact on
        // purpose so that retry can succeed.
        await redis.del(lockKey);
        return reply.status(500).send({ error: 'File assembly failed. Retry by re-sending the last chunk.' });
      }
      return reply.send({ complete: true, videoId: id, status: 'ready' });
    }

    const receivedChunks = (await redis.smembers(chunksKey))
      .map(Number)
      .sort((a, b) => a - b);
    return reply.send({ receivedChunks, totalChunks });
  });

  // GET /api/videos/:id/upload/status
  app.get<{ Params: { id: string }; Querystring: { uploadId?: string } }>(
    '/:id/upload/status',
    async (request, reply) => {
      const { id } = request.params;
      if (!UUID_RE.test(id)) return reply.status(400).send({ error: 'Invalid video ID' });

      const { uploadId } = request.query;
      if (!uploadId) return reply.status(400).send({ error: 'Missing uploadId query parameter' });

      const sessionKey = `upload:session:${uploadId}`;
      const session    = await redis.hgetall(sessionKey);

      // Same non-distinguishability requirement as POST /:id/upload/chunk —
      // one status code and message for "doesn't exist" / "wrong video" /
      // "not yours", so the response can't confirm a given uploadId is real.
      const sessionNotFound = () =>
        reply.status(404).send({ error: 'No active upload session found' });

      if (!session || !session.videoId) return sessionNotFound();
      if (session.videoId !== id) return sessionNotFound();
      if (session.ownerId !== request.user.sub) return sessionNotFound();

      const chunksKey = `upload:chunks:${uploadId}`;
      const receivedChunks = (await redis.smembers(chunksKey))
        .map(Number)
        .sort((a, b) => a - b);

      return reply.send({
        uploadId,
        receivedChunks,
        totalChunks: parseInt(session.totalChunks, 10),
        createdAt:   session.createdAt,
      });
    }
  );
}

// ── Assembly helper ───────────────────────────────────────────────────────────

async function assembleUpload(
  uploadId:    string,
  session:     Record<string, string>,
  totalChunks: number,
  videoId:     string,
  log:         FastifyInstance['log'],
  auditCtx:    { orgId: string; actorId: string; ip: string; userAgent: string | undefined }
): Promise<void> {
  const ext       = extname(session.originalFilename) || '.mp4';
  const filename  = `${randomUUID()}${ext}`;
  const finalPath = join(config.uploadDir, filename);
  const tmpDir    = join(config.uploadDir, 'tmp', uploadId);

  let totalSize = 0;
  const src = Readable.from((async function* () {
    for (let i = 0; i < totalChunks; i++) {
      const data = await readFile(join(tmpDir, `${i}.part`));
      totalSize += data.length;
      yield data;
    }
  })());

  await pipeline(src, createWriteStream(finalPath));

  const safeOriginalName = basename(session.originalFilename)
    .replace(/[^\w.\-]/g, '_')
    .slice(0, 255);

  await db.query(
    `UPDATE videos
     SET file_path = $1, file_size_bytes = $2, original_filename = $3,
         status = 'ready', updated_at = NOW()
     WHERE id = $4`,
    [finalPath, totalSize, safeOriginalName, videoId]
  );

  await rm(tmpDir, { recursive: true, force: true });
  await redis.del(`upload:session:${uploadId}`, `upload:chunks:${uploadId}`);

  log.info({ event: 'upload_completed', videoId, uploadId, fileSizeBytes: totalSize });

  // Best-effort: an audit write failure shouldn't fail an upload that already
  // succeeded — logged with context instead.
  writeAuditLog({
    orgId:        auditCtx.orgId,
    actorId:      auditCtx.actorId,
    action:       'video.upload',
    resourceType: 'video',
    resourceId:   videoId,
    metadata:     { uploadId, fileSizeBytes: totalSize, originalFilename: safeOriginalName },
    ip:           auditCtx.ip,
    userAgent:    auditCtx.userAgent,
  }).catch((err) => log.error({ err }, 'audit log write failed (video.upload)'));
}

// ── Orphaned tmp-dir sweep ────────────────────────────────────────────────────
// A crashed/failed assembly (disk full, process killed mid-run) leaves both
// the Redis session state and the tmp/<uploadId> dir intact on purpose, so a
// client retry can resume — but if the client never retries, the Redis keys
// eventually TTL out while the tmp dir on disk never gets swept. Same for a
// session that never received a single chunk after /init created its dir.
// Registered on a periodic interval by server.ts (not by buildApp() itself,
// so it doesn't spin up background timers in every test that builds an app).
export async function sweepOrphanedUploads(log: FastifyInstance['log']): Promise<void> {
  const tmpRoot = join(config.uploadDir, 'tmp');

  let entries: string[];
  try {
    entries = await readdir(tmpRoot);
  } catch {
    return; // tmp dir doesn't exist yet — nothing to sweep
  }

  for (const uploadId of entries) {
    const dirPath = join(tmpRoot, uploadId);
    try {
      const dirStat = await stat(dirPath);
      if (Date.now() - dirStat.mtimeMs < ORPHAN_SWEEP_STALE_MS) continue;

      const sessionExists = await redis.exists(`upload:session:${uploadId}`);
      if (sessionExists) continue;

      await rm(dirPath, { recursive: true, force: true });
      log.info({ event: 'orphan_upload_swept', uploadId });
    } catch (err) {
      log.warn({ err, uploadId, event: 'orphan_sweep_entry_failed' });
    }
  }
}

// Re-export MAX_RETRIES so tests can assert retry behaviour without hard-coding
export { MAX_RETRIES };
