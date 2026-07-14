# Security Audit — VOD Platform (IIT Kanpur)
**Date:** 2026-06-30  
**Scope:** Full codebase — Fastify backend (`/backend`) + Next.js 14 frontend (`/frontend`)  
**Auditor:** Claude Code (automated static analysis)

---

## Executive Summary

The VOD platform has solid foundations: parameterized SQL throughout, bcrypt with cost-12, single-use refresh token rotation with Redis-backed replay detection, and a global error handler that masks stack traces. The most serious open issues are a missing file-size cap on chunked uploads (allowing >10 GB ingestion), the full JWT access token being leaked in stream URLs and server logs, and default admin credentials hard-coded in the seed file. Authorization is generally sound on write paths (PATCH/DELETE check `uploaded_by`), but read paths expose every video to every authenticated user, and the chunk-upload route omits the ownership re-check that the init route already does. There is no transcoding pipeline; uploaded files go directly to `status = 'ready'`.

---

## Findings

### HIGH

---

#### H1 — Chunked upload bypasses the 10 GB file size limit

- **Severity:** HIGH
- **Location:** `backend/src/routes/upload.ts` — `assembleUpload()`, lines 325–363
- **Issue:** The `maxFileSizeBytes` limit (10 GB) is enforced by the multipart plugin for single-shot uploads, but chunked uploads use a raw `application/octet-stream` parser and the assembly function never checks the accumulated `totalSize` against the limit. `MAX_CHUNKS = 5 000 × 5 MB = 25 GB` is the actual ceiling.
- **Fix:** After `await pipeline(src, createWriteStream(finalPath))` in `assembleUpload`, add:
  ```typescript
  if (totalSize > config.maxFileSizeBytes) {
    await unlink(finalPath).catch(() => {});
    await db.query("UPDATE videos SET status = 'error' WHERE id = $1", [videoId]);
    throw new Error('File exceeds 10 GB limit');
  }
  ```

---

#### H2 — Full JWT access token exposed as a URL query parameter

- **Severity:** HIGH
- **Location:** `frontend/src/app/dashboard/videos/[id]/_components/VideoPlayerClient.tsx` line 11; `backend/src/routes/videos.ts` lines 208–216
- **Issue:** The full session access token is appended as `?token=<JWT>` to the video stream URL used by the `<video>` element. This token appears in: Nginx/CloudFront access logs, browser history, `Referer` headers sent to CDN/analytics, and any `window.location` read.
- **Fix:** Create a narrow, short-lived (60-second TTL) signed "stream token" that encodes only `{ sub, videoId }` instead of reusing the full access token. Alternatively, generate a time-limited presigned URL server-side and redirect through it.

---

#### H3 — Hardcoded default admin credentials committed to repository

- **Severity:** HIGH
- **Location:** `backend/src/db/seed.ts`, lines 11–12
- **Issue:** `email: 'admin@iitk.ac.in'`, `password: 'iitk@vod2026'` are committed in source. Running `npm run seed` in any environment creates a predictable account.
- **Fix:** Remove hardcoded credentials. Accept the initial admin password via a CLI prompt or `SEED_ADMIN_PASSWORD` environment variable, and fail loudly if unset.

---

### MEDIUM

---

#### M1 — `GET /api/videos` returns ALL videos with no per-user or per-tenant scoping

- **Severity:** MEDIUM
- **Location:** `backend/src/routes/videos.ts`, lines 20–25 and 28–37
- **Issue:** `SELECT * FROM videos` has no `WHERE uploaded_by = $1` clause. Any authenticated user can list and read every video in the database regardless of ownership. In a multi-department or multi-organization deployment this is cross-tenant data exposure and constitutes IDOR on the read path (OWASP-A01).
- **Fix:** Add `WHERE uploaded_by = $1` for the default case, or implement a RBAC check (`admin` sees all, `operator` sees own) branching on `request.user.role`.

---

#### M2 — Chunk upload route does not re-verify session ownership

