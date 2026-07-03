import { FastifyInstance } from 'fastify';
import { createReadStream, statSync } from 'fs';
import { extname } from 'path';
import { db } from '../db/client';
import { redis } from '../lib/redis';

const MIME_BY_EXT: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.webm': 'video/webm',
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_HTML = '^[^<>{}\\[\\]]*$';

export async function videoRoutes(app: FastifyInstance) {
  app.addHook('onRequest', app.authenticate);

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
      course: string;
      department: string;
      description?: string;
      language?: string;
    };
  }>(
    '/',
    {
      schema: {
        body: {
          type: 'object',
          required: ['title', 'course', 'department'],
          additionalProperties: false,
          properties: {
            title:       { type: 'string', minLength: 1, maxLength: 200,  pattern: NO_HTML },
            course:      { type: 'string', minLength: 1, maxLength: 20,   pattern: NO_HTML },
            department:  { type: 'string', minLength: 1, maxLength: 100,  pattern: NO_HTML },
            description: { type: 'string',               maxLength: 2000, pattern: NO_HTML },
            language:    { type: 'string', minLength: 1, maxLength: 30,   pattern: NO_HTML },
          },
        },
      },
    },
    async (request, reply) => {
      const {
        title,
        course,
        department,
        description = '',
        language = 'English',
      } = request.body;

      const { rows } = await db.query(
        `INSERT INTO videos (title, course, department, description, language, uploaded_by, org_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING *`,
        [
          title.trim(),
          course.trim().toUpperCase(),
          department.trim(),
          description.trim(),
          language.trim(),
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
      course?: string;
      department?: string;
      description?: string;
      language?: string;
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
            course:      { type: 'string', minLength: 1, maxLength: 20,   pattern: NO_HTML },
            department:  { type: 'string', minLength: 1, maxLength: 100,  pattern: NO_HTML },
            description: { type: 'string',               maxLength: 2000, pattern: NO_HTML },
            language:    { type: 'string', minLength: 1, maxLength: 30,   pattern: NO_HTML },
          },
        },
      },
    },
    async (request, reply) => {
      if (!UUID_RE.test(request.params.id)) {
        return reply.status(400).send({ error: 'Invalid video ID' });
      }

      const { rows: existing } = await db.query(
        'SELECT org_id FROM videos WHERE id = $1',
        [request.params.id]
      );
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
      if (body.course !== undefined)      { fields.push(`course = $${idx++}`);      values.push(body.course.trim().toUpperCase()); }
      if (body.department !== undefined)  { fields.push(`department = $${idx++}`);  values.push(body.department.trim()); }
      if (body.description !== undefined) { fields.push(`description = $${idx++}`); values.push(body.description.trim()); }
      if (body.language !== undefined)    { fields.push(`language = $${idx++}`);    values.push(body.language.trim()); }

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
    const { rows } = await db.query(
      'SELECT org_id FROM videos WHERE id = $1',
      [request.params.id]
    );
    if (rows.length === 0 || rows[0].org_id !== request.user.org_id) {
      return reply.status(404).send({ error: 'Video not found' });
    }
    await db.query('DELETE FROM videos WHERE id = $1', [request.params.id]);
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
}
