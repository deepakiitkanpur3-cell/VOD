# Full-Codebase Audit — VOD Platform (IIT Kanpur LMS)

**Date:** 2026-07-03
**Scope:** `backend/src` (Fastify + TS + Postgres + Redis) and `frontend/src` (Next.js 14/16 App Router). Phase 3 (S3, transcoder, CloudFront) is explicitly out of scope — it does not exist in this codebase.
**Method:** Every file cited below was opened and read directly; no route, table, or dependency claim in this document is inferred without a file:line citation. Where something could not be verified, that is stated explicitly rather than assumed.

---

## Step 1 — Reconnaissance

### Backend tree (`backend/src`)
```
app.ts, app.test.ts
config.ts, config.test.ts
server.ts
db/client.ts, db/schema.sql, db/seed.ts
lib/redis.ts
routes/auth.ts, auth.test.ts
routes/videos.ts, videos.test.ts
routes/upload.ts, upload.test.ts, chunked-upload.test.ts
routes/analytics.ts
routes/users.ts, users.test.ts
__tests__/integration/auth.timing.test.ts
__tests__/security/security.regression.test.ts
types.d.ts
```
Plus `backend/migrations/001_add_registration_fields.sql`, `002_add_video_views.sql`, `003_add_video_views_source.sql` — **these live outside `db/schema.sql` and are not folded back into it** (see Bug B-1).

### Frontend tree (`frontend/src`) — relevant app/business logic only
`app/{login,register,team,analytics,dashboard,upload/{details,file}}`, `app/dashboard/videos/[id]`, `components/Sidebar.tsx`, `lib/api.ts`. All routes are Next.js Server Components reading the `vod_token` cookie via `next/headers` — no client-side token storage.

### Routes/controllers found (19 total, all registered in `backend/src/app.ts:70-77`)
Auth (`/api/auth`): `POST /register`, `POST /login`, `GET /me`, `POST /refresh`, `POST /logout`
Videos (`/api/videos`): `GET /`, `GET /:id`, `GET /:id/status`, `POST /`, `PATCH /:id`, `DELETE /:id`, `POST /:id/view`, `GET /:id/stream`
Upload (`/api/videos`): `POST /:id/upload`, `POST /:id/upload/init`, `POST /:id/upload/chunk`, `GET /:id/upload/status`
Analytics (`/api/analytics`): `GET /`, `GET /watch-time`, `GET /watch-time/:videoId`
Users (`/api/users`): `GET /`, `POST /`
Plus `GET /health` (`app.ts:77`, unauthenticated, no side effects).

### Schema vs. code cross-check
- `db/schema.sql:1-44` declares only `users` and `videos`. **It does not declare `video_views`**, which `routes/videos.ts:216`, `routes/analytics.ts` (5 queries) all depend on. That table only exists via `migrations/002_add_video_views.sql` and the `source` column via `003_add_video_views_source.sql`, neither applied by the `db:schema` npm script (`package.json: "db:schema": "psql ... -f src/db/schema.sql"`). See B-1.
- Every column referenced in queries (`title, course, department, description, language, status, file_path, file_size_bytes, original_filename, uploaded_by, created_at, updated_at` on `videos`; `id, email, password_hash, role, username, org_name, phone, logo_url, created_at` on `users`) exists in schema.sql or migration 001. No dead/unused columns found on either table.
- **No `tenant_id`/`org_id` column exists on `videos` at all**, and `org_name` on `users` is a free-text label, not a foreign key to any organizations table. This is structural, not a query bug — see S-1.

### Dependency CVE check (Step 1.4 — actually installed versions, not just declared ranges)
Ran `npm audit --production` against the real lockfile-resolved `node_modules`, then confirmed the two most consequential findings by reading `package.json` directly off disk:

