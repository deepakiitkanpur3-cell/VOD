# Backend Diagnosis — VOD Platform
**Date:** 2026-06-29  
**Scope:** `backend/src/**` — routes, app wiring, config, DB client, seed, tests  
**Test result:** 70 tests / 8 suites — all pass  

---

## 1. Inventory

### Source files
| File | Purpose |
|---|---|
| `src/server.ts` | Entry point — calls `buildApp()`, listens |
| `src/app.ts` | Fastify factory — registers all plugins and routes |
| `src/config.ts` | Env-var config with dev defaults |
| `src/types.d.ts` | Augments `FastifyInstance` and `@fastify/jwt` typings |
| `src/db/client.ts` | Single `pg.Pool` export |
| `src/db/seed.ts` | Admin user + 24 demo videos |
| `src/routes/auth.ts` | `POST /register`, `POST /login`, `GET /me`, `POST /logout` |
| `src/routes/videos.ts` | `GET /`, `GET /:id`, `POST /`, `DELETE /:id` |
| `src/routes/upload.ts` | `POST /:id/upload` |
| `src/routes/analytics.ts` | `GET /`, `GET /watch-time`, `GET /watch-time/:videoId` |
| `src/routes/users.ts` | `GET /`, `POST /` |

### Test files
| File | Tests | Strategy |
|---|---|---|
| `src/app.test.ts` | 2 | Health check + default logger fallback |
| `src/config.test.ts` | 2 | Default values + env-var overrides |
| `src/routes/auth.test.ts` | 11 | Fresh app per test (`beforeEach`), `resetAllMocks` |
| `src/routes/videos.test.ts` | 12 | Shared app (`beforeAll`), `clearAllMocks` |
| `src/routes/upload.test.ts` | 11 | Shared app, `fs`/`stream` mocked |
| `src/routes/users.test.ts` | 9 | Fresh app per test, operator vs admin tokens |
| `src/__tests__/security/security.regression.test.ts` | 8 | OWASP-01 through OWASP-08 regression guards |
| `src/__tests__/integration/auth.timing.test.ts` | 1 | Real bcrypt, 10-sample median timing |

---

## 2. What Works Correctly

### App wiring (`app.ts`)
- Plugin registration order is correct: `cookie` before `jwt` (required so `jwtVerify()` can read the cookie).
- Global rate limit: 100 req/min.
- `@fastify/helmet` enabled — CSP, HSTS, X-Frame-Options, etc.
- CORS locked to `config.frontendUrl` with `credentials: true`.
- Global error handler sanitises all 5xx responses — no Postgres codes or stack traces reach the client.
- `authenticate` decorator uses `request.jwtVerify()` — full signature verification, not just decode.

### Auth (`routes/auth.ts`)
- **Timing-safe login** — `DUMMY_HASH` is generated at startup with `bcrypt.hashSync(randomBytes(32).toString('hex'), 12)`. This is a syntactically valid cost-12 hash, so the KDF always runs for unknown emails. Timing test confirms `diff = 10.3 ms` (threshold 50 ms). ✓
- **Email normalisation** — lowercased and trimmed before every DB query. ✓
- **HttpOnly cookie** — JWT never returned in body; set via `Set-Cookie: vod_token=...; HttpOnly; SameSite=Strict`. ✓
- **Rate limiting** — register: 3/hr; login: 5/15 min. ✓
- **Input schema** — `additionalProperties: false` on register body; field length limits enforced. ✓
- **Logout** — clears cookie with `clearCookie`. Does not require auth (intentional — lets expired-session users log out cleanly).

### Videos (`routes/videos.ts`)
- All routes guarded by `app.authenticate` via `addHook('onRequest')`. ✓
- UUID format validated with regex before every DB call — prevents Postgres `22P02` errors leaking. ✓
- `GET /` — returns full list ordered by `created_at DESC`.
- `POST /` — strips HTML tags from `title` before insert (stored-XSS prevention). ✓
- `DELETE /:id` — ownership check before delete: fetches `uploaded_by`, compares to `request.user.sub`. Returns 403 if mismatch (IDOR prevention). ✓

