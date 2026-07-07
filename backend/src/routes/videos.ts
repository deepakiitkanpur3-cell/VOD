import { FastifyInstance } from 'fastify';
import { createReadStream, statSync } from 'fs';
import { extname } from 'path';
import { db } from '../db/client';
import { redis } from '../lib/redis';
import { writeAuditLog } from '../lib/audit';
import { enterTenantOrg, withCrossTenantLookup } from '../lib/tenant-context';

const MIME_BY_EXT: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.webm': 'video/webm',
};

const THUMBNAIL_MIME_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_HTML = '^[^<>{}\\[\\]]*$';

export async function videoRoutes(app: FastifyInstance) {
  app.addHook('onRequest', app.authenticate);
  // RLS backstop (migrations/000010): every query below now runs on a
  // connection scoped to the caller's own org via the app.org_id GUC.
  app.addHook('onRequest', async (request) => {
    enterTenantOrg(request.user.org_id);
  });

  // GET /api/videos
  app.get('/', async (request, reply) => {
    const { rows } = await db.query(
      'SELECT * FROM videos WHERE org_id = $1 ORDER BY created_at DESC',
      [request.user.org_id]
    );
    return reply.send(rows);
  });

  // GET /api/videos/:id
  app.get<{ Params: { id: string } }>('/:id', async (request, reply) => {
    if (!UUID_RE.test(request.params.id)) {
      return reply.status(400).send({ error: 'Invalid video ID' });
    }
    const { rows } = await db.query(
      'SELECT * FROM videos WHERE id = $1 AND org_id = $2',
      [request.params.id, request.user.org_id]
    );
    // 404 regardless of whether the ID belongs to another org or doesn't
    // exist at all — a 403 would confirm the row exists elsewhere.
    if (rows.length === 0) return reply.status(404).send({ error: 'Video not found' });
    return reply.send(rows[0]);
  });

  // GET /api/videos/:id/status — narrow read for frontend polling
  app.get<{ Params: { id: string } }>('/:id/status', async (request, reply) => {
    if (!UUID_RE.test(request.params.id)) {
      return reply.status(400).send({ error: 'Invalid video ID' });
    }
    const { rows } = await db.query(
      'SELECT id, status, updated_at AS "updatedAt" FROM videos WHERE id = $1 AND org_id = $2',
      [request.params.id, request.user.org_id]
    );
    if (rows.length === 0) return reply.status(404).send({ error: 'Video not found' });
    return reply.send(rows[0]);
  });

  // POST /api/videos — create metadata record, returns id for the upload step
  app.post<{
    Body: {
      title: string;
      description?: string;
    };
  }>(
    '/',
    {
      schema: {
        body: {
          type: 'object',
          required: ['title'],
          additionalProperties: false,
          properties: {
            title:       { type: 'string', minLength: 1, maxLength: 200,  pattern: NO_HTML },
            description: { type: 'string',               maxLength: 2000, pattern: NO_HTML },
          },
        },
      },
    },
    async (request, reply) => {
      const {
        title,
        description = '',
      } = request.body;

      const { rows } = await db.query(
        `INSERT INTO videos (title, description, uploaded_by, org_id)
         VALUES ($1, $2, $3, $4)
         RETURNING *`,
        [
          title.trim(),
          description.trim(),
          request.user.sub,
          request.user.org_id,
        ]
      );

      return reply.status(201).send(rows[0]);
    }
  );

  // PATCH /api/videos/:id — update metadata; status field is internal-only
  app.patch<{
    Params: { id: string };
    Body: {
      title?: string;
      description?: string;
    };
  }>(
    '/:id',
    {
      schema: {
        body: {
          type: 'object',
          minProperties: 1,
          additionalProperties: false,
          properties: {
            title:       { type: 'string', minLength: 1, maxLength: 200,  pattern: NO_HTML },
            description: { type: 'string',               maxLength: 2000, pattern: NO_HTML },
          },
        },
      },
    },
    async (request, reply) => {
      if (!UUID_RE.test(request.params.id)) {
        return reply.status(400).send({ error: 'Invalid video ID' });
      }

      // Unscoped on purpose — this needs the row's *real* org to tell
      // "doesn't exist" apart from "exists in another org" below, so it
      // deliberately looks across the tenant boundary (see tenant-context.ts).
      const { rows: existing } = await withCrossTenantLookup(() => db.query(
        'SELECT org_id FROM videos WHERE id = $1',
        [request.params.id]
      ));
      // Cross-org → 404 (don't confirm the video exists in another org).
      // Same-org, any user → allowed: every user in an org is an admin of
      // that org's shared video library, not just the original uploader.
      if (existing.length === 0 || existing[0].org_id !== request.user.org_id) {
        return reply.status(404).send({ error: 'Video not found' });
      }

      const body = request.body;
      const fields: string[] = [];
      const values: unknown[] = [];
      let idx = 1;

      if (body.title !== undefined)       { fields.push(`title = $${idx++}`);       values.push(body.title.trim()); }
      if (body.description !== undefined) { fields.push(`description = $${idx++}`); values.push(body.description.trim()); }

      fields.push('updated_at = NOW()');
      values.push(request.params.id);

      const { rows } = await db.query(
        `UPDATE videos SET ${fields.join(', ')} WHERE id = $${idx} RETURNING *`,
        values
      );

      return reply.send(rows[0]);
    }
  );

  // DELETE /api/videos/:id
  app.delete<{ Params: { id: string } }>('/:id', async (request, reply) => {
    if (!UUID_RE.test(request.params.id)) {
      return reply.status(400).send({ error: 'Invalid video ID' });
    }
    // Fetch before delete to enforce org scoping (OWASP-08: IDOR prevention).
    // Cross-org → 404; same-org, any user → allowed (org-wide management).
    // Unscoped lookup deliberately crosses the tenant boundary — the
    // cross-org branch below needs the row's real org to audit-log against.
    const { rows } = await withCrossTenantLookup(() => db.query(
      'SELECT org_id FROM videos WHERE id = $1',
      [request.params.id]
    ));
    if (rows.length === 0) {
      return reply.status(404).send({ error: 'Video not found' });
    }
    if (rows[0].org_id !== request.user.org_id) {
      // Genuinely exists, just not in the caller's org — worth an audit trail
      // entry (unlike the plain "doesn't exist at all" case above, which is
      // just noise). Logged under the resource's actual org, not the caller's.
      writeAuditLog({
        orgId:        rows[0].org_id,
        actorId:      request.user.sub,
        action:       'video.delete.denied_cross_org',
        resourceType: 'video',
        resourceId:   request.params.id,
        ip:           request.ip,
        userAgent:    request.headers['user-agent'],
      }).catch((err) => request.log.error({ err }, 'audit log write failed (video.delete.denied_cross_org)'));
      return reply.status(404).send({ error: 'Video not found' });
    }
    await db.query('DELETE FROM videos WHERE id = $1', [request.params.id]);
    // Best-effort: an audit write failure shouldn't block a delete the caller
    // is authorized to make — logged with context above/below instead.
    writeAuditLog({
      orgId:        request.user.org_id,
      actorId:      request.user.sub,
      action:       'video.delete',
      resourceType: 'video',
      resourceId:   request.params.id,
      ip:           request.ip,
      userAgent:    request.headers['user-agent'],
    }).catch((err) => request.log.error({ err }, 'audit log write failed (video.delete)'));
    return reply.status(204).send();
  });

  // POST /api/videos/:id/view — records a watch-time ping from the player.
  // Called periodically (every ~15s, see VideoPlayerClient.tsx's flush
  // interval) + on pause/unmount, not once per full playback, so a single
  // call is always a short duration.
  app.post<{ Params: { id: string }; Body: { watchDurationSec: number } }>(
    '/:id/view',
    {
      schema: {
        body: {
          type: 'object',
          required: ['watchDurationSec'],
          additionalProperties: false,
          properties: {
            // Real pings are ~15s of accumulated delta at most; 60 gives
            // headroom without leaving room to fabricate hours per call.
            watchDurationSec: { type: 'integer', minimum: 1, maximum: 60 },
          },
        },
      },
    },
    async (request, reply) => {
      if (!UUID_RE.test(request.params.id)) {
        return reply.status(400).send({ error: 'Invalid video ID' });
      }

      const { rows } = await db.query(
        'SELECT id FROM videos WHERE id = $1 AND org_id = $2',
        [request.params.id, request.user.org_id]
      );
      if (rows.length === 0) return reply.status(404).send({ error: 'Video not found' });

      // Throttle to roughly the real flush cadence, per user+video. A
      // fastify-rate-limit route config can't key on request.user here (the
      // plugin's global onRequest hook runs before this route's own
      // app.authenticate hook, so request.user isn't populated yet) — so this
      // is a manual Redis NX check instead. Faster-than-cadence calls no-op
      // silently (204, no insert) rather than erroring, since the frontend's
      // own fire-and-forget recordView() ignores failures anyway.
      const throttleKey = `view-throttle:${request.user.sub}:${request.params.id}`;
      const allowed = await redis.set(throttleKey, '1', 'EX', 10, 'NX');
      if (!allowed) return reply.status(204).send();

      await db.query(
        "INSERT INTO video_views (video_id, watch_duration_sec, source) VALUES ($1, $2, 'live')",
        [request.params.id, request.body.watchDurationSec]
      );

      return reply.status(204).send();
    }
  );
}

