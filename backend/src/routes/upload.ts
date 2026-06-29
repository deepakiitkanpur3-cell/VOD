import { FastifyInstance } from 'fastify';
import { pipeline } from 'stream/promises';
import { Readable } from 'stream';
import { createWriteStream, mkdirSync } from 'fs';
import { unlink } from 'fs/promises';
import { join, extname, basename } from 'path';
import { randomUUID } from 'crypto';
import { config } from '../config';
import { db } from '../db/client';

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

function hasValidMagicBytes(buffer: Buffer, mimetype: string): boolean {
  const signatures = VIDEO_MAGIC[mimetype];
  if (!signatures) return false;
  return signatures.some(sig => buffer.slice(0, sig.length).equals(sig));
}

export async function uploadRoutes(app: FastifyInstance) {
  app.addHook('onRequest', app.authenticate);

  // POST /api/videos/:id/upload
  app.post<{ Params: { id: string } }>('/:id/upload', async (request, reply) => {
    const { id } = request.params;

    // FIX 2: reject invalid UUIDs before any DB query
    if (!UUID_RE.test(id)) {
      return reply.status(400).send({ error: 'Invalid video ID' });
    }

    const { rows } = await db.query(
      'SELECT id, status FROM videos WHERE id = $1',
      [id]
    );
    if (rows.length === 0) return reply.status(404).send({ error: 'Video not found' });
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

    // FIX 4: read first chunk only to validate magic bytes; do not buffer the whole file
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

    // Reconstruct full stream: prepend firstChunk so no bytes are lost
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

    // FIX 5: sanitize original filename before storing in DB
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

    return reply.send(updated[0]);
  });
}