### Upload (`routes/upload.ts`)
- Requires auth via `addHook`. ✓
- Checks video exists and is in `pending` status before accepting — returns 409 if already uploaded. ✓
- MIME allowlist: `video/mp4`, `video/quicktime`, `video/x-matroska`, `video/webm`. Returns 415 otherwise. ✓
- Streams directly to disk via `pipeline()` — no full-buffer in memory. ✓
- File size checked after stream completes; oversized files are deleted and 413 returned. ✓
- File deleted on write failure (`unlink` inside `catch`). ✓
- Extension falls back to `.mp4` if filename has no extension. ✓

### Analytics (`routes/analytics.ts`)
- All routes guarded. ✓
- `GET /` — 4 parallel Postgres queries (summary, by-status, by-department, uploads-by-day). Results cast from strings to numbers. ✓
- `GET /watch-time` — 3 parallel queries; 7-day series built with `generate_series` so days with no views return 0 not absent rows. ✓
- `GET /watch-time/:videoId` — per-video 7-day breakdown, same gap-filling pattern. ✓

### Users (`routes/users.ts`)
- `GET /` and `POST /` both require `role === 'admin'` — returns 403 otherwise. ✓
- `POST /` schema validates `role` as enum `['admin', 'operator']`. ✓
- Password hashed at cost-12. ✓
- `password_hash` never returned in response. ✓
- Email normalised. ✓

### Config (`config.ts`)
- All values read from environment; sensible dev defaults.
- `maxFileSizeBytes` = 10 GB constant.

### Tests — quality observations
- **Rate-limit isolation** — `auth.test.ts` and `users.test.ts` use `beforeEach` to create a fresh app instance per test. This prevents the per-route rate-limit store from accumulating across tests. ✓
- **`resetAllMocks` vs `clearAllMocks`** — auth/user tests use `resetAllMocks` (clears + resets implementations), video/upload tests use `clearAllMocks` (clears call history only, keeps mock implementations). Pattern is correct for each context. ✓
- **Timing test accuracy** — `auth.timing.test.ts` uses a 10-sample median and unique `remoteAddress` per inject call to avoid triggering the per-route rate limit mid-measurement. ✓
- **Security regression tests** — each test documents the original failing state in comments (`// FAILS: ...`). The tests are now passing, confirming all OWASP-01 through OWASP-08 fixes are in place. ✓

---

## 3. Security Findings

### S1 — `fast-jwt` 4.0.5 (Critical)
`@fastify/jwt` v8.0.1 bundles `fast-jwt` 4.0.5 internally. Six CVEs affect this version:

| CVE | Advisory | Impact |
|---|---|---|
| Algorithm confusion | GHSA-mvf2-f6gm-w987 | Whitespace-prefixed RSA key can bypass HS256 verification |
| Cache identity mixup | GHSA-rp9m-7r4c-75qg | `cacheKeyBuilder` collision returns claims from a different token |
| Empty HMAC bypass | GHSA-gmvf-9v4p-v8jc | Empty string secret accepted by async key resolver |
| Stateful RegExp DoS | GHSA-3j8v-cgw4-2g6q | `/g` flag causes non-deterministic claim validation |
| `iss` validation bypass | GHSA-gm45-q3v2-6cf8 | `iss` claim improperly validated |
| Unknown `crit` header | GHSA-hm7r-c7qw-ghp6 | RFC 7515 violation — unknown `crit` extensions accepted |

**This project uses HMAC (HS256) with a shared secret** — the algorithm confusion and RSA-specific CVEs are less directly exploitable in this configuration. The cache identity mixup and empty HMAC bypass are more relevant. The stateful RegExp DoS is a reliability risk.

**Fix:** `npm install @fastify/jwt@latest` — this will pull `fast-jwt >=6.2.4` which patches all six.

---

### S2 — `fast-uri` ≤3.1.1 (High)
Two path-handling CVEs in a transitive dependency:

| Advisory | Impact |
|---|---|
| GHSA-q3j6-qgpj-74h6 | Path traversal via percent-encoded dot segments |
| GHSA-v39h-62p7-jpjc | Host confusion via percent-encoded authority delimiters |

