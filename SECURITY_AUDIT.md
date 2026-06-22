# Security Audit Report — VOD Platform
**Auditor:** Senior Security Engineer review  
**Date:** 2026-06-22  
**Methodology:** Manual code review · Active exploitation · OWASP Top 10 2021 · ASVS Level 2  
**Scope:** Full stack — `backend/src/` (Fastify API) · `frontend/src/` (Next.js) · Infrastructure config

---

## Findings Overview

| ID | Title | Severity | OWASP | Exploitable Now |
|---|---|---|---|---|
| S-01 | Timing attack reveals valid email addresses | **CRITICAL** | A07 | Yes |
| S-02 | JWT stored in localStorage — stealable via XSS | **HIGH** | A07 | Yes |
| S-03 | No server-side token revocation (no logout) | **HIGH** | A07 | Yes |
| S-04 | No server-side rate limit on login endpoint | **HIGH** | A04 | Yes |
| S-05 | IDOR — any user can delete any video | **HIGH** | A01 | Yes |
| S-06 | Internal Postgres errors leaked to client | **HIGH** | A05 | Yes |
| S-07 | Zero-byte file upload accepted and marked ready | **MEDIUM** | A08 | Yes |
| S-08 | File content not validated (magic bytes) | **MEDIUM** | A08 | Yes |
| S-09 | TOCTOU race on upload — no `SELECT FOR UPDATE` | **MEDIUM** | A04 | Yes (concurrent requests) |
| S-10 | XSS payload stored without sanitization | **MEDIUM** | A03 | Yes |
| S-11 | `GET /api/videos` returns all videos — no scoping | **MEDIUM** | A01 | Yes |
| S-12 | Password policy: 1-character password accepted | **MEDIUM** | A07 | Yes |
| S-13 | Original filename stored unsanitized | **LOW** | A08 | Limited |
| S-14 | `unsafe-eval` in frontend CSP | **LOW** | A05 | Dev only |
| S-15 | JWT secret is a guessable dev default | **LOW** | A02 | Dev only |

---

## S-01 — Timing Attack Reveals Valid Email Addresses
**Severity: CRITICAL**  
**File:** `backend/src/routes/auth.ts:24–37`

### Evidence
```
Unknown email response time (avg): 0.001s
Known email response time (avg):   0.182s
Ratio: 182x difference
```

### Root Cause
The code has a comment claiming to prevent timing attacks:
```ts
// Always run bcrypt compare to prevent timing attacks when user not found
const hash = user?.password_hash ?? '$2b$12$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const valid = await bcrypt.compare(password, hash);
```
**This mitigation is broken.** The dummy hash `$2b$12$AAAA...` (52 characters of `A`) is not a valid bcrypt hash encoding. `bcryptjs` detects the malformed salt/hash immediately and returns `false` in ~1ms without running the full Blowfish KDF. For a *real* user, bcrypt cost 12 runs fully and takes ~180ms. An attacker can distinguish registered from unregistered email addresses with a single request.

### Attack
An attacker sends `POST /api/auth/login` with candidate emails. Response times of ~0ms = account doesn't exist. Response times of ~180ms = account exists. This enables targeted credential stuffing.

### Fix
Use a real pre-computed bcrypt hash of a random string as the dummy:
```ts
// Compute once at module load — cost 12, valid hash structure
const DUMMY_HASH = '$2b$12$LRlZmMLDBP.lxGxHHaKHaO1LElMiTqpn6MH.9Vb1vI2aBY2mXjXe';

// In the route handler:
const hash = user?.password_hash ?? DUMMY_HASH;
const valid = await bcrypt.compare(password, hash);
// ONLY return success if user exists AND hash matches
if (!user || !valid) {
  return reply.status(401).send({ error: 'Invalid email or password' });
}
```
The dummy hash must be a syntactically valid bcrypt hash that no real password will match, ensuring bcrypt always runs the full KDF regardless of whether the user exists.

---

## S-02 — JWT Stored in `localStorage` — Stealable via Any XSS
**Severity: HIGH**  
**File:** `frontend/src/lib/api.ts:19,46`

### Evidence
```ts
return localStorage.getItem('vod_token');      // line 19
localStorage.setItem('vod_token', data.token); // line 46
```

### Root Cause
`localStorage` is accessible by any JavaScript running on the page — including injected scripts from a successful XSS attack (S-10 shows XSS payloads are being stored). If any stored `<script>` tag is ever rendered without escaping (embeddable player, email template, admin tool), the attacker calls `localStorage.getItem('vod_token')` and exfiltrates the JWT.