- **Severity:** MEDIUM
- **Location:** `backend/src/routes/upload.ts`, lines 216–286 (POST `/:id/upload/chunk`)
- **Issue:** The `/upload/init` route stores `ownerId: request.user.sub` in the Redis session and checks `uploaded_by` before creating the session. The `/upload/chunk` route retrieves the session and checks `session.videoId === id` (line 238) but never checks `session.ownerId === request.user.sub`. Any authenticated user who discovers a valid `uploadId` can inject arbitrary data into another user's upload session.
- **Fix:** After line 240, add:
  ```typescript
  if (session.ownerId !== request.user.sub) {
    return reply.status(403).send({ error: 'Forbidden' });
  }
  ```

---

#### M3 — `redis.keys()` blocking scan in refresh token replay-detection hot path

- **Severity:** MEDIUM
- **Location:** `backend/src/routes/auth.ts`, line 211
- **Issue:** `await redis.keys(`refresh:${userId}:*`)` is O(N) across the entire Redis keyspace. Redis is single-threaded; this call blocks all other Redis operations during enumeration. In a high-traffic deployment this causes cascading latency spikes.
- **Fix:** Replace with `SCAN` with a cursor loop, or maintain a per-user index: a Redis Set `user_refresh_index:{userId}` that tracks active `tokenId` values, enabling O(1) revoke-all.

---

#### M4 — `script-src 'unsafe-inline' 'unsafe-eval'` in Content-Security-Policy

- **Severity:** MEDIUM
- **Location:** `frontend/next.config.ts`, line 27
- **Issue:** Both `unsafe-inline` and `unsafe-eval` are present in `script-src`, which completely neutralizes XSS protection that CSP would otherwise provide. The comment in the file acknowledges this as a "production hardening step."
- **Fix:** Implement nonce-based CSP. Generate a cryptographically random nonce per request in `middleware.ts`, inject it into both the `<script>` nonce attribute and the `script-src 'nonce-{nonce}' 'strict-dynamic'` header value, removing both `unsafe-*` directives.

---

#### M5 — Rate limiting bypassed when deployed behind a reverse proxy

- **Severity:** MEDIUM
- **Location:** `backend/src/app.ts`, line 32 (global limit); `backend/src/routes/auth.ts`, line 119 (login `keyGenerator`)
- **Issue:** `request.ip` returns the proxy's IP (`127.0.0.1`) when Fastify runs behind nginx or a cloud load balancer without `trustProxy` configured. All users share a single rate-limit bucket; per-IP protections on login are completely ineffective.
- **Fix:**
  ```typescript
  const app = Fastify({ logger: opts.logger ?? true, trustProxy: true });
  ```

---

#### M6 — No per-route rate limiting on video creation and chunked upload init

- **Severity:** MEDIUM
- **Location:** `backend/src/routes/videos.ts`, line 53 (`POST /api/videos`); `backend/src/routes/upload.ts`, line 145 (`POST /:id/upload/init`)
- **Issue:** Both endpoints have only the global 100 req/min limit. An authenticated attacker could create hundreds of video metadata records per minute (filling the DB) or create hundreds of Redis upload sessions each with 24-hour TTL (filling Redis memory).
- **Fix:** Add per-route rate limits:
  ```typescript
  config: { rateLimit: { max: 20, timeWindow: '1 hour', keyGenerator: (req) => req.user.sub } }
  ```

---

#### M7 — Server filesystem path (`file_path`) returned to clients in API responses

- **Severity:** MEDIUM
- **Location:** `backend/src/routes/videos.ts`, lines 22 and 33 (`SELECT * FROM videos`); `frontend/src/lib/api.ts`, line 12
- **Issue:** `SELECT *` returns `file_path` (e.g., `/home/deepak/Desktop/VOD/backend/uploads/uuid.mp4`) to all authenticated clients, leaking the server's full directory structure.
- **Fix:** Replace `SELECT *` with explicit column lists, excluding `file_path` from all client-facing responses. The stream route can look it up internally when needed.