Low exploitability in this project (no URL routing based on user-controlled host/path segments beyond route params), but should be resolved with a Fastify upgrade.

---

### S3 — Missing UUID validation on `GET /analytics/watch-time/:videoId` (Medium)
**File:** `src/routes/analytics.ts:146`

`videos.ts` validates every `params.id` with `UUID_RE` before touching the DB. `analytics.ts` does not. An invalid `videoId` (e.g., `not-a-uuid`) causes Postgres to throw error `22P02: invalid input syntax for type uuid`. The global error handler converts 5xx to a generic message, so no DB internals leak — but the 500 status is incorrect (the input is the problem, not the server) and there is **no test for this path**.

```ts
// analytics.ts:146 — add this before the db.query call
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
if (!UUID_RE.test(videoId)) return reply.status(400).send({ error: 'Invalid video ID' });
```

---

### S4 — Hardcoded fallback JWT secret (Medium)
**File:** `src/config.ts:6`

```ts
jwtSecret: process.env.JWT_SECRET ?? 'dev-jwt-secret-change-in-prod',
```

If `JWT_SECRET` is absent in production, every token is signed with a publicly known string. An attacker can forge valid JWTs. The app should refuse to start if the secret is missing in non-development environments:

```ts
if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET) {
  throw new Error('JWT_SECRET must be set in production');
}
```

---

### S5 — `GET /api/videos` exposes `file_path` (Low)
**File:** `src/routes/videos.ts:11`

```sql
SELECT * FROM videos ORDER BY created_at DESC
```

`SELECT *` returns `file_path` (e.g., `./uploads/3f2a1c...mp4`) — an internal filesystem path. Any authenticated user can see the server's upload directory structure. Replace with an explicit column list that excludes `file_path`.

---

### S6 — `js-yaml` quadratic DoS (Low, dev-only)
`js-yaml <=4.1.1` (GHSA-h67p-54hq-rp68) is a transitive dependency of `ts-jest` / `jest`. Only present in `devDependencies` — not shipped in the production bundle. Not exploitable in production.

---

## 4. Functional Gaps

### G1 — No view recording endpoint
`video_views` table exists. `analytics.ts` queries it in three places. There is **no write endpoint** (`POST /api/analytics/view` or similar). In production the table will be empty. All analytics data comes from the seed. Once the seed data ages out of the 7-day window, the analytics dashboard goes blank.

**Needs:** `POST /api/analytics/view` — body: `{ videoId: string, watchDurationSec: number }`. Auth required. Insert into `video_views`.

---

### G2 — No transcoding pipeline
`upload.ts:65` sets `status = 'ready'` immediately after the file write completes. The code path `pending → transcoding → ready` exists in the schema and UI but only `pending → ready` ever fires. There is no FFmpeg invocation, no worker queue, no background job.

**Result:** Files on disk are raw uploads. There are no HLS segments or manifests. The player on the frontend has nothing to point to.

---

### G3 — No video streaming / serve endpoint
Uploaded files live at `config.uploadDir` on the local filesystem. There is no route to serve them. No `GET /api/videos/:id/stream`, no signed URL, no static file serving. Files are currently inaccessible to any HTTP client after upload.

---

### G4 — No `DELETE /api/users`
`users.ts` has `GET /` and `POST /`. There is no delete endpoint. An admin can add team members but cannot remove them. The frontend Team page has no delete button either.

---

### G5 — No `PUT/PATCH /api/videos/:id`
Once created, a video's `title`, `course`, `department`, `description`, and `language` cannot be changed. There is no update endpoint.

---

### G6 — No refresh token endpoint
Session lifetime is 8 hours, hard-coded at `expiresIn: '8h'` in both login and register. There is no `POST /api/auth/refresh` endpoint. When the cookie expires, the user is logged out with no warning and no ability to silently renew.

---

### G7 — `GET /api/videos` returns all videos to all users
There is no per-user scope on the video list. An `operator` who logs in sees every video uploaded by every other user. No pagination exists. At scale (hundreds of videos) this query becomes expensive and the response oversized.

---