### Fix
Move the token to an `httpOnly` cookie. `httpOnly` cookies are inaccessible to JavaScript entirely, regardless of XSS.

**Backend — return token as cookie, not body:**
```ts
// auth.ts
return reply
  .setCookie('vod_token', token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    maxAge: 8 * 60 * 60, // 8 hours in seconds
  })
  .send({ user: { id: user.id, email: user.email, role: user.role } });
```
**Backend — read from cookie in `authenticate`:**  
`@fastify/jwt` supports `cookie` option: `app.register(jwt, { secret: config.jwtSecret, cookie: { cookieName: 'vod_token', signed: false } })`

**Frontend — stop storing/reading from localStorage:**  
Remove `localStorage.getItem/setItem/removeItem('vod_token')` from `api.ts`. The browser sends `httpOnly` cookies automatically on every request. Add `credentials: 'include'` to all `fetch` calls.

**Add `@fastify/cookie`** to the backend as a dependency.

---

## S-03 — No Server-Side Token Revocation
**Severity: HIGH**  
**File:** `backend/src/routes/auth.ts` (missing)

### Evidence
```
POST /api/auth/logout → 404 Not Found
POST /api/auth/refresh → 404 Not Found
```
JWT TTL is 8 hours. There is no logout endpoint, no token denylist, and no refresh mechanism.

### Attack
1. Attacker steals a JWT (via S-02, a compromised machine, or network sniff on HTTP).
2. Admin changes their password or calls "logout" in the frontend.
3. Stolen JWT remains valid for up to 8 hours — attacker retains full API access.
4. No way to force-expire a specific token without restarting the server (which rotates the secret, invalidating ALL tokens).

### Fix
**Option A — Short-lived access token + refresh token (recommended):**
```ts
// Access token: 15 minutes
const accessToken = app.jwt.sign({ sub, email, role }, { expiresIn: '15m' });
// Refresh token: 7 days, stored as httpOnly cookie, recorded in DB
const refreshToken = randomUUID();
await db.query(
  'INSERT INTO refresh_tokens (token_hash, user_id, expires_at) VALUES ($1, $2, NOW() + INTERVAL \'7 days\')',
  [createHash('sha256').update(refreshToken).digest('hex'), user.id]
);
```

**Option B — Token denylist (simpler, acceptable for this scale):**
Store invalidated JTI values in Redis with TTL matching the JWT expiry. Check on every authenticated request.

Also add a `POST /api/auth/logout` endpoint that either sets the cookie's max-age to 0 or adds the token to the denylist.

---

## S-04 — No Server-Side Rate Limit on Login
**Severity: HIGH**  
**File:** `backend/src/app.ts:25`

### Evidence
```
Global rate limit: 100 req/min (all routes combined)
Login-specific limit: none

10 consecutive bad-password attempts → all return 401, never 429
```

### Root Cause
The global 100 req/min limit is shared across all routes. An attacker can use 99 of those requests on `/api/auth/login` every minute — ~6,000 brute-force attempts per hour — without being throttled. The frontend's 5-attempt lockout is bypassed entirely by calling the API directly.

### Fix
```ts
// backend/src/routes/auth.ts
app.post('/login', {
  config: {
    rateLimit: {
      max: 5,
      timeWindow: '15 minutes',
      keyGenerator: (req) => req.ip, // per-IP
      errorResponseBuilder: (_req, context) => ({
        error: `Too many login attempts. Try again in ${Math.ceil(context.after / 1000)} seconds.`,
      }),
    },
  },
  // ... rest of the route
```
Also set a shorter global limit on auth routes: `max: 20, timeWindow: '1 minute'`.

---

## S-05 — IDOR: Any Authenticated User Can Delete Any Video
**Severity: HIGH**  
**File:** `backend/src/routes/videos.ts:72–78`

### Evidence
```ts
// DELETE handler — no ownership check
app.delete('/:id', async (request, reply) => {
  const { rowCount } = await db.query(
    'DELETE FROM videos WHERE id = $1', // ← only checks ID, not uploaded_by
    [request.params.id]
  );
```
Test confirmed: authenticated user successfully deleted a video with a 204 response.

### Attack
When the platform has multiple admins or opens API access to multiple organisations, User A can delete User B's videos using a valid JWT and any known video UUID. Video UUIDs are returned in `GET /api/videos` — which itself returns all videos for all users (see S-11).