---

### LOW

---

#### L1 — Logout uses `jwt.decode()` (no signature verification) instead of `jwt.verify()`

- **Severity:** LOW
- **Location:** `backend/src/routes/auth.ts`, line 253
- **Issue:** A forged JWT with an arbitrary `sub` and `tokenId` could delete any Redis key `refresh:{sub}:{tokenId}` without presenting a properly signed token.
- **Fix:** Replace `app.jwt.decode(refreshCookie)` with a try/catch around `app.jwt.verify(refreshCookie)`.

---

#### L2 — Uploaded file extension derived from browser-supplied filename, not validated MIME type

- **Severity:** LOW
- **Location:** `backend/src/routes/upload.ts`, line 100 (single-shot) and line 333 (chunked assembly)
- **Issue:** A user can submit a valid MP4 with a multipart filename of `exploit.php`, causing the stored file to be saved as `<uuid>.php`. If a future reverse proxy ever serves the upload directory statically, executable extensions will be present on disk.
- **Fix:**
  ```typescript
  const EXT_BY_MIME: Record<string, string> = {
    'video/mp4': '.mp4', 'video/quicktime': '.mov',
    'video/x-matroska': '.mkv', 'video/webm': '.webm',
  };
  const ext = EXT_BY_MIME[mimetype] ?? '.mp4';
  ```

---

#### L3 — Missing `additionalProperties: false` on login and user-creation schemas

- **Severity:** LOW
- **Location:** `backend/src/routes/auth.ts`, line 129; `backend/src/routes/users.ts`, line 24
- **Issue:** Extra fields in the login and user-creation request bodies are silently accepted, permitting parameter pollution.
- **Fix:** Add `additionalProperties: false` to both schemas.

---

#### L4 — `logo_url` field accepts any string with no URL validation

- **Severity:** LOW
- **Location:** `backend/src/routes/auth.ts`, line 75
- **Issue:** Any string up to 2048 characters is accepted. If the backend ever fetches or renders this URL it becomes an SSRF or stored-XSS vector.
- **Fix:** Add `format: 'uri'` (with `ajv-formats`) and validate in the handler that the scheme is `https://`.

---

#### L5 — Email fields lack `format: 'email'` validation

- **Severity:** LOW
- **Location:** `backend/src/routes/auth.ts`, lines 74 (register) and 131 (login); `backend/src/routes/users.ts`, line 27
- **Issue:** Any non-empty string up to 254 characters is accepted as an email address.
- **Fix:** Enable `ajv-formats` in Fastify and add `format: 'email'` to all email field schemas.

---

#### L6 — Tmp upload directory not cleaned up on assembly failure

- **Severity:** LOW
- **Location:** `backend/src/routes/upload.ts`, lines 273–278 (catch block in chunk route)
- **Issue:** When `assembleUpload` throws, the catch block logs and returns 500 but leaves `uploads/tmp/{uploadId}/` on disk indefinitely, leaking disk space on repeated failures.
- **Fix:** In the catch block add:
  ```typescript
  await rm(join(config.uploadDir, 'tmp', uploadId), { recursive: true, force: true }).catch(() => {});
  ```

---

#### L7 — Redis runs without authentication

- **Severity:** LOW
- **Location:** `docker-compose.yml` (no `requirepass`); `backend/src/lib/redis.ts`, line 4
- **Issue:** The Redis instance is configured with no password. Network isolation is the only protection. A compromised host or misconfigured firewall exposes all refresh tokens and upload sessions.
- **Fix:** Set `requirepass <strong-password>` in `redis.conf` (or `--requirepass` in the Docker command) and update `REDIS_URL` accordingly.

---

#### L8 — Declared `fileSizeBytes` not validated against actual assembled size