### G8 — `GET /api/analytics` endpoint is orphaned
`GET /api/analytics` returns `summary / byStatus / byDepartment / uploadsByDay`. This route is correctly implemented and guarded. The frontend defines `api.getAnalytics()` in `lib/api.ts` but nothing ever calls it. The data is completely inaccessible from the UI.

---

## 5. Test Coverage Gaps

| What is missing | Risk |
|---|---|
| No `analytics.test.ts` — zero tests for all three analytics routes | Any regression in analytics SQL or response mapping is invisible |
| No test for invalid `videoId` on `GET /watch-time/:videoId` | The 500 path described in S3 is never caught by the suite |
| No test for `GET /api/analytics` (library stats route) | — |
| `db/seed.ts` has no tests | Seed mismatch (column count, data types) fails silently until `npm run db:seed` is run |
| No test verifying `file_path` is absent from video list response (S5) | Disclosure could be re-introduced undetected |
| No test for `GET /api/videos` pagination / scope (G7) | — |

---

## 6. Design Issues

### D1 — `seed.ts` column mismatch with `register` flow
`seed.ts:16-21` inserts a user with only `(email, password_hash, role)`. The register endpoint inserts with `(org_name, username, email, password_hash, phone, logo_url, role)`. If `org_name` and `username` are `NOT NULL` in the actual schema, the seed will fail with a constraint error. This has gone undetected because the seed and register flows are never exercised together in tests.

### D2 — File size check is post-write
`upload.ts:56-60`: the file size check happens **after** the entire file is written to disk. A 10 GB file is fully written before being rejected and deleted. The `@fastify/multipart` plugin's `limits.fileSize` option should enforce this at the stream layer, rejecting before writing completes. The current implementation wastes disk I/O and time on oversized uploads.

**Fix:** Rely on `@fastify/multipart`'s built-in `limits.fileSize` instead of the manual post-write check.

### D3 — `SELECT *` in `GET /api/videos` and `GET /api/videos/:id`
Both routes use `SELECT *`. This couples the API response to the exact DB schema. Adding or removing a column changes the API contract silently. Also exposes `file_path` (see S5). An explicit column list is safer:
```sql
SELECT id, title, course, department, description, language, status,
       file_size_bytes, original_filename, uploaded_by, created_at, updated_at
FROM videos
```

### D4 — Local disk storage is a dead end
Files are stored in `./uploads` on the server filesystem. This works for a single-node dev setup but cannot scale: replicated nodes won't share the upload directory, there's no CDN, and there's no way to serve HLS segments without a separate static file server. The upload path should write to object storage (S3 or equivalent) from day one.

---

## 7. Recommended Actions (Ordered by Priority)

### 1. Upgrade `@fastify/jwt` to fix fast-jwt CVEs *(Critical security)*
```bash
npm install @fastify/jwt@latest
npm audit   # verify fast-jwt >=6.2.4 in the tree
```

---

### 2. Add UUID guard to `analytics.ts:/watch-time/:videoId` *(Medium security)*
**File:** `src/routes/analytics.ts:146`
```ts
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

app.get<{ Params: { videoId: string } }>('/watch-time/:videoId', async (req, reply) => {
  const { videoId } = req.params;
  if (!UUID_RE.test(videoId)) return reply.status(400).send({ error: 'Invalid video ID' });
  // ... rest unchanged
});
```
Add a corresponding test to `analytics.test.ts`.

---

### 3. Add production guard for JWT_SECRET *(Medium security)*
**File:** `src/config.ts`
```ts
if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET) {
  throw new Error('JWT_SECRET environment variable is required in production');
}
```

---

### 4. Replace `SELECT *` with explicit column lists *(Security + Design)*
**Files:** `src/routes/videos.ts:11`, `src/routes/videos.ts:24`, `src/routes/upload.ts:63`

Remove `file_path` from all GET responses. Use named columns. Update `VIDEO_STUB` in `videos.test.ts` accordingly.

---