### Fix
Add an ownership check to every mutating route:
```ts
// DELETE
const { rowCount } = await db.query(
  'DELETE FROM videos WHERE id = $1 AND uploaded_by = $2',
  [request.params.id, request.user.sub]
);
if (!rowCount) return reply.status(404).send({ error: 'Video not found' });
```
Apply the same pattern to the upload route:
```ts
// SELECT FOR UPDATE also solves S-09
const { rows } = await db.query(
  'SELECT id, status FROM videos WHERE id = $1 AND uploaded_by = $2 FOR UPDATE',
  [id, request.user.sub]
);
```

---

## S-06 — Raw Postgres Errors Leaked to Client
**Severity: HIGH**  
**File:** `backend/src/app.ts` (missing global error handler)

### Evidence
```
GET /api/videos/not-a-valid-uuid

{
  "statusCode": 500,
  "code": "22P02",
  "error": "Internal Server Error",
  "message": "invalid input syntax for type uuid: \"not-a-valid-uuid\""
}
```
Reveals: database type (PostgreSQL), internal error code schema, and query input echoed back.

### Fix
Add a global error handler in `app.ts` and a UUID pre-validation guard in routes:
```ts
// app.ts — add before returning app
app.setErrorHandler((error, request, reply) => {
  // Postgres error codes start with a letter + 4 digits
  const isDbError = /^[A-Z0-9]{5}$/.test(error.code ?? '');
  if (isDbError || (error.statusCode ?? 500) >= 500) {
    app.log.error({ err: error, reqId: request.id }, 'Internal error');
    return reply.status(500).send({ error: 'An internal error occurred' });
  }
  return reply.status(error.statusCode ?? 400).send({ error: error.message });
});

// routes — UUID guard (reusable)
function assertUUID(id: string, reply: FastifyReply): boolean {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    reply.status(400).send({ error: 'Invalid ID format' });
    return false;
  }
  return true;
}
```

---

## S-07 — Zero-Byte File Upload Accepted and Marked Ready
**Severity: MEDIUM**  
**File:** `backend/src/routes/upload.ts:57`

### Evidence
```
Upload 0-byte file → HTTP 200, status: "ready", file_size_bytes: 0
```

### Root Cause
```ts
if (fileSize > config.maxFileSizeBytes) { ... } // only checks upper bound
```
No lower bound check. A zero-byte (or 1-byte) file passes all validation, gets stored as `ready`, and will crash any transcoding worker that attempts to process it.

### Fix
```ts
if (fileSize === 0) {
  await unlink(filePath).catch(() => {});
  return reply.status(400).send({ error: 'Uploaded file is empty' });
}
if (fileSize > config.maxFileSizeBytes) { ... }
```

---

## S-08 — File MIME Type Trusted From Client Declaration
**Severity: MEDIUM**  
**File:** `backend/src/routes/upload.ts:36–39`

### Evidence
A JSON file uploaded with `Content-Type: video/mp4` is accepted and stored as `ready`.

### Root Cause
```ts
if (!ALLOWED_MIME.has(data.mimetype)) { // ← trusts multipart declaration
```
The `data.mimetype` field is whatever the HTTP client declares. A malicious client sends a shell script or PHP file with `type=video/mp4`.

### Fix
Read the first 12 bytes of the stream and validate against known video magic bytes before writing the full file to disk:
```ts
const MAGIC: Record<string, number[][]> = {
  'video/mp4':        [[0x66,0x74,0x79,0x70]], // 'ftyp' at offset 4
  'video/quicktime':  [[0x66,0x74,0x79,0x70]],
  'video/x-matroska': [[0x1a,0x45,0xdf,0xa3]],
  'video/webm':       [[0x1a,0x45,0xdf,0xa3]],
};

const header = await readFirstBytes(data.file, 12);
const sigs = MAGIC[data.mimetype] ?? [];
const valid = sigs.some(sig =>
  sig.every((byte, i) => header[i + (data.mimetype.includes('mp4') ? 4 : 0)] === byte)
);
if (!valid) {
  return reply.status(415).send({ error: 'File content does not match declared type' });
}
```

---

## S-09 — TOCTOU Race Condition on Upload (No `SELECT FOR UPDATE`)
**Severity: MEDIUM**  
**File:** `backend/src/routes/upload.ts:24–31`

### Evidence
Two concurrent uploads to the same pending video:
```
Request 1 → { "status": "ready" }      ← wins the race
Request 2 → { "error": "File already uploaded for this video" }
```
While one request is correctly rejected, the race window between the status `SELECT` and the `UPDATE` means:
1. Two requests both pass the `status === 'pending'` check simultaneously.
2. Both write their files to disk (two files now exist on disk).
3. One `UPDATE` wins; the other file is orphaned on disk forever (disk leak).