// Separate plugin — no blanket authenticate hook so the <video> element can stream.
// Auth is enforced manually: cookie OR ?token= query param (needed because browsers
// don't send SameSite=Strict cookies for cross-origin media sub-resource loads).
export async function streamRoutes(app: FastifyInstance) {
  app.get<{ Params: { id: string }; Querystring: { token?: string } }>(
    '/:id/stream',
    async (request, reply) => {
      if (!UUID_RE.test(request.params.id)) {
        return reply.status(400).send({ error: 'Invalid video ID' });
      }

      // Verify JWT from cookie or query param, capturing org_id from whichever
      // path actually verified — the query-param branch doesn't populate
      // request.user, so org_id has to come from the decoded payload directly.
      let orgId: string | undefined;
      try {
        await request.jwtVerify();
        orgId = request.user.org_id;
      } catch {
        const qToken = (request.query as { token?: string }).token;
        if (qToken) {
          try {
            const payload = app.jwt.verify<{ org_id: string }>(qToken);
            orgId = payload.org_id;
          } catch { /* invalid token */ }
        }
      }
      if (!orgId) return reply.status(401).send({ error: 'Unauthorized' });
      enterTenantOrg(orgId);

      const { rows } = await db.query(
        'SELECT file_path, status FROM videos WHERE id = $1 AND org_id = $2',
        [request.params.id, orgId]
      );
      if (rows.length === 0) return reply.status(404).send({ error: 'Video not found' });
      if (rows[0].status !== 'ready' || !rows[0].file_path) {
        return reply.status(409).send({ error: 'Video not ready' });
      }

      const filePath: string = rows[0].file_path;
      let fileSize: number;
      try {
        fileSize = statSync(filePath).size;
      } catch {
        return reply.status(404).send({ error: 'Video file not found on disk' });
      }

      const rangeHeader = request.headers.range;
      const contentType = MIME_BY_EXT[extname(filePath).toLowerCase()] ?? 'video/mp4';
      // helmet defaults to same-origin; override here so <video> on localhost:3000
      // can fetch the stream from localhost:4000 (JWT-protected via ?token=)
      reply.header('Cross-Origin-Resource-Policy', 'cross-origin');
      reply.header('Accept-Ranges', 'bytes');
      reply.header('Content-Type', contentType);

      if (rangeHeader) {
        const [startStr, endStr] = rangeHeader.replace(/bytes=/, '').split('-');
        const start = parseInt(startStr, 10);
        const end = endStr ? parseInt(endStr, 10) : Math.min(start + 1024 * 1024 - 1, fileSize - 1);
        const chunkSize = end - start + 1;
        reply.status(206);
        reply.header('Content-Range', `bytes ${start}-${end}/${fileSize}`);
        reply.header('Content-Length', chunkSize);
        return reply.send(createReadStream(filePath, { start, end }));
      }

      reply.header('Content-Length', fileSize);
      return reply.send(createReadStream(filePath));
    }
  );

  // Same cookie-or-token auth as /stream — <img> subresource loads have the
  // same SameSite cross-origin quirk as <video>.
  app.get<{ Params: { id: string }; Querystring: { token?: string } }>(
    '/:id/thumbnail',
    async (request, reply) => {
      if (!UUID_RE.test(request.params.id)) {
        return reply.status(400).send({ error: 'Invalid video ID' });
      }

      let orgId: string | undefined;
      try {
        await request.jwtVerify();
        orgId = request.user.org_id;
      } catch {
        const qToken = (request.query as { token?: string }).token;
        if (qToken) {
          try {
            const payload = app.jwt.verify<{ org_id: string }>(qToken);
            orgId = payload.org_id;
          } catch { /* invalid token */ }
        }
      }
      if (!orgId) return reply.status(401).send({ error: 'Unauthorized' });
      enterTenantOrg(orgId);

      const { rows } = await db.query(
        'SELECT thumbnail_path FROM videos WHERE id = $1 AND org_id = $2',
        [request.params.id, orgId]
      );
      if (rows.length === 0 || !rows[0].thumbnail_path) {
        return reply.status(404).send({ error: 'No thumbnail for this video' });
      }

      const filePath: string = rows[0].thumbnail_path;
      let fileSize: number;
      try {
        fileSize = statSync(filePath).size;
      } catch {
        return reply.status(404).send({ error: 'Thumbnail file not found on disk' });
      }

      const contentType = THUMBNAIL_MIME_BY_EXT[extname(filePath).toLowerCase()] ?? 'image/jpeg';
      reply.header('Cross-Origin-Resource-Policy', 'cross-origin');
      reply.header('Content-Type', contentType);
      reply.header('Content-Length', fileSize);
      return reply.send(createReadStream(filePath));
    }
  );
}