| Package | Installed | Severity | Advisory |
|---|---|---|---|
| `fast-jwt` (via `@fastify/jwt@8.0.1`) | **4.0.5** | Critical | GHSA-3j8v-cgw4-2g6q and 4 related CVEs (empty-HMAC-secret bypass, `iss`/`crit` claim bypass, cache-key collision, stateful-regex DoS) |
| `fastify` | 4.29.1 | High (transitively via `@fastify/ajv-compiler`, `fast-json-stringify`, `fast-uri`) | Multiple, only fixed in Fastify v5 line |
| `next` (frontend) | 16.2.9 | Moderate | via bundled `postcss` (top-level `postcss` is 8.5.15, already patched — audit flags a nested copy bundled inside `next`'s own build toolchain; not independently confirmed to be reachable at runtime) |

This matches and reconfirms `project_security_status` memory: fast-jwt is still on the vulnerable 4.0.5, deferred pending a coordinated Fastify v4→v5 migration. Not re-litigated further here except where it changes severity of a specific route (see S-6).

---

## Step 2 — Bug Report

| Severity | File:Line | Description | Trigger Condition | Suggested Fix |
|---|---|---|---|---|
| **Critical** | `backend/src/db/schema.sql` (whole file) vs. `backend/migrations/002_add_video_views.sql`, `003_add_video_views_source.sql` | `schema.sql` — the file the `db:schema` npm script runs to provision a database from scratch — never creates `video_views` or its `source` column. Any fresh environment (new dev machine, CI, disaster recovery restore) built via `npm run db:schema` boots an app that 500s on `POST /:id/view` and every analytics endpoint (`relation "video_views" does not exist`). | Run `npm run db:schema` against an empty database, then hit any analytics or view-tracking route. | Fold migrations 002/003 into `schema.sql` (or adopt a real migration runner — see Architecture Q5) so one command produces a complete, current schema. |
| **Critical** | `backend/src/routes/videos.ts:20-25`, `:28-38`; `backend/src/routes/users.ts:9-17`; `backend/src/routes/analytics.ts` (all 3 handlers) | Every list/read endpoint queries with zero tenant or ownership filter (`SELECT * FROM videos ORDER BY created_at DESC`; `SELECT id, email, role, created_at FROM users ORDER BY created_at ASC`). There is no `tenant_id`/`org_id` column anywhere in the schema, so this cannot be fixed by adding a `WHERE` clause alone — it requires a data-model change. See S-1 for the security framing; listed here too because it is also a plain logic bug: the dashboard literally labels this "N videos **in your library**" (`frontend/src/app/dashboard/page.tsx:31`) while showing every organization's videos. | Register two separate accounts (two different `org_name`s), log in as either, hit `GET /api/videos` or view `/dashboard`. | Add an `organizations` table + `org_id` FK on `users` and `videos`; scope every SELECT by `req.user.org_id`. |
| **High** | `backend/src/routes/users.ts:36-38` combined with `backend/src/routes/auth.ts:94-95` | `POST /register` hardcodes every self-registered account to `role = 'admin'`. There is no code path that produces a non-admin registrant. The `request.user.role !== 'admin'` gate on `users.ts:10` and `:36` is therefore not a real privilege boundary for any self-service registrant — it only matters for accounts created via `POST /api/users` by an existing admin (chicken-and-egg: the first admin of an org always comes from unrestricted self-registration). | Register a brand-new account, call `GET /api/users` — succeeds and lists every user in the database, not just same-org ones (compounds with the Critical finding above). | Decide whether "admin" should be scoped per-org (requires the same `org_id` model) before the role check is meaningful at all. |
| **High** | `backend/src/routes/videos.ts:228-291` (`streamRoutes`) | `GET /:id/stream` verifies only that the JWT is valid (cookie or `?token=`) — it never checks `uploaded_by` or any org relationship between the requesting user and the video. Any authenticated user from any org can stream any `ready` video by GUID. | Log in as user B, take a video ID belonging to user A/another org, `GET /api/videos/:id/stream` — 200 with the video bytes. | Add the same ownership/org check used in PATCH/DELETE, or (if videos are meant to be org-wide readable) scope by org instead of by individual uploader. |
| **Medium** | `backend/src/routes/videos.ts:190-222` (`POST /:id/view`) | No rate limiting and no per-viewer/session dedup on the watch-time ping. Any authenticated user can call this in a tight loop with `watchDurationSec` up to 86400 per call, inflating a video's analytics arbitrarily. Global rate limit is 100 req/min (`app.ts:32`), which still allows ~144,000 fabricated seconds/minute per caller. | `for i in {1..90}; do curl -X POST .../view -d '{"watchDurationSec":86400}'; done` inside the global rate-limit window. | Add a per-video-per-user-per-minute cap, or derive duration server-side from session state instead of trusting the client-reported value. |
| **Medium** | `backend/src/routes/upload.ts:271-279` | If `assembleUpload` throws (disk full, permission error, partial `.part` file), the handler returns 500 but **leaves the video row's `status` at whatever it was before** (still `pending`) while Redis chunk state is also left intact "so the client can retry." If the client never retries (tab closed, user gives up), the video is stuck in `pending` forever with orphaned `.part` files on disk and an orphaned Redis session that will eventually TTL out (24h) — but the temp files on disk are never cleaned up even after that TTL, since nothing sweeps `UPLOAD_DIR/tmp/*`. | Kill the process (or fill the disk) mid-assembly on the final chunk, then don't retry. | Add a periodic sweep of `tmp/<uploadId>` dirs whose Redis session key no longer exists. |
| **Medium** | `backend/src/routes/upload.ts:263` (`writeFile(partPath, chunkData)`) | Concurrent re-sends of the *same* chunk index (e.g. a client retry racing a slow-but-successful original request) both `writeFile` to the same `.part` path with no lock; the loser's write is silently overwritten, which is actually fine for identical data — but if `receivedCount === totalChunks` is evaluated by both requests concurrently (both do `SCARD` after their own `SADD`), assembly could theoretically be triggered twice in a race, and the second `assembleUpload` call for the same `uploadId` runs after the first has already `rm`'d the tmp dir and `del`'d the Redis keys, so its `readFile(join(tmpDir, ...))` calls fail with ENOENT. That failure is caught (`upload.ts:274`) and returns a 500 to the second caller — but the first caller already got a success response and the video is correctly `ready`. Net effect: a spurious 500 on one of two racing duplicate-chunk requests, not data loss, but worth closing. | Fire two identical chunk-index requests for the last chunk back-to-back (e.g. a flaky-network double-submit). | Guard assembly with a Redis lock (`SET assembling:<uploadId> NX EX 30`) so only one caller proceeds past the `receivedCount === totalChunks` check. |
| **Low** | `backend/src/routes/videos.ts:41-51` (`GET /:id/status`) | No ownership/org check (unlike PATCH/DELETE) — any authenticated user can poll any video's `status`/`updatedAt` by GUID. Low severity because it leaks only a status enum and a timestamp, not content, but it's inconsistent with the rest of the file's access pattern. | `GET /api/videos/<foreign-id>/status` as any authenticated user. | Add the same ownership check used elsewhere, or explicitly document this route as intentionally org-wide-readable. |
| **Low** | `backend/src/config.ts:11-12` | `DB_USER`/`DB_PASSWORD` silently fall back to hardcoded defaults (`vodadmin` / `vod_dev_2026`) with **no startup guard**, unlike `JWT_SECRET` which `server.ts:5-13` explicitly refuses to boot on the default value. If `.env` is missing or misconfigured in any non-dev environment, the app starts anyway against whatever DB those defaults happen to reach, rather than failing loudly. | Deploy without `DB_PASSWORD` set. | Add the same class of startup assertion used for `JWT_SECRET` to the DB credentials. |
| **Low** | `docker-compose.yml:12-23` | `pgadmin` service ships with hardcoded default credentials (`admin@local.dev` / `admin`) and `PGADMIN_CONFIG_SERVER_MODE: "False"`, exposed on host port 5050. Fine for a local dev convenience tool (which is clearly the intent — no `postgres` service is even defined in this compose file, so it must be pointing at a natively-running DB), but it's the kind of file that gets copy-pasted into a shared/staging compose stack verbatim. | `docker compose up`, browse to `:5050`, log in with the credentials committed in the file. | At minimum, comment that this file is dev-only, or move creds to `.env`-sourced vars with no committed default. |

---

## Step 3 — Security Audit (OWASP Top 10, instances actually found)

### A01:2021 — Broken Access Control
This is the dominant class of finding in this codebase.

1. **Missing tenant isolation on every list/read endpoint.**
   - **File:Line:** `backend/src/routes/videos.ts:20-25` (`GET /`), `:28-38` (`GET /:id`), `:41-51` (`GET /:id/status`); `backend/src/routes/users.ts:9-17` (`GET /`); `backend/src/routes/analytics.ts:10-57, 61-149, 153-200` (all three handlers).
   - **Exploit scenario:** Register account #1 with `org_name: "IIT Kanpur"`, upload a video. Register account #2 with `org_name: "Random College"`. Log in as account #2, `GET /api/videos` — the response includes every video ever created by every org on the instance, including titles/descriptions/status. `GET /api/users` similarly returns every registered user's email across every org (since role is always `admin`, the "admin only" guard is satisfied trivially). `GET /api/analytics` returns storage/department/status aggregates blended across all orgs.
   - **Severity:** Critical. This is a product marketed (per project scope) as serving multiple institutions via API — cross-tenant data exposure is the single most damaging class of bug possible here.
   - **Remediation:** Add `organizations`/`org_id`, FK it onto `users` and `videos`, and add `WHERE org_id = $1` to every query above, keyed off `request.user.org_id` (would need to be embedded in the JWT payload at issuance, `routes/auth.ts:28-31`).

2. **`GET /:id/stream` has no ownership/org check.**
   - **File:Line:** `backend/src/routes/videos.ts:228-291`.
   - **Exploit scenario:** Any authenticated user, from any org, who obtains or guesses another org's video UUID (36 chars, but IDs are frequently visible in UI/URLs/logs and are not otherwise secret) can stream that video's full content — this is the actual content-serving path, more damaging than the metadata leak above.
   - **Severity:** High.
   - **Remediation:** Same org-scoping fix as above, applied to this route's DB query at `videos.ts:252-255`.

3. **Self-registration always grants `role: 'admin'`, making the admin gate on `/api/users` a rubber stamp.**
   - **File:Line:** `backend/src/routes/auth.ts:94-95` (hardcoded `'admin'` in the INSERT); `backend/src/routes/users.ts:10, 36`.
   - **Severity:** High (feeds directly into finding #1's user-listing exposure).
   - **Remediation:** See B-3 in the bug table — needs the org model before a role check can mean anything.

### A02:2021 — Cryptographic Failures / Sensitive Data Exposure
- **Stream token passed as a URL query parameter.** `frontend/src/app/dashboard/videos/[id]/_components/VideoPlayerClient.tsx:206` builds `.../stream?token=<jwt>` and `backend/src/routes/videos.ts:242-249` accepts it. JWTs in URLs land in server access logs, browser history, and (per the code's own comment at `app.ts:26-28`) are needed specifically because `SameSite=Strict` cookies aren't sent cross-origin for media sub-resource loads. This is a deliberate, commented tradeoff, not an oversight — but it is a real exposure path (15-minute access token, so blast radius is time-bounded).
  - **Severity:** Medium (mitigated by the 15-min TTL on the access token, `routes/auth.ts:11`).
  - **Remediation:** If frontend/backend can share a top-level domain, switch to `SameSite=Lax` for this cookie specifically, or proxy the stream through the Next.js server (which already holds the cookie) instead of hitting the Fastify origin directly from the browser.

### A04:2021 — Insecure Design
- **No tenant/organization entity in the data model at all**, despite the product's stated purpose of serving multiple institutions via API (see `project_vod_iitk` scope: "offer the product to other colleges via REST API"). This isn't a missing `WHERE` clause bug so much as a missing table — the two `videos`/`users` tables were designed for a single-tenant deployment and every subsequent feature (analytics, team list, video library) was built on top of that assumption. Restated here under A04 because it's a design-level gap, not a single fixable line.

### A05:2021 — Security Misconfiguration
- **`DB_USER`/`DB_PASSWORD` hardcoded defaults with no startup validation** — `backend/src/config.ts:11-12`, contrast with the `JWT_SECRET` guard at `backend/src/server.ts:5-13`. See bug table (Low).
- **fast-jwt@4.0.5 still installed** (confirmed by reading `node_modules/fast-jwt/package.json` directly, not just `package.json` ranges) — `GHSA-3j8v-cgw4-2g6q` and related. Per `project_security_status` memory this was investigated in depth already: the specific vulnerable code paths (async key resolver, JWKS, regex claim allow-lists) are not used by this app's static-secret configuration (`app.ts:38-41`), so it's a real-but-currently-unreachable finding rather than an active exploit path. Restating here only because the audit brief asked to verify, not assume — confirmed still on 4.0.5, not upgraded since the last audit.

### A07:2021 — Identification and Authentication Failures
- **No per-route rate limit on `POST /api/auth/refresh`, `POST /api/auth/logout`, or `GET /api/auth/me`** — `backend/src/routes/auth.ts:190, 249, 180`. Only the global 100 req/min (`app.ts:32`) applies. `/login` (5/15min, `auth.ts:115-127`) and `/register` (3/hour, `auth.ts:63`) both have explicit tighter limits; `/refresh` does not, despite being the other classic brute-force/abuse target for an auth system. Exploitability is low (requires a syntactically valid, unexpired refresh JWT to even reach the Redis lookup), but it's an inconsistency worth closing given the brief's explicit ask to verify rate limiting on every auth endpoint.
  - **Severity:** Medium.
  - **Remediation:** Add a per-IP or per-user rate limit config to `/refresh` matching the sensitivity of `/login`.

### Verified as correctly in place (per the brief's explicit "known prior fixes" checklist)
- **Timing-safe login comparison:** `backend/src/routes/auth.ts:9, 149-150` — `DUMMY_HASH` is a real `bcrypt.hashSync` output computed at module load, and `bcrypt.compare` always runs against either the real or dummy hash. Confirmed still in place; `__tests__/security/security.regression.test.ts:61-106` actively regression-tests the timing gap is < 50ms.
- **JWT not accessible to client JS:** confirmed no `localStorage`/`sessionStorage` token usage anywhere in `frontend/src/lib/api.ts` or the Next.js pages read above — all auth is via `httpOnly` cookies (`auth.ts:14-22`) read server-side via `next/headers` `cookies()` (`dashboard/page.tsx:11-12`, `videos/[id]/page.tsx:10-11`).
- **fast-jwt version:** checked directly — **still 4.0.5, not patched.** (Listed under A05 above rather than claimed fixed — this is the one item on the checklist that is *not* in the state the brief hints prior work claimed.)
- **Row-Level Security "enforced at the DB layer":** **not found.** `grep`'d the entire `backend/` tree for `ROW LEVEL SECURITY` / `CREATE POLICY` / `ENABLE ROW` — zero matches. There is no RLS anywhere, and (per A04 above) no tenant column for RLS to even key off of. This checklist item is not just unverifiable — it is verifiably absent. Whatever produced the framing that RLS was "enforced," it is not reflected in the current schema or any migration.

---

## Step 4 — Data Flow Documentation

### POST /api/auth/register
```
Request → [helmet] → [cors] → [global rate-limit 100/min] → [route rate-limit 3/hr/IP]
  → [schema validation] → handler → DB (SELECT dup check, INSERT) → Redis (SET refresh token)
  → Response
```
- Auth check: none (public endpoint).
- Input validation: Fastify JSON-schema (`auth.ts:65-77`) — `org_name`/`username`/`email`/`password`/`phone` required, `additionalProperties: false`, `username` pattern-restricted to `[a-zA-Z0-9_-]`, `password` 8-128 chars. No HTML/script character exclusion on `org_name` (unlike video `title`) — stored as-is; rendered in the frontend only as plain JSX text, so no XSS path observed, but inconsistent with the video-title hardening pattern.
- DB queries: (1) `SELECT id FROM users WHERE email = $1 OR username = $2` (dup check); (2) `INSERT INTO users (...) RETURNING id, email, username, org_name, role` — `role` hardcoded `'admin'`.
- Redis: `SET refresh:<userId>:<tokenId> ... EX 604800`.
- Error paths: 409 on duplicate email/username (message: `"Email or username already registered"` — no internal leak); schema violations → 400 with Fastify's default validation message (field names only, no internals); anything else → global error handler (`app.ts:60-67`) collapses to generic 500.
- Side effects: sets `vod_token`/`vod_refresh` cookies (`auth.ts:103-107`).

### POST /api/auth/login
```
Request → [helmet] → [cors] → [global rate-limit] → [route rate-limit 5/15min/IP, keyed by request.ip]
  → [schema validation] → handler → DB (SELECT by email) → bcrypt.compare (real or dummy hash)
  → Redis (SET refresh token) → Response
```
- Auth check: none (this issues the auth).
- Input validation: `email` maxLength 254, `password` 1-128 chars (`auth.ts:130-137`); no format validation on email beyond length (accepts any string — will simply never match a stored row, not itself a vuln).
- DB queries: `SELECT id, email, password_hash, role FROM users WHERE email = $1` (email lowercased/trimmed client-side of the query).
- Error paths: 401 for both "no such user" and "wrong password" (identical message, `"Invalid email or password"` — correctly avoids user enumeration in the response *and* in timing, per the OWASP-01 fix). 429 on rate-limit with a custom message including retry-after seconds (`auth.ts:120-126`) — this does leak the exact TTL remaining, which is intentional UX, not an internals leak.
- Side effects: `request.log.warn`/`request.log.info` structured log lines on both failure and success (`auth.ts:153-159, 163-168`) including IP + user-agent — good for audit trail; sets both cookies on success.

### GET /api/auth/me
```
Request → [onRequest: app.authenticate] → handler → DB (SELECT by request.user.sub) → Response
```
- Auth check: `app.authenticate` (`app.ts:43-52`) calls `request.jwtVerify()`, which reads `Authorization` header first, falling back to the `vod_token` cookie (`app.ts:37-41`). Verified this is the real Fastify-JWT verification path, not a stub.
- Input validation: none needed (no body/params).
- DB query: `SELECT id, email, role, created_at FROM users WHERE id = $1` keyed on JWT `sub` claim — cannot be an IDOR since the ID comes from the verified token, not from client input.
- Error paths: 404 if the user row was deleted after token issuance (rare); auth failures bubble from `app.authenticate`'s catch (`app.ts:48-50` calls `reply.send(err)`, which for a Fastify-JWT verify error yields a 401 with `{statusCode, error, message}` — message text comes from `@fastify/jwt`, not app internals).

### POST /api/auth/refresh
```
Request → [global rate-limit only, no route-specific limit] → handler
  → jwt.verify(cookie) → Redis GET refresh:<userId>:<tokenId> → [replay branch: Redis KEYS + DEL] → Redis DEL (single-use)
  → DB (SELECT user) → Redis SET (new pair) → Response
```
- Auth check: manual `app.jwt.verify()` on the `vod_refresh` cookie (`auth.ts:198`), not `app.authenticate` (correct — refresh uses a different cookie/claim shape than the access token).
- Input validation: none beyond "cookie must be a syntactically valid, unexpired JWT."
- DB queries: `SELECT id, email, role FROM users WHERE id = $1`.
- Redis: `GET refresh:<userId>:<tokenId>` → if miss, `KEYS refresh:<userId>:*` + `DEL ...all...` (full-family revocation on replay, traced and confirmed correct — this is the theft-detection path the brief asked to verify, and it does invalidate the whole family, not just the one token); on hit, `DEL` the single consumed key, then `SET` the new pair.
- Error paths: 401 for missing cookie, invalid signature, replay-detected, or deleted user — all generic messages, no internal leak. **Note:** `redis.keys(...)` is O(N) over the whole keyspace pattern-matched at request time — acceptable at current scale, would need `SCAN` at higher Redis load (see Architecture Q6).
- Side effects: `request.log.warn` on replay detection (`auth.ts:214-218`), `request.log.info` on successful rotation (`auth.ts:236-240`) — both structured, both actionable for an oncall/audit trail.

### POST /api/auth/logout
```
Request → handler → [best-effort] jwt.decode(cookie) → Redis DEL → clearCookie ×2 → Response
```
- Auth check: none required (logging out doesn't need a valid token — matches the "always let the user clear cookies" intent).
- DB: none.
- Redis: `DEL refresh:<sub>:<tokenId>` only if the refresh cookie decodes cleanly; entire block wrapped in try/catch that swallows all errors (`auth.ts:250-265`) with the comment "best-effort: always clear cookies regardless" — this is an intentional swallow, not an accidental one, and is logged as informational on the happy path only (no error-path log line if `jwt.decode` throws — acceptable since decode failure here is not actionable).
- Side effects: clears both cookies unconditionally in the response, even if the Redis delete or decode failed.

### GET /api/videos
```
Request → [onRequest: app.authenticate] → handler → DB (SELECT * FROM videos, unfiltered) → Response
```
- Auth check: valid JWT required, but **no ownership/org filter applied** — see S-1.
- DB query: `SELECT * FROM videos ORDER BY created_at DESC` (`videos.ts:21-23`) — returns every column including `file_path` (server disk path) to any authenticated caller.
- Error paths: only 500 (unhandled), collapsed by the global error handler.
- Side effects: none.

### GET /api/videos/:id
```
Request → [onRequest: app.authenticate] → [UUID_RE guard] → handler → DB (SELECT * WHERE id) → Response
```
- Auth check: valid JWT; no ownership check (see B/S findings above).
- Input validation: regex UUID format check before any query (`videos.ts:29-31`) — correctly prevents malformed-input 500s (this is the OWASP-04 fix from the prior audit, confirmed still present).
- Error paths: 400 invalid ID format, 404 not found, else 500.

### GET /api/videos/:id/status
```
Request → [onRequest: app.authenticate] → [UUID_RE guard] → handler → DB (narrow SELECT) → Response
```
- Same pattern as above but narrower `SELECT id, status, updated_at AS "updatedAt"`. No ownership check (Low bug, see table).

### POST /api/videos
```
Request → [onRequest: app.authenticate] → [schema validation] → handler → DB INSERT → Response
```
- Input validation: `title`/`course`/`department`/`description`/`language` all pattern-restricted to `^[^<>{}\[\]]*$` (`videos.ts:14, 71-75`) — blocks the stored-XSS vector from the prior audit (OWASP-05, confirmed still enforced and covered by `security.regression.test.ts:248-267`).
- DB query: single INSERT, `uploaded_by = request.user.sub` (correctly tied to the authenticated caller, not client-supplied).
- Error paths: 400 on schema violation; 500 otherwise.
- Side effects: none beyond the row itself — no audit log entry for video creation (inconsistent with auth.ts's logging discipline; see Architecture Q2).

### PATCH /api/videos/:id
```
Request → [onRequest: app.authenticate] → [schema validation] → [UUID_RE guard] → handler
  → DB (SELECT uploaded_by → 403 check) → DB (dynamic UPDATE) → Response
```
- Auth check: JWT + explicit ownership check (`videos.ts:140-147`) comparing `uploaded_by` to `request.user.sub` — correct pattern, but note this is per-*user* ownership, not per-org, so a second admin in the *same* org as the uploader still gets 403 (arguably a usability bug once the org model exists, not a security one).
- Input validation: same pattern-restricted schema as POST, `minProperties: 1` so an empty PATCH body is rejected.
- DB queries: (1) ownership SELECT; (2) dynamically-built `UPDATE videos SET <cols> WHERE id = $n` — column list is built from a fixed allow-list of five known fields (`videos.ts:154-158`), so this is **not** a SQL-injection-via-dynamic-column-name risk; all values are still parameterized.
- Error paths: 400 invalid ID / bad body, 404 not found, 403 not owner, else 500.

### DELETE /api/videos/:id
```
Request → [onRequest: app.authenticate] → [UUID_RE guard] → handler
  → DB (SELECT uploaded_by → 403 check) → DB DELETE → Response
```
- Same two-query ownership pattern as PATCH (confirmed still in place — this is the OWASP-08 fix from the prior audit, and `security.regression.test.ts:304-320` actively regression-tests it).
- Error paths: 400/404/403/500 as above; success is 204 with empty body.
- Side effects: cascade — `video_views` rows for this video are deleted too via `ON DELETE CASCADE` (`migrations/002_add_video_views.sql:4`), so deleting a video silently erases its watch-history. Not flagged as a bug (defensible product decision) but worth knowing before someone builds a "video deleted but analytics persisted" expectation.

### POST /api/videos/:id/view
```
Request → [onRequest: app.authenticate] → [schema validation] → [UUID_RE guard] → handler
  → DB (SELECT existence check) → DB INSERT INTO video_views → Response
```
- Auth check: valid JWT only — **no check that the viewer has any relationship to the video** (any authenticated user, any org, can record a "view" against any video ID that exists). Combined with no rate limit, see Medium bug above.
- Input validation: `watchDurationSec` integer 1-86400 (`videos.ts:199-204`).
- DB queries: (1) existence check; (2) `INSERT ... source = 'live'` hardcoded.
- Error paths: 400 bad ID/body, 404 not found, else 500. Response is 204 regardless of whether this was the caller's "own" org video.
- Side effects: this is the only route where "side effect" *is* the entire point — it's a write path into analytics with no audit trail beyond the row itself (no `request.log` call here, unlike auth.ts's routes).

### GET /api/videos/:id/stream
```
Request → [UUID_RE guard] → [manual jwtVerify: cookie OR ?token= query param] → handler
  → DB (SELECT file_path, status) → fs.statSync → Response (streamed, range-aware)
```
- Auth check: **not** `app.authenticate` — this plugin (`streamRoutes`) has no blanket `onRequest` hook (`videos.ts:225-227` comment explains why: `<video>` sub-resource requests need query-param fallback). Manually verifies JWT from either source (`videos.ts:236-249`). Confirmed this still requires a valid signature either way — there is no unauthenticated path.
- No ownership/org check (see S-2, High).
- DB query: `SELECT file_path, status FROM videos WHERE id = $1`.
- Error paths: 400 bad ID, 401 no valid token from either source, 404 video row missing, 409 status not `'ready'`, 404 (again, different meaning) if the file is missing from disk (`videos.ts:263-267` — DB row exists but file gone, e.g. disk cleanup ran ahead of the row), else streams the file.
- Side effects: none logged. `Cross-Origin-Resource-Policy: cross-origin` header explicitly overrides helmet's default so the `<video>` tag on the Next.js origin can load it (`videos.ts:271-273`) — correctly scoped to just this route, not applied globally.

### POST /api/videos/:id/upload (legacy single-shot)
```
Request → [onRequest: app.authenticate] → [UUID_RE guard] → handler
  → DB (status check) → multipart file() → magic-byte check on first chunk → stream to disk
  → [size check post-hoc] → DB UPDATE (status='ready') → Response
```
- Auth check: JWT only, **no ownership check** — any authenticated user can upload a file into any `pending` video row regardless of who created it. Not separately listed in the bug table only because the newer chunked-upload path (which the frontend actually uses per `project_chunked_upload` memory) does check ownership at `upload.ts:185`; this legacy route is a real, reachable inconsistency though, and should be fixed or removed.
- Input validation: MIME allow-list (`ALLOWED_MIME`, `upload.ts:14-19`) checked against the multipart-reported content-type (client-controlled), **then** cross-checked against real magic bytes on the first chunk (`hasValidMagicBytes`, `upload.ts:44-48, 92-97`) — this is a genuine server-side content-type validation, not just trusting the client header.
- File-size validation: enforced **after** the full file is already written to disk (`upload.ts:121-124` — `fileSize > config.maxFileSizeBytes` check happens post-`pipeline`), not via a stream-level cap. `@fastify/multipart` is configured with `limits: { fileSize: config.maxFileSizeBytes }` globally (`app.ts:55-57`), which should abort the stream once exceeded — so in practice this post-hoc check is a backstop, not the primary control, and should be evaluated as still-relied-upon-correctly rather than dead code, but it does mean a slightly-oversized file briefly touches disk before cleanup.
- DB queries: status-check SELECT, then final UPDATE.
- Error paths: 400 no video ID/no file, 404 not found, 409 already uploaded, 415 disallowed MIME or bad magic bytes, 413 oversized, 500 on write failure (with best-effort `unlink` cleanup, errors from the cleanup itself swallowed via `.catch(() => {})`).

### POST /api/videos/:id/upload/init
```
Request → [onRequest: app.authenticate] → [schema validation] → [UUID_RE guard] → handler
  → DB (SELECT uploaded_by/status → 403/409 checks) → Redis HSET+EXPIRE → mkdirSync → Response
```
- Auth check: JWT + explicit `uploaded_by !== request.user.sub → 403` (`upload.ts:185`) — correctly scoped, unlike the legacy route above.
- Input validation: `totalChunks` 1-5000, `originalFilename` 1-255 chars, `mimetype` non-empty, `fileSizeBytes` ≥ 1 (`upload.ts:157-168`); MIME re-validated against the allow-list (`upload.ts:176-178`).
- Redis: `HSET upload:session:<uploadId> {videoId, totalChunks, originalFilename, mimetype, fileSizeBytes, createdAt, ownerId}`, `EXPIRE` both the session hash and (pre-emptively, before any member exists) the chunks-set key — 24h TTL.
- Error paths: 400 bad ID/body/mimetype, 404 video missing, 403 not owner, 409 already uploaded.
- Side effects: creates a temp directory on disk (`UPLOAD_DIR/tmp/<uploadId>/`) — not cleaned up if the client never sends a single chunk and the session simply expires (see Medium bug above).

### POST /api/videos/:id/upload/chunk
```
Request → [onRequest: app.authenticate] → [UUID_RE guard] → handler
  → Redis HGETALL (session lookup + validation) → [magic-byte check on chunk 0 only]
  → fs.writeFile(.part) → Redis SADD+EXPIRE → Redis SCARD
  → [if complete: assembleUpload → DB UPDATE, else: return progress]
```
- Auth check: `app.authenticate` only — **does not re-check `session.ownerId === request.user.sub`** the way `GET .../status` does (`upload.ts:306`). Any authenticated user who obtains/guesses a valid `uploadId` (a `randomUUID()`, so not practically guessable, but also not checked at all) could POST chunks into someone else's in-progress upload session. Low practical exploitability (needs the random `uploadId`), but it's an inconsistency with the sibling status route two paragraphs below in the same file, and worth closing for defense-in-depth.
- Input validation: `X-Upload-Id`/`X-Chunk-Index` headers required and parsed (`upload.ts:223-229`); chunk index bounds-checked against the session's `totalChunks` (`upload.ts:244-246`); body must be a non-empty Buffer.
- Redis: `HGETALL upload:session:<uploadId>`, `SADD upload:chunks:<uploadId>`, `EXPIRE` (re-applied every call, correctly working around Redis's no-op EXPIRE-on-absent-key semantics per the code comment at `upload.ts:204-206`), `SCARD`, and on completion `DEL` both keys.
- Error paths: 400 (bad ID, missing headers, out-of-range index, empty body), 403 (`videoId` mismatch between session and URL — but not owner mismatch, see above), 410 (session expired/missing), 415 (bad magic bytes on chunk 0, which also deletes the session and temp dir — correct cleanup), 500 (assembly failure, session left intact for retry per the code comment).
- Side effects: on the final chunk, triggers `assembleUpload` — see B-4/B-5 in the bug table for the concurrency edge cases.

### GET /api/videos/:id/upload/status
```
Request → [onRequest: app.authenticate] → [UUID_RE guard] → [uploadId query required]
  → Redis HGETALL + videoId/ownerId checks → Redis SMEMBERS → Response
```
- Auth check: JWT + explicit `session.ownerId !== request.user.sub → 403` (`upload.ts:306`) — this route *does* check ownership, unlike its sibling `.../chunk` route above. Inconsistency noted there.
- Error paths: 400 missing query param/bad ID, 404 session not found, 403 videoId mismatch or not owner.

### GET /api/analytics
```
Request → [onRequest: app.authenticate] → handler → DB (3 parallel aggregate queries, unfiltered) → Response
```
- Auth check: valid JWT only, **no org filter** on any of the three aggregate queries (see A01 finding #1).
- DB queries: summary counts/storage/dept-count; group-by-status; group-by-department; 30-day upload histogram — all four/four scan the entire `videos` table unfiltered.
- Error paths: only 500 (unhandled).

### GET /api/analytics/watch-time
```
Request → [onRequest: app.authenticate] → handler → DB (3 parallel queries, source='live' filtered, org-unfiltered) → Response
```
- Correctly filters seeded demo rows via `source = 'live'` (confirmed per `project_security_status` memory — verified still present at `analytics.ts:78, 100, 117`), but still has zero org/tenant filter — same A01 finding.

### GET /api/analytics/watch-time/:videoId
```
Request → [onRequest: app.authenticate] → [UUID_RE guard] → handler → DB (2 parallel queries, source='live') → Response
```
- No ownership check on `videoId` — any authenticated user can pull any video's per-day watch-time breakdown regardless of org (consistent with the rest of the analytics surface's lack of scoping).

### GET /api/users
```
Request → [onRequest: app.authenticate] → [role === 'admin' check] → handler → DB SELECT (unfiltered) → Response
```
- Auth check: JWT + role check — but see A01 finding #3 (role check is a rubber stamp today).
- Error paths: 403 if `request.user.role !== 'admin'` — currently unreachable in practice since every registrant is admin.

### POST /api/users
```
Request → [onRequest: app.authenticate] → [role check] → [schema validation] → handler
  → DB (dup check) → DB INSERT → Response
```
- Input validation: `email`/`password` required, `role` restricted to `enum: ['admin', 'operator']` (`users.ts:23-33`).
- DB queries: dup-email SELECT, then INSERT — note this INSERT **does not set `org_name`/`username`/`phone`** (`users.ts:52-57`), so users created this way are orphaned with respect to whatever org-identification convention the rest of the app assumes from `org_name`. Not independently exploitable, but a data-integrity gap once the org model exists.
- Error paths: 403 not admin, 409 duplicate email, 400 schema violation.

### GET /health
```
Request → handler → Response { status: 'ok' }
```
- No auth, no DB/Redis calls, no side effects. Fine as-is for a liveness probe; note it is **not** a readiness probe — it doesn't verify DB or Redis connectivity, so a healthy `/health` response doesn't guarantee the app can actually serve traffic (see Architecture Q3).

---

## Step 5 — Architectural Gap Analysis

**1. Consistency.**
Error response shape is uniform: every handler returns `{ error: string }` on failure, and the global handler (`app.ts:60-67`) enforces this even for unhandled exceptions. Status codes are used consistently (400 validation, 401 auth, 403 forbidden, 404 not found, 409 conflict, 413 payload, 415 media type, 429 rate-limit, 500 unhandled). The one real inconsistency is **ownership checking itself**: PATCH/DELETE `/videos/:id` and `POST /:id/upload/init` and `GET /:id/upload/status` all check ownership; `GET /:id`, `GET /:id/status`, `GET /:id/stream`, `POST /:id/view`, `POST /:id/upload` (legacy), and `POST /:id/upload/chunk` do not. That's 6 of 12 video-touching routes missing the check that the other 4 (plus the two upload-session routes) have — this isn't a style nit, it's the concrete manifestation of the A01 finding.

**2. Observability.**
Structured logging (`request.log.{info,warn,error}` with an `event` field) exists on the auth write paths (`register` has none, actually — only login/refresh/logout log; registration itself is silent) and on upload assembly (`upload.ts:275, 363`). It's **absent** on: video create/update/delete, the view-tracking ping, and every analytics/user read. There is a `reqId` on every Fastify request (visible in the JSON logs captured during the test run above), which in principle lets you trace a single request through its own log lines, but **there is no propagation of that ID (or any correlation ID) across services** — since this is one Fastify process talking to Postgres/Redis directly rather than a second downstream service, that's less severe than it would be in the originally-planned microservice architecture, but if/when a transcoding service is added (Phase 3), there is currently no mechanism in this codebase to carry a trace ID into that call.

**3. Failure isolation.**
- **Redis down:** every route with `app.authenticate` still works for *authentication* (JWT verification itself doesn't touch Redis), but `POST /login`, `POST /register`, and `POST /refresh` all call `redis.set`/`redis.get` synchronously in the request path with no try/catch around the Redis call specifically — an `ioredis` connection error would propagate up as an unhandled rejection into the global error handler, producing a 500 "Internal server error" for **every login/register/refresh** the moment Redis is unreachable, i.e., a Redis outage becomes a full auth outage. Chunked upload similarly hard-depends on Redis for session state — `upload/init`, `upload/chunk`, `upload/status` all 500 the same way.
- **Postgres pool exhausted:** `pg.Pool` (`db/client.ts:4`) is constructed with `config.db` and no explicit `max` pool size override, so it uses the `pg` default (10). No query anywhere in the routes sets a per-query timeout or uses `pool.connect()` with manual release — all calls go through `pool.query()`, which acquires-and-releases automatically, so a leak isn't likely from that pattern, but under sustained load beyond 10 concurrent queries, requests queue rather than fail fast; there's no visible timeout config (`statement_timeout`, `query_timeout`) anywhere in `config.ts` or `db/client.ts`, so a slow/stuck query would block the queue rather than shed load.

**4. Test coverage reality check.**
Ran both suites directly: **105 backend / 91 frontend tests, all currently passing** (confirmed live, not from memory). Reading the test files: `security.regression.test.ts` explicitly documents itself as regression guards for 7 *already-fixed* OWASP items (each test's docstring states what it "FAILS" against pre-fix code) — this is genuinely good practice, but it means the suite's security coverage is retrospective (guards against reintroducing known-fixed bugs), not exploratory. Concretely, **none of the 105+91 tests exercise cross-org/cross-tenant access** on any route, because the concept doesn't exist in the code for a test to target — this is the single largest blind spot, and it's not a test-writing gap so much as a direct consequence of the missing data model (A04/A01 findings above). Within what does exist: `videos.test.ts`/`upload.test.ts`/`chunked-upload.test.ts` cover the ownership checks that *do* exist (PATCH/DELETE/upload-init) but there is no test asserting the *absence* of an ownership check on `GET /:id/stream` or `.../upload/chunk` — i.e., the gaps identified in this audit are, by definition, not caught by the existing suite because nothing was written to expect the stricter behavior.

**5. Migration safety.**
Confirmed Critical bug B-1 above: `schema.sql` and `migrations/*.sql` have diverged — a from-scratch `db:schema` run does not produce the schema the app actually needs. There is no migration-runner tooling (no `node-pg-migrate`, `knex`, `umzug`, etc. in `package.json` dependencies) — migrations are plain numbered `.sql` files with no tracking table recording which have been applied, no `up`/`down` pairing, and no automated "apply migrations on deploy" step referenced in `package.json` scripts (only `db:schema` and `db:seed` exist). Once a second developer's schema change lands concurrently with this one, there is nothing to prevent two migrations both numbered e.g. `004_*.sql`, no tooling to detect a migration applied out of order, and no record in the database itself of what's been run — the only source of truth is "did someone remember to run this file." This is the most concrete "will not survive a second developer" gap the brief asked about.

**6. Scaling readiness.**
- **First thing to degrade:** `redis.keys(refresh:<userId>:*)` on the refresh-replay path (`auth.ts:210`) — `KEYS` is O(N) over the *entire* Redis keyspace scan pattern-matched at call time, blocking the single-threaded Redis event loop for the duration. At low user counts (tens–hundreds of refresh tokens) this is invisible; once the keyspace holds on the order of 10⁴–10⁵ keys total (all users' refresh tokens combined, not just the one being revoked), each replay-detection event becomes a latency spike affecting *every* concurrent Redis client, not just this request. Fix is mechanical (`SCAN` with `MATCH`+`COUNT` instead of `KEYS`) but worth flagging before it's load-bearing.
- **Second:** the unfiltered `GET /api/videos`/`GET /api/analytics` full-table scans (no pagination anywhere in the API — `videos.ts:20-25` has no `LIMIT`/`OFFSET` or cursor) will degrade linearly with total video count across *all* orgs combined, since (per A01) there's no per-org partition to bound the scan. This compounds the tenant-isolation bug: fixing multi-tenancy properly (partitioning by org) would also naturally fix this scaling concern, since each org's query would then only scan its own rows.
- **Third:** local disk storage for uploaded video files (`config.uploadDir`, `upload.ts` writes directly to `UPLOAD_DIR`) — this was already known/expected per the `project_vod_iitk` memory ("no Go transcoding pipeline exists yet... local disk for video files"), not a new finding, but worth restating in a scaling context: single-instance disk storage means this cannot horizontally scale the Fastify process without shared/networked storage, independent of any code-level fix.

---

## Prioritized Action List (highest damage first)

1. ~~**Add a tenant/organization data model and scope every read query by it**~~ **DONE 2026-07-03.** Added an `organizations` table + `org_id` FK on `users`/`videos` (migrations `000004`-`000006`, backfilled by grouping existing users on trimmed `org_name`, self-verifying with a hard failure if any row is left unassigned). Scoped `GET /api/videos`, `GET /:id`, `GET /:id/status`, `GET /:id/stream`, `GET /api/users`, all 3 analytics handlers, and `POST /:id/view` by `org_id`; cross-org access now returns 404 (not 403) everywhere. `PATCH`/`DELETE /api/videos/:id` deliberately moved from uploader-only to org-wide (every user in an org can manage that org's shared library — matches the existing `vod.admin1`/`vod.admin2` two-admins-one-org test data). Verified live end-to-end (see `project_org_model_migration` memory) and with 14 new regression tests. **RLS was deliberately deferred, not forgotten** — see that memory for why (requires a per-request transaction refactor this codebase doesn't have yet); today's protection is application-layer `WHERE org_id = $N` only.
2. ~~**Fold `migrations/002` and `003` into `schema.sql`**~~ **DONE 2026-07-03.** Adopted `node-pg-migrate`; `backend/src/db/schema.sql` deleted, all schema history now lives in `backend/migrations/000000`-`000006`, tracked in a `pgmigrations` table. Verified `migrate:up` produces the complete current schema from an empty database with no manual steps.
3. **Add ownership/org checks to `GET /:id/stream`** — ~~this is the actual content-serving path~~ **DONE as part of item 1** — this route is now org-scoped too (it needed special handling since its query-param JWT-verify path doesn't populate `request.user`).
4. ~~**Add the ownership check to `POST /:id/upload/chunk`**~~ **DONE 2026-07-03**, then **corrected same day** after live verification found the fix itself introduced the exact existence-leak class item 1 was written to avoid: the first version returned 403 for "real session, not yours" vs. 410 for "session doesn't exist," which let a caller distinguish a real uploadId from a made-up one by status code alone (confirmed side-by-side: 403/"Forbidden" vs 410/"...expired..."). Fixed by unifying both the status code *and* message text across all three invalid-session branches (missing, wrong video, wrong owner) on both `POST /:id/upload/chunk` (all → 410) and its sibling `GET /:id/upload/status` (all → 404, matching that route's own pre-existing not-found convention) — re-verified live, both branches now return byte-identical responses. Not extended to `POST /:id/upload/init`'s analogous `uploaded_by`/404-vs-403 check on the *video* (a separate, not-yet-tested code path) — noted as a related follow-up, not fixed reflexively.
5. ~~**Add a startup guard for `DB_USER`/`DB_PASSWORD`**~~ **DONE 2026-07-03.** `server.ts` now requires both to be explicitly set in every environment; hard-rejects a known default/placeholder value (`vod_dev_2026`, `your-db-password`, `postgres`, `password`) only when `NODE_ENV=production` — the current dev `.env` actually uses the `config.ts` fallback value as its real local password, so an unconditional reject would have broken local dev.
6. ~~**Rate-limit `POST /api/auth/refresh`**~~ **DONE 2026-07-03.** 20 req/5min per IP, matching the style of `/login`/`/register`'s per-route limits.
7. ~~**Add per-user/per-video throttling (or server-derived duration) to `POST /:id/view`**~~ **DONE 2026-07-03, with a correction to this recommendation's own suggested fix.** The originally-suggested Redis dedupe-window approach would have broken the feature it was meant to protect — the frontend intentionally calls this endpoint every ~15s while a video plays (`VideoPlayerClient.tsx`'s flush loop), so blocking repeat calls in a window would silently drop legitimate watch-time. Actual fix: lowered `watchDurationSec`'s schema max from 86400 to 60 (real pings are ~15s of accumulated delta at most), plus a manual Redis `SET NX EX 10` throttle keyed per-user-per-video (not via `@fastify/rate-limit`, since that plugin's global `onRequest` hook runs before this route's own `app.authenticate` hook, so `request.user` isn't populated yet when a route-level rate-limit `keyGenerator` would need it). Verified live: two rapid calls both return 204 (no error leaked to the fire-and-forget frontend caller) but only one row lands in `video_views`.
8. ~~**Replace `redis.keys()` with `SCAN` on the refresh-replay path**~~ **DONE 2026-07-03.** Cursor-based pagination (`scanKeys()` helper in `auth.ts`), verified with a test asserting the loop follows a multi-page cursor.
9. ~~**Sweep orphaned `tmp/<uploadId>` directories**~~ **DONE 2026-07-03.** `sweepOrphanedUploads()` (`upload.ts`) runs hourly via `setInterval` registered in `server.ts` (deliberately not inside `buildApp()`, so tests never spin up a background timer) — deletes any `tmp/<uploadId>` dir older than 10 minutes with no matching `upload:session:<uploadId>` Redis key. Also added a `SET NX EX 60` lock around the assembly trigger in the chunk route, closing the concurrent-duplicate-final-chunk race — the losing request now reports the same completion response instead of a spurious 500.
10. **Track the Fastify v4→v5 / fast-jwt migration as a scheduled piece of work**, not indefinitely deferred — it's currently low-exploitability given the static-secret config, but that assessment is only true as long as no future change (e.g. adding JWKS support for a third-party API-key flow, which is in the product's stated roadmap) touches the vulnerable code paths. Still open — recorded in memory only, per user's own call that memory tracking is sufficient for now.

**Status as of 2026-07-03: items 1-9 done. Item 10 is a tracked-but-deferred decision, not a code change.**