- **Severity:** LOW
- **Location:** `backend/src/routes/upload.ts`, `assembleUpload()` — no comparison between `session.fileSizeBytes` and `totalSize`
- **Issue:** Clients can declare any `fileSizeBytes` in the init request. The actual assembled size is stored without comparing against the declared value, enabling misleading storage metrics.
- **Fix:** After assembly, log a warning if `totalSize !== Number(session.fileSizeBytes)`. The authoritative value is already `totalSize` so this is an integrity check, not an enforcement gap.

---

#### L9 — DB connection pool has no explicit size or timeout limits

- **Severity:** LOW
- **Location:** `backend/src/db/client.ts`, line 4
- **Issue:** `new Pool(config.db)` uses `pg` defaults (max 10 connections, no `connectionTimeoutMillis` or `idleTimeoutMillis`). Under load a slow query cascade could exhaust the pool and stall all requests.
- **Fix:**
  ```typescript
  export const db = new Pool({
    ...config.db,
    max: 20,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
  });
  ```

---

### INFO

---

#### I1 — No transcoding pipeline; `status = 'ready'` set immediately on upload

- **Severity:** INFO
- **Location:** `backend/src/routes/upload.ts`, line 135 (single-shot) and line 356 (chunked assembly)
- **Issue:** Both upload paths set `status = 'ready'` immediately after the raw file is written. The `'transcoding'` and `'error'` statuses exist in the DB schema and are queried in analytics, but no process ever writes them. The frontend polls for `status === 'ready'` (which appears instantly) while displaying a "transcoding" spinner that users never see. When a real FFmpeg/HLS pipeline is added, the upload route should set `status = 'transcoding'` and the transcoding worker should update it to `'ready'` or `'error'`.

---

#### I2 — Logout revokes only the current session, not all sessions

- **Severity:** INFO
- **Location:** `backend/src/routes/auth.ts`, lines 251–269
- **Issue:** `POST /api/auth/logout` deletes only the single `refresh:{userId}:{tokenId}` key. Other active sessions on other devices remain valid. This is intentional ("sign out of this device") but should be documented. Consider adding `POST /api/auth/logout/all` for incident response.

---

#### I3 — `/health` endpoint is publicly accessible without authentication

- **Severity:** INFO
- **Location:** `backend/src/app.ts`, line 77
- **Issue:** `GET /health` returns `{"status":"ok"}` with no auth, exposing service liveness to the public internet.
- **Fix:** Limit access to the internal network via reverse-proxy ACL in production.

---

#### I4 — `init.sql` at project root contains an obsolete, incompatible schema

- **Severity:** INFO
- **Location:** `/home/deepak/Desktop/VOD/init.sql`
- **Issue:** This file describes a completely different schema (`owner_id`, `storage_key`, `visibility`, a separate `refresh_tokens` table, etc.) that does not match what the backend queries. Running it in production would create the wrong tables. The actual schema is `backend/src/db/schema.sql` plus migrations `001_add_registration_fields.sql` and `002_add_video_views.sql`.
- **Fix:** Delete or clearly mark `init.sql` as obsolete to avoid accidental deployment.

---

#### I5 — `analytics/page.tsx` exports `revalidate = 60` while calling `cookies()`

- **Severity:** INFO
- **Location:** `frontend/src/app/analytics/page.tsx`, line 7
- **Issue:** In Next.js App Router, calling `cookies()` forces dynamic rendering, making `revalidate = 60` a no-op. The directive implies intent for ISR caching that never activates.
- **Fix:** Remove `export const revalidate = 60` or restructure to pass the token via props if ISR caching is genuinely desired.

---

#### I6 — Dashboard/analytics/team layouts fall back to a hardcoded user on auth failure

- **Severity:** INFO
- **Location:** `frontend/src/app/dashboard/layout.tsx` line 12; `frontend/src/app/analytics/layout.tsx` line 7; `frontend/src/app/team/layout.tsx` line 7
- **Issue:** `user ?? { id: '', email: 'admin@iitk.ac.in', role: 'admin' }` renders `admin@iitk.ac.in` in the Sidebar if `api.me()` fails. The underlying pages correctly redirect to `/login`, so users never see this in practice. However, the hardcoded fallback leaks an internal email address and is misleading for future maintainers.
- **Fix:** Add `if (!user) redirect('/login')` in each layout, and remove the hardcoded fallback object.