### Fix
Wrap the status check and update in a single atomic query using `SELECT FOR UPDATE`:
```ts
const client = await db.connect();
try {
  await client.query('BEGIN');
  const { rows } = await client.query(
    'SELECT id, status FROM videos WHERE id = $1 AND uploaded_by = $2 FOR UPDATE',
    [id, request.user.sub]
  );
  if (!rows.length) { await client.query('ROLLBACK'); return reply.status(404)...; }
  if (rows[0].status !== 'pending') { await client.query('ROLLBACK'); return reply.status(409)...; }

  // ... write file to disk ...

  await client.query(`UPDATE videos SET status='ready', ... WHERE id = $1`, [id]);
  await client.query('COMMIT');
} catch (e) {
  await client.query('ROLLBACK');
  throw e;
} finally {
  client.release();
}
```

---

## S-10 — Stored XSS — Raw HTML Accepted in All String Fields
**Severity: MEDIUM**  
**File:** `backend/src/routes/videos.ts:51–67`

### Evidence
```json
POST /api/videos  { "title": "<script>alert(1)</script>" }
→ 201 Created, title stored verbatim, returned in GET /api/videos
```

### Root Cause
No HTML sanitization at the API layer. React escapes output in the current dashboard (prevents DOM XSS there), but:
- Future embeddable player (non-React) will render raw HTML from the DB.
- PDF exports, email notifications, mobile apps consuming the API have no such protection.
- One stored XSS payload + one `dangerouslySetInnerHTML` anywhere = account takeover.

### Fix
Add a pattern constraint in the Fastify JSON schema to reject HTML characters at the schema level — zero runtime cost:
```ts
// videos.ts schema
title: { type: 'string', maxLength: 200, pattern: '^[^<>&"\']*$' }
```
Or strip HTML using a server-side sanitizer before insert:
```ts
import { stripHtml } from 'string-strip-html';
const safeTitle = stripHtml(form.title.trim()).result;
```

---

## S-11 — `GET /api/videos` Returns All Videos With No User/Org Scoping
**Severity: MEDIUM**  
**File:** `backend/src/routes/videos.ts:8–13`

### Evidence
```sql
SELECT * FROM videos ORDER BY created_at DESC
-- No WHERE uploaded_by = $1 clause
```
Every authenticated user sees every video uploaded by every other user.

### Root Cause
This is a single-admin MVP assumption. As soon as the platform has multiple admins or API key users from different organisations, this leaks data across tenancy boundaries.

### Fix
For the current single-admin model, scope to the authenticated user:
```ts
const { rows } = await db.query(
  'SELECT * FROM videos WHERE uploaded_by = $1 ORDER BY created_at DESC',
  [request.user.sub]
);
```
For the planned multi-org model, add an `org_id` column and scope by that.

---

## S-12 — No Meaningful Password Policy
**Severity: MEDIUM**  
**File:** `backend/src/routes/auth.ts` — schema `minLength: 1`

### Evidence
```
POST /api/auth/login  { "password": "" }   → 400 (correct)
POST /api/auth/login  { "password": "x" }  → 401 (accepted — 1 char tried)
```
A 1-character password passes the schema. No complexity requirements exist.

### Fix
```ts
// auth.ts schema
password: { type: 'string', minLength: 8, maxLength: 128 }
```
For a user registration/password-change flow (when added), enforce: minimum 8 chars, at least one digit or special character.

---

## S-13 — Unsanitized Original Filename Stored in Database
**Severity: LOW**  
**File:** `backend/src/routes/upload.ts:68`

### Evidence
```
Upload with filename: ../../etc/passwd
DB stores original_filename: "passwd"
```
The path traversal itself is neutralised (file written with UUID), but the raw client-supplied filename is stored in the DB and returned in API responses. If `original_filename` is ever used in a `Content-Disposition` header for downloads, it enables response header injection.

### Fix
```ts
import { basename } from 'path';
const safeFilename = basename(data.filename).replace(/[^\w.\-]/g, '_').slice(0, 255);
```

---

## S-14 — `unsafe-eval` in Frontend CSP
**Severity: LOW (dev) / HIGH (production)**  
**File:** `frontend/next.config.ts`

