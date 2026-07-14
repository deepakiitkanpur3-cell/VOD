import { FastifyInstance, FastifyRequest } from 'fastify';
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

// Window served for an open-ended range (`bytes=N-`), so a player asking for
// "the rest of the file" gets a chunk rather than the whole remaining video.
const RANGE_WINDOW_BYTES = 1024 * 1024;

// Media tokens authenticate <video>/<img> sub-resource loads, which browsers won't
// send a SameSite=Strict cookie with cross-origin. They are read-only and
// media-only — the authenticate decorator in app.ts rejects them on every other
// route — and are optionally pinned to a single video. That's the whole point: one
// leaking out of a URL (history, Referer, access logs) grants far less than the
// full access token that used to be pasted there.
//
// The TTL has to outlive a viewing session, not just the first byte: <video> reuses
// the same URL for every range request, so a token that expires mid-lecture breaks
// seeking. Two hours is longer than the 15m access token it replaces, but it is
// read-only and scoped to one video, so the leak is strictly less valuable.
const MEDIA_TOKEN_TTL = '2h';

type MediaTokenClaims = { org_id?: string; purpose?: string; video_id?: string };

/**
 * Resolve the org a media sub-resource request is authorised for: httpOnly cookie
 * first (the same-origin path), falling back to a ?token= media token.
 *
 * Returns undefined if neither authenticates — including when the query param holds
 * a perfectly valid *access* token, which is the leak this replaces and is now
 * refused outright.
 *
 * `allowOrgScoped` decides whether an unpinned (org-wide) media token is accepted:
 * false for /stream, so a token minted for video A can never stream video B; true
 * for /thumbnail, because a dashboard grid of N thumbnails would otherwise need N
 * round-trips to mint N per-video tokens.
 */
async function resolveMediaOrg(
  app: FastifyInstance,
  request: FastifyRequest<{ Params: { id: string }; Querystring: { token?: string } }>,
  { allowOrgScoped }: { allowOrgScoped: boolean }
): Promise<string | undefined> {
  try {
    await request.jwtVerify();
    return request.user.org_id;
  } catch {
    // No usable cookie — fall through to the media token.
  }

  const qToken = request.query.token;
  if (!qToken) return undefined;

  let claims: MediaTokenClaims;
  try {
    claims = app.jwt.verify<MediaTokenClaims>(qToken);
  } catch {
    return undefined;
  }

  if (claims.purpose !== 'media' || !claims.org_id) return undefined;

  if (claims.video_id) {
    if (claims.video_id !== request.params.id) return undefined;
  } else if (!allowOrgScoped) {
    return undefined;
  }

  return claims.org_id;
}

/**
 * Parse a single RFC 7233 byte range against a known file size.
 *
 * Returns a clamped {start, end}, the string 'unsatisfiable' (caller must answer
 * 416), or null for a syntactically malformed / multi-range header — which
 * RFC 7233 says to ignore and serve the full body for, rather than reject.
 *
 * Every branch here exists because the naive `split('-')` parse it replaced got
 * it wrong: `bytes=-500` (suffix form — the *last* 500 bytes) parsed to NaN and
 * blew up createReadStream, and `end` was never clamped to EOF, so `bytes=0-<huge>`
 * advertised a Content-Length the stream could never fill and hung the client.
 */
export function parseRange(
  header: string,
  fileSize: number
): { start: number; end: number } | 'unsatisfiable' | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return null;

  const [, startStr, endStr] = match;
  let start: number;
  let end: number;

  if (startStr === '') {
    // Suffix form: `bytes=-N` requests the final N bytes.
    const suffixLength = parseInt(endStr, 10);
    if (!Number.isFinite(suffixLength)) return null;
    if (suffixLength === 0) return 'unsatisfiable';
    start = Math.max(0, fileSize - suffixLength);
    end = fileSize - 1;
  } else {
    start = parseInt(startStr, 10);
    end = endStr === '' ? start + RANGE_WINDOW_BYTES - 1 : parseInt(endStr, 10);
  }

  end = Math.min(end, fileSize - 1);
  if (start > end || start >= fileSize) return 'unsatisfiable';
  return { start, end };
}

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

  // POST /api/videos/media-token
  // Mints the short-lived, read-only token that <video>/<img> URLs carry instead of
  // the full access token. `videoId` pins it to a single video (what the player
  // uses); omitting it returns an org-scoped token, which the dashboard thumbnail
  // grid needs so that rendering N cards doesn't cost N round-trips.
  app.post<{ Body: { videoId?: string } }>(
    '/media-token',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          properties: { videoId: { type: 'string', pattern: UUID_RE.source } },
        },
      },
    },
    async (request, reply) => {
      const videoId = request.body?.videoId;

      // Minting a token pinned to a video the caller can't see would hand them a
      // credential for it, so confirm ownership first. 404 rather than 403, per the
      // house rule against confirming a resource exists to an unauthorised caller.
      if (videoId) {
        const { rows } = await db.query(
          'SELECT 1 FROM videos WHERE id = $1 AND org_id = $2',
          [videoId, request.user.org_id]
        );
        if (rows.length === 0) return reply.status(404).send({ error: 'Video not found' });
      }

      const token = app.jwt.sign(
        {
          sub: request.user.sub,
          org_id: request.user.org_id,
          purpose: 'media' as const,
          ...(videoId ? { video_id: videoId } : {}),
        },
        { expiresIn: MEDIA_TOKEN_TTL }
      );

      return reply.send({ token, expiresIn: MEDIA_TOKEN_TTL });
    }
  );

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

      // Cookie, or a media token pinned to *this* video — an org-scoped media token
      // is not enough to stream, so a token minted for one lecture can't fetch another.
      const orgId = await resolveMediaOrg(app, request, { allowOrgScoped: false });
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
        const range = parseRange(rangeHeader, fileSize);
        if (range === 'unsatisfiable') {
          reply.header('Content-Range', `bytes */${fileSize}`);
          // Content-Type is already the video MIME by this point, and Fastify has
          // no serializer for it — sending a JSON error body without resetting
          // this throws and turns the 416 into a 500.
          reply.header('Content-Type', 'application/json');
          return reply.status(416).send({ error: 'Range not satisfiable' });
        }
        if (range) {
          const { start, end } = range;
          reply.status(206);
          reply.header('Content-Range', `bytes ${start}-${end}/${fileSize}`);
          reply.header('Content-Length', end - start + 1);
          return reply.send(createReadStream(filePath, { start, end }));
        }
        // null → malformed header; fall through and serve the whole file (RFC 7233).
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

      // Org-scoped media tokens are accepted here (unlike /stream): the dashboard
      // renders a grid of thumbnails and would otherwise need one mint per card.
      const orgId = await resolveMediaOrg(app, request, { allowOrgScoped: true });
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