---

## Prioritized Fix List

| # | Finding | File(s) | Effort |
|---|---------|---------|--------|
| 1 | H1 — Add 10 GB total size check in `assembleUpload` | `upload.ts` | 5 lines |
| 2 | H3 — Remove hardcoded seed credentials | `seed.ts` | env var |
| 3 | M2 — Add `ownerId` check to chunk upload route | `upload.ts` | 2 lines |
| 4 | M5 — Add `trustProxy: true` to Fastify options | `app.ts` | 1 line |
| 5 | M7 — Replace `SELECT *` with explicit column lists | `videos.ts` | 3 queries |
| 6 | L6 — Clean up tmp dir on assembly failure | `upload.ts` | 2 lines |
| 7 | L3 — Add `additionalProperties: false` to login/user schemas | `auth.ts`, `users.ts` | 2 lines |
| 8 | M6 — Add per-route rate limits on video create and upload init | `videos.ts`, `upload.ts` | config block |
| 9 | L2 — Derive stored file extension from MIME type, not filename | `upload.ts` | lookup table |
| 10 | L1 — Use `jwt.verify()` in logout instead of `jwt.decode()` | `auth.ts` | 3 lines |
| 11 | H2 — Replace full JWT stream token with narrow short-lived video token | `videos.ts`, `VideoPlayerClient.tsx` | Medium |
| 12 | M1 — Add per-user video scoping to `GET /api/videos` | `videos.ts` | WHERE clause |
| 13 | M3 — Replace `redis.keys()` with `SCAN` or user-indexed sets | `auth.ts` | Medium |
| 14 | L7 — Configure Redis `requirepass` | `docker-compose.yml` | config change |
| 15 | L5 — Add `format: 'email'` to all email field schemas | `auth.ts`, `users.ts` | `ajv-formats` |
| 16 | L4 — Add `format: 'uri'` + `https://` validation to `logo_url` | `auth.ts` | Low |
| 17 | L9 — Configure DB pool limits and timeouts | `db/client.ts` | config change |
| 18 | M4 — Nonce-based CSP replacing `unsafe-inline`/`unsafe-eval` | `next.config.ts`, `middleware.ts` | High effort |
| 19 | I4 — Delete obsolete `init.sql` from project root | `init.sql` | Trivial |
| 20 | I6 — Add `redirect('/login')` to dashboard/analytics/team layouts | Layout files | Low |

---

## Coverage Summary

| Area | Status | Notes |
|------|--------|-------|
| Authentication & Session | Good with gaps | Refresh rotation solid; stream token pattern is weak |
| Authorization | Partial | Write paths check ownership; read paths do not scope by user |
| Input Validation | Good | `additionalProperties: false` missing on 2 schemas; no email format |
| File Upload Security | Good with gaps | Magic bytes checked; 10 GB cap not enforced on chunked path |
| Rate Limiting | Partial | Login/register protected; video CRUD and upload init unprotected |
| Security Headers | Good with gaps | Helmet + Next.js headers solid; CSP weakened by `unsafe-*` |
| Database | Excellent | All queries parameterized; no raw concatenation; pool unconfigured |
| Redis | Good with gaps | TTLs set; no auth; `KEYS` O(N) scan in hot path |
| Error Handling | Excellent | Global handler masks all 5xx; 4xx sends only `error.message` |
| CORS | Excellent | Single-origin, credentials mode correct, explicit allowed headers |
| Transcoding | Not implemented | Direct pending→ready; `transcoding` status is dead code |
| Frontend | Good | No `dangerouslySetInnerHTML`; no secrets in client code; open redirects absent; CSP weakened by `unsafe-*` |