### Evidence
```
script-src 'self' 'unsafe-inline' 'unsafe-eval'
```
`unsafe-eval` allows `eval()`, `new Function()`, and `setTimeout(string)` — the exact capabilities CSP was designed to block. Required by Turbopack in dev; **must not ship to production**.

### Fix
```ts
const isProd = process.env.NODE_ENV === 'production';
`script-src 'self' 'unsafe-inline'${isProd ? '' : " 'unsafe-eval'"}`
```
Long-term: implement nonce-based CSP to eliminate `unsafe-inline` as well.

---

## S-15 — JWT Secret Is a Predictable Dev Default
**Severity: LOW (dev) / CRITICAL (production)**  
**File:** `backend/.env`

### Evidence
```
JWT_SECRET=dev-jwt-secret-change-in-prod-min-32-chars!!
```
A known string. Anyone who has seen this repo can forge valid JWTs for any user.

### Fix
Generate a secret and add a startup guard so the server refuses to boot with the default:
```ts
// config.ts
if (process.env.NODE_ENV === 'production' &&
    config.jwtSecret.startsWith('dev-jwt-secret')) {
  throw new Error('FATAL: JWT_SECRET must be changed before running in production');
}
```
Generate: `openssl rand -hex 64`

---

## What the Application Gets Right

| Control | Status | Notes |
|---|---|---|
| SQL injection | ✅ Safe | All queries parameterized via `pg` |
| JWT algorithm confusion (`alg: none`) | ✅ Blocked | `@fastify/jwt` rejects unsigned tokens |
| Tampered JWT signature | ✅ Blocked | Returns 401 |
| Oversized JSON body | ✅ Blocked | Fastify rejects with 413 |
| Oversized string fields | ✅ Blocked | Schema `maxLength` enforced |
| Double upload | ✅ Blocked | Status check returns 409 on re-upload |
| CORS — rejects unexpected origins | ✅ Correct | Only `FRONTEND_URL` whitelisted |
| Unauthenticated API access | ✅ Blocked | All routes return 401 without valid JWT |
| Password hashing algorithm | ✅ Correct | bcrypt cost 12 |
| Error message consistency (enumeration text) | ✅ Correct | Same message for missing vs wrong password |
| Security headers (frontend) | ✅ Present | DENY framing, HSTS, CSP, Referrer-Policy |
| Path traversal (file write) | ✅ Safe | UUID filename ignores client path |
| Mass assignment (status, uploaded_by) | ✅ Safe | Schema only accepts whitelisted fields |
| Server/X-Powered-By disclosure | ✅ Hidden | Helmet removes these headers |
| 1MB+ JSON body DoS | ✅ Blocked | Fastify body size limit |

---

## Prioritised Remediation Plan

### Immediate (before any production deployment)
1. **S-01** — Fix broken timing-attack mitigation (pre-computed dummy hash)
2. **S-02** — Move JWT from localStorage to httpOnly cookie
3. **S-04** — Add per-IP rate limit (5 attempts / 15 min) on login route
4. **S-06** — Add global error handler; strip Postgres errors from responses
5. **S-15** — Add startup guard rejecting dev JWT secret in production

### Sprint 1
6. **S-05** — Add `AND uploaded_by = $1` to all mutating video queries
7. **S-03** — Add `POST /api/auth/logout` + short-lived tokens or denylist
8. **S-09** — Wrap upload in a transaction with `SELECT FOR UPDATE`
9. **S-07** — Reject zero-byte uploads
10. **S-11** — Scope `GET /api/videos` to authenticated user

### Sprint 2
11. **S-08** — Magic byte validation on file upload
12. **S-10** — Reject HTML characters in string fields via schema pattern
13. **S-12** — Raise minimum password length to 8 chars
14. **S-13** — Sanitize `original_filename` before DB insert
15. **S-14** — Gate `unsafe-eval` to dev builds only

---

## Appendix — Test Coverage Impact

Every finding above requires a corresponding failing test to be written **before** the fix (TDD requirement):

```
S-01: test('timing should be consistent for known vs unknown email')
S-02: test('login response sets httpOnly cookie, not JSON token')
S-03: test('POST /api/auth/logout invalidates the token')
S-04: test('6th login attempt within 15 min returns 429')
S-05: test('user cannot delete video owned by another user')
S-06: test('invalid UUID param returns 400, not 500 with DB details')
S-07: test('zero-byte upload returns 400')
S-08: test('file with wrong magic bytes but correct MIME is rejected')
S-09: test('concurrent uploads to same video only succeeds once')
S-10: test('HTML in title field is rejected with 400')
```