### 5. Write `analytics.test.ts` *(Test coverage)*
Three routes, zero tests. Minimum cases:
- `GET /api/analytics` — unauthenticated → 401; authenticated → 200 with correct shape.
- `GET /api/analytics/watch-time` — 200, 7 items in `weeklyWatchTime`.
- `GET /api/analytics/watch-time/:videoId` — valid UUID → 200; invalid UUID → 400 (after fix #2); non-existent UUID → 200 with all-zero rows.

---

### 6. Add `POST /api/analytics/view` endpoint *(Functional — analytics correctness)*
Without this, all analytics data in production is zero. The video player calls this endpoint when a session ends.

```ts
// routes/analytics.ts
app.post<{ Body: { videoId: string; watchDurationSec: number } }>(
  '/view',
  {
    schema: {
      body: {
        type: 'object',
        required: ['videoId', 'watchDurationSec'],
        properties: {
          videoId:          { type: 'string', format: 'uuid' },
          watchDurationSec: { type: 'integer', minimum: 1, maximum: 86400 },
        },
      },
    },
  },
  async (req, reply) => {
    const { videoId, watchDurationSec } = req.body;
    await db.query(
      'INSERT INTO video_views (video_id, watch_duration_sec) VALUES ($1, $2)',
      [videoId, watchDurationSec]
    );
    return reply.status(201).send({ ok: true });
  }
);
```

---

### 7. Fix file size enforcement — move check to stream layer *(Design)*
**File:** `src/routes/upload.ts`

Remove the manual `fileSize` accumulation and post-write check. Instead, let `@fastify/multipart` enforce the limit at the plugin level (already configured via `limits.fileSize: config.maxFileSizeBytes` in `app.ts`). Handle the `RequestFileTooLargeError` in the global error handler. This avoids writing a 10 GB file before rejecting it.

---

### 8. Add `DELETE /api/users` *(Functional)*
**File:** `src/routes/users.ts`

Admin-only. Cannot delete self (check `params.id !== request.user.sub`). Soft-delete preferred (set `status = 'suspended'`) over hard delete to preserve foreign key integrity with `videos.uploaded_by`.

---

### 9. Add `PATCH /api/videos/:id` *(Functional)*
**File:** `src/routes/videos.ts`

Allow updating `title`, `course`, `department`, `description`, `language`. Ownership check (same as DELETE). Strip HTML from `title`. Schema: all fields optional, at least one required.

---

### 10. Add production startup guard for missing env vars *(Ops reliability)*
**File:** `src/config.ts`

```ts
const REQUIRED_IN_PROD = ['JWT_SECRET', 'DB_HOST', 'DB_PASSWORD', 'FRONTEND_URL'];
if (process.env.NODE_ENV === 'production') {
  const missing = REQUIRED_IN_PROD.filter(k => !process.env[k]);
  if (missing.length > 0) throw new Error(`Missing required env vars: ${missing.join(', ')}`);
}
```

---

## 8. Route Map (Current State)

```
POST   /api/auth/register          ✓ rate-limited 3/hr, schema validated
POST   /api/auth/login             ✓ rate-limited 5/15min, timing-safe
GET    /api/auth/me                ✓ JWT guard
POST   /api/auth/logout            ✓ clears cookie (no auth required)

GET    /api/videos                 ✓ JWT guard | ✗ SELECT * leaks file_path | ✗ no pagination
GET    /api/videos/:id             ✓ UUID validated | ✗ SELECT * leaks file_path
POST   /api/videos                 ✓ HTML stripped from title
DELETE /api/videos/:id             ✓ ownership check (IDOR prevented)
PUT    /api/videos/:id             ✗ MISSING
POST   /api/videos/:id/upload      ✓ MIME check, 10 GB limit, cleanup on failure
GET    /api/videos/:id/stream      ✗ MISSING (no way to play uploaded files)

GET    /api/analytics              ✓ guarded | ✗ frontend never calls it
GET    /api/analytics/watch-time   ✓ 7-day gap-filled series
GET    /api/analytics/watch-time/:videoId  ✓ guarded | ✗ no UUID validation → 500 on bad input
POST   /api/analytics/view         ✗ MISSING (no write path for video_views)

GET    /api/users                  ✓ admin-only
POST   /api/users                  ✓ admin-only, bcrypt cost-12
DELETE /api/users/:id              ✗ MISSING

GET    /health                     ✓ public
```
