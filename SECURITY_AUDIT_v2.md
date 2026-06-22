# Full-Stack Security & Quality Audit — VOD Platform
**Role:** Principal Security Engineer  
**Date:** 2026-06-22  
**Methodology:** Code review · Active exploitation · OWASP Top 10 2021 · ASVS Level 2  
**Stack audited:** Fastify 4 API · Next.js 16 frontend · Jest + RTL + Playwright · PostgreSQL

---

## 1. Executive Summary

| Area | Status | Pass | Fail |
|---|---|---|---|
| Unit Tests — Frontend | ⚠️ | 36 | 0 (but 3 files at 0% coverage) |
| Unit Tests — Backend | ✅ | 41 | 0 (100% coverage) |
| E2E Tests — Playwright | ❌ | 4 | 8 |
| OWASP Top 10 | ❌ | 6 | 9 |
| npm audit — Frontend | ⚠️ | — | 19 moderate |
| npm audit — Backend | ❌ | — | 1 critical, 5 high, 20 moderate |

**The auth layer has three independent critical issues.** The timing attack is undetected by any existing test. The refresh token / family_id architecture described in the project spec does not exist. The JWT is stored in localStorage, making it stealable by any stored XSS — and stored XSS is confirmed exploitable.

---

## 2. E2E Test Failures

### E2E-01
**File:** `e2e/login.spec.ts:17`  
**Severity:** Test infrastructure  
**Finding:** `page.getByRole('alert')` resolves to two elements — the application error `<div role="alert">` and Next.js's built-in route announcer `<div role="alert" aria-live="assertive" id="__next-route-announcer__">`. Playwright strict mode throws on ambiguous locators.  
**Fix:**
```ts
await expect(
  page.locator('[role="alert"]:not(#__next-route-announcer__)')
).toContainText(/please enter both/i);
```

---

### E2E-02
**File:** `e2e/upload-flow.spec.ts:20`  
**Severity:** Test infrastructure  
**Finding:** `page.getByText('Video Details')` matches both the `<span>` in the step indicator and the `<h1>` heading. Two elements, strict mode fails.  
**Fix:**
```ts
await expect(page.getByRole('heading', { name: /video details/i })).toBeVisible();
```

---

### E2E-03
**File:** `e2e/upload-flow.spec.ts:25, 35`  
**Severity:** Test infrastructure  
**Finding:** `getByRole('button', { name: /next/i })` matches both the form submit button and the Next.js Dev Tools button (`aria-label="Open Next.js Dev Tools"`). This is dev-mode noise injected into the DOM.  
**Fix:**
```ts
await page.locator('form button[type="submit"]').click();
```

---

### E2E-04
**File:** `e2e/upload-flow.spec.ts:46–54`  
**Severity:** Implementation drift — **this is the root cause of 3 test failures (E2E-04, E2E-05, E2E-06)**  
**Finding:** The Step 2 `beforeEach` seeds sessionStorage with the stale key `vod_upload_details` and no `id` field. The implementation was changed to `vod_pending_video` with a required `id` from the DB. The page reads the new key, finds nothing, and immediately redirects to `/upload/details`. All three Step 2 tests time out waiting for elements that never render.  
**Fix:** The `beforeEach` must create a real video record via the API and seed the correct structure:
```ts
test.beforeEach(async ({ page }) => {
  // login and create a real pending video
  await page.goto('/login');
  await page.fill('#email', 'admin@iitk.ac.in');
  await page.fill('#password', 'iitk@vod2026');
  await page.click('button[type="submit"]');
  await page.waitForURL('**/dashboard');

  const token = await page.evaluate(() => localStorage.getItem('vod_token'));
  const res = await page.request.post('http://localhost:4000/api/videos', {
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    data: { title: 'Algo Lecture 1', course: 'CS101', department: 'Computer Science' },
  });
  const video = await res.json();
  await page.evaluate((v) => sessionStorage.setItem('vod_pending_video', JSON.stringify(v)), video);
  await page.goto('/upload/file');
});
```

---

### E2E-05 / E2E-06
**File:** `e2e/upload-flow.spec.ts:65, 72`  
**Severity:** Implementation drift  
**Finding:** Button name `/ok/i` does not exist. The button was renamed to `"Upload Video"`.  
**Fix:** Replace all `/ok/i` with `/upload video/i` throughout the file.

---

### E2E-07
**File:** `e2e/upload-flow.spec.ts:94`  
**Severity:** Implementation drift  
**Finding:** `getByRole('link', { name: /upload video/i })` matches two elements — sidebar nav link and the dashboard header button. Strict mode violation.  
**Fix:**
```ts
await page.getByRole('main').getByRole('link', { name: /upload video/i }).click();
```

---

### E2E-08
**File:** `e2e/upload-flow.spec.ts:89–90`  
**Severity:** Test quality — **security gap**  
**Finding:** The "Full upload journey" test has a comment `// bypassing real auth for now` and navigates directly to `/dashboard`. This means the test never verifies the auth → dashboard gate and would pass even if the dashboard had no auth check at all. This is not a placeholder — it is a permanent gap in the test suite's security coverage.  
**Fix:** Remove the bypass. The `beforeEach` pattern from E2E-04 above applies here too. Every E2E test that touches a protected page must go through a real login first.

---

## 3. OWASP Top 10 Security Findings

### OWASP-01 — Timing Attack Enables Email Enumeration
**Category:** A07 — Identification and Authentication Failures  
**Severity:** Critical  
**File:** `backend/src/routes/auth.ts:31`

**Finding:**
```
Unknown email avg response: 0.0017s
Known email avg response:   0.1947s
Ratio: ~115x
```
The code has a comment claiming to prevent this:
```ts
// Always run bcrypt compare to prevent timing attacks when user not found
const hash = user?.password_hash ?? '$2b$12$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const valid = await bcrypt.compare(password, hash);
```
**The mitigation is broken.** The dummy string `$2b$12$AAAA...` (52 `A`s) is not a syntactically valid bcrypt hash. `bcryptjs` performs a format check before running the KDF and returns `false` in under 2ms when the hash is malformed. For a real user, bcrypt cost 12 takes ~190ms. An attacker sends one request per candidate email and classifies them by response time with near-perfect accuracy.

**Fix:** Pre-compute a syntactically valid bcrypt hash at module load time. The dummy must pass bcryptjs's format validation so the full KDF always runs:
```ts
// Computed once at module load. Cost 12. No real password produces this hash.
const DUMMY_HASH = await bcrypt.hash(randomBytes(32).toString('hex'), 12);

// In handler:
const hash = user?.password_hash ?? DUMMY_HASH;
const valid = await bcrypt.compare(password, hash);
if (!user || !valid) return reply.status(401).send({ error: 'Invalid email or password' });
```
Note: `DUMMY_HASH` must be generated at startup, not hardcoded — hardcoded strings risk the same format-validation fast-exit if the value ever changes.

---

### OWASP-02 — No Server-Side Rate Limit on Login
**Category:** A04 — Insecure Design  
**Severity:** High  
**File:** `backend/src/app.ts:25`

**Finding:** The global rate limit (`max: 100, timeWindow: '1 minute'`) is shared across all routes. 10 consecutive wrong-password attempts against `/api/auth/login` all returned 401 — never 429. The frontend enforces a 5-attempt lockout in JavaScript, which any curl command bypasses entirely. An attacker can attempt ~6,000 passwords per hour against a known email (discovered via OWASP-01).

**Fix:** Add a per-IP, per-route limit on login only. Do not lower the global limit — that would rate-limit legitimate API use:
```ts
// backend/src/routes/auth.ts
app.post('/login', {
  config: {
    rateLimit: {
      max: 5,
      timeWindow: '15 minutes',
      keyGenerator: (req) => req.ip,
      errorResponseBuilder: (_req, ctx) => ({
        error: `Too many attempts. Retry after ${Math.ceil(ctx.after / 1000)}s.`,
      }),
    },
  },
  schema: { ... },
}, async (req, reply) => { ... });
```

---

### OWASP-03 — Critical CVE in `fast-jwt` (ReDoS / Logical DoS)
**Category:** A06 — Vulnerable and Outdated Components  
**Severity:** High  
**Package:** `fast-jwt@4.0.5` (transitive via `@fastify/jwt@8.0.1`)  
**CVE:** GHSA-3j8v-cgw4-2g6q

**Finding:** `fast-jwt@4.0.5` uses stateful RegExp (`/g` or `/y`) in claim validation. A stateful RegExp in JavaScript has internal cursor state that persists across `.test()` calls. Under certain claim patterns it produces non-deterministic results — validation that passed on attempt N fails on attempt N+1 on the same input. This can be triggered to bypass claim validation (logical DoS on auth) or cause the process to hang. `npm audit` flags this as critical. The installed version `4.0.5` is confirmed vulnerable; the fix is in `fast-jwt@6.x`.

**Fix:** Upgrade `@fastify/jwt` to a version that pulls `fast-jwt@6.x` or later. Do not pin `fast-jwt` directly — let `@fastify/jwt` manage its own peer dependency:
```bash
npm install @fastify/jwt@latest   # picks up fast-jwt@6.x
```
Write a test that calls `request.jwtVerify()` twice on the same token in the same process and asserts both succeed — this would catch a regression to the stateful RegExp behaviour.

---

### OWASP-04 — Internal PostgreSQL Errors Exposed to Client
**Category:** A05 — Security Misconfiguration  
**Severity:** High  
**File:** `backend/src/routes/videos.ts:17–22` (no global error handler in `app.ts`)

**Finding:**
```
GET /api/videos/not-a-uuid   Authorization: Bearer <valid>
→ 500  { "code": "22P02", "message": "invalid input syntax for type uuid: \"not-a-uuid\"" }
```
Fastify's default error serializer forwards the raw `pg` error object, exposing the database type (`22P02` is a PostgreSQL error code), the error category, and the exact query input. This is reconnaissance data: an attacker learns the DB is PostgreSQL and can probe the schema by crafting inputs that elicit different error codes.

**Fix — two layers:**

Layer 1 — catch at the route before hitting the DB:
```ts
// Reusable guard — add to videos.ts and upload.ts
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
if (!UUID_RE.test(request.params.id)) {
  return reply.status(400).send({ error: 'Invalid ID' });
}
```

Layer 2 — global catch-all in `app.ts` before `return app`:
```ts
app.setErrorHandler((error, request, reply) => {
  const isDbOrInternal = !error.statusCode || error.statusCode >= 500;
  if (isDbOrInternal) {
    app.log.error({ err: error, reqId: request.id }, 'unhandled error');
    return reply.status(500).send({ error: 'Internal server error' });
  }
  return reply.status(error.statusCode).send({ error: error.message });
});
```

---

### OWASP-05 — Stored XSS via Unsanitized String Fields
**Category:** A03 — Injection  
**Severity:** Medium  
**File:** `backend/src/routes/videos.ts:41–48` (schema has no pattern constraint)

**Finding:**
```
POST /api/videos  { "title": "<img src=x onerror=alert(1)>" }
→ 201 Created, stored verbatim, returned on GET /api/videos
```
React escapes this in the current dashboard — but the XSS payload is already in the database. The moment any of these occur — an embeddable player, a PDF export, a mobile client, an admin email notification — the stored payload executes. Combined with OWASP-06 (JWT in localStorage), a single XSS execution steals every active session token.

**Fix:** Reject HTML characters at the schema layer — zero runtime cost, catches it before the handler runs:
```ts
// videos.ts — POST /api/videos schema
properties: {
  title:      { type: 'string', maxLength: 200, pattern: '^[^<>&"\'\\\\]*$' },
  course:     { type: 'string', maxLength: 20,  pattern: '^[A-Z0-9a-z \\-]*$' },
  department: { type: 'string', maxLength: 100, pattern: '^[^<>&"\'\\\\]*$' },
  description:{ type: 'string', maxLength: 2000,pattern: '^[^<>]*$' },
}
```
Ajv (Fastify's schema engine) validates this before the async handler is entered, so there's no additional middleware needed.

---

### OWASP-06 — JWT Stored in `localStorage` — Token Theft via XSS
**Category:** A07 — Identification and Authentication Failures  
**Severity:** Medium (High when chained with OWASP-05)  
**File:** `frontend/src/lib/api.ts:19, 46`

**Finding:**
```ts
localStorage.setItem('vod_token', data.token);  // api.ts:46
return localStorage.getItem('vod_token');        // api.ts:19
```
`localStorage` is readable by any JavaScript on the page. OWASP-05 confirms XSS payloads are being stored. The chain is: stored XSS executes → `localStorage.getItem('vod_token')` → token exfiltrated → attacker has full API access for up to 8 hours with no way to revoke it (no logout endpoint exists on the server).

**Fix:** Move the token to an `httpOnly` cookie. The browser sends it automatically on every request and JavaScript cannot read it regardless of XSS:

Backend — set cookie on login, read it on verify:
```ts
// backend/src/app.ts
await app.register(require('@fastify/cookie'));
await app.register(jwt, {
  secret: config.jwtSecret,
  cookie: { cookieName: 'vod_token', signed: false },
});

// auth.ts — after signing the token:
return reply
  .setCookie('vod_token', token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    maxAge: 8 * 60 * 60,
  })
  .send({ user: { id: user.id, email: user.email, role: user.role } });
  // Do NOT send the token in the response body
```

Frontend — remove all `localStorage` usage from `api.ts`. Add `credentials: 'include'` to every `fetch` call and `xhr.withCredentials = true` to the XHR upload. The cookie travels automatically.

---

### OWASP-07 — No Token Revocation and Missing Refresh Token Architecture
**Category:** A07 — Identification and Authentication Failures  
**Severity:** Medium  
**Files:** `backend/src/routes/auth.ts` (missing), `frontend/src/lib/api.ts:50–52`

**Finding:**
```
POST /api/auth/logout  → 404 Not Found
POST /api/auth/refresh → 404 Not Found
api.logout() = localStorage.removeItem('vod_token')  // client-only
```
The project spec describes "JWT access tokens + refresh token rotation with family_id theft detection". **None of this exists.** The current implementation issues an 8-hour access token with no revocation path. `api.logout()` clears localStorage only — the token remains cryptographically valid for its full TTL. If a token is stolen, the only remediation is rotating the JWT secret, which invalidates every active session simultaneously.

**Fix — implement the described architecture:**

```sql
-- schema.sql addition
CREATE TABLE refresh_tokens (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id   UUID NOT NULL,
  token_hash  CHAR(64) NOT NULL UNIQUE,   -- SHA-256 of the raw token
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  used_at     TIMESTAMPTZ,
  expires_at  TIMESTAMPTZ NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX ON refresh_tokens(family_id);
CREATE INDEX ON refresh_tokens(user_id);
```

```ts
// auth.ts — POST /api/auth/login
const familyId = randomUUID();
const refreshToken = randomBytes(32).toString('hex');
const tokenHash = createHash('sha256').update(refreshToken).digest('hex');

await db.query(
  `INSERT INTO refresh_tokens (family_id, token_hash, user_id, expires_at)
   VALUES ($1, $2, $3, NOW() + INTERVAL '7 days')`,
  [familyId, tokenHash, user.id]
);

// POST /api/auth/refresh — rotation with theft detection
const { rows } = await db.query(
  'SELECT * FROM refresh_tokens WHERE token_hash = $1',
  [incomingHash]
);
const existing = rows[0];

if (!existing) return reply.status(401).send({ error: 'Invalid refresh token' });

if (existing.used_at) {
  // Token already used — this is a replay. Invalidate the entire family.
  await db.query('DELETE FROM refresh_tokens WHERE family_id = $1', [existing.family_id]);
  return reply.status(401).send({ error: 'Token reuse detected. All sessions terminated.' });
}

// Mark used, issue new token in same family
await db.query('UPDATE refresh_tokens SET used_at = NOW() WHERE id = $1', [existing.id]);
// ... issue new access + refresh tokens
```

Access token TTL should drop to 15 minutes once refresh rotation is in place.

---

### OWASP-08 — IDOR: Any Authenticated User Can Delete Any Video
**Category:** A01 — Broken Access Control  
**Severity:** Medium  
**File:** `backend/src/routes/videos.ts:73–78`

**Finding:**
```ts
const { rowCount } = await db.query(
  'DELETE FROM videos WHERE id = $1',  // no uploaded_by check
  [request.params.id]
);
```
Confirmed: `DELETE /api/videos/<any_id>` returns HTTP 204 regardless of who created the video. `GET /api/videos` returns all videos from all users, providing the UUIDs needed to target them. When the platform has multiple users or API-key tenants, User A can delete User B's entire library.

**Fix — ownership check on all mutating routes:**
```ts
// DELETE
const { rowCount } = await db.query(
  'DELETE FROM videos WHERE id = $1 AND uploaded_by = $2',
  [request.params.id, request.user.sub]
);

// Also scope GET /api/videos — currently returns every row in the table
const { rows } = await db.query(
  'SELECT * FROM videos WHERE uploaded_by = $1 ORDER BY created_at DESC',
  [request.user.sub]
);
```

---

### OWASP-09 — File Upload Accepts Any Content Regardless of MIME Declaration
**Category:** A08 — Software and Data Integrity Failures  
**Severity:** Medium  
**File:** `backend/src/routes/upload.ts:36–39`

**Finding:**
```ts
if (!ALLOWED_MIME.has(data.mimetype)) { ... }  // trusts client header
```
A JSON file uploaded with `Content-Type: video/mp4` was accepted and marked `ready`. The MIME type is declared by the client in the multipart header — it is not derived from the file content. Any file type can bypass this check.

**Fix:** Read the first 12 bytes of the stream before piping to disk and verify against known video format signatures:
```ts
async function detectVideoMime(stream: NodeJS.ReadableStream): Promise<{valid: boolean; header: Buffer}> {
  return new Promise((resolve) => {
    stream.once('data', (chunk: Buffer) => {
      const header = chunk.slice(0, 12);
      // MP4/MOV: 'ftyp' at bytes 4–7
      const isMp4 = header.slice(4, 8).toString('ascii') === 'ftyp';
      // MKV/WebM: EBML header 0x1A45DFA3
      const isMkv = header[0] === 0x1a && header[1] === 0x45 && header[2] === 0xdf && header[3] === 0xa3;
      resolve({ valid: isMp4 || isMkv, header: chunk });
    });
  });
}
```
Pipe `header` back into the stream before writing the rest of the file to disk.

---

### OWASP-10 — No Structured Security Event Logging
**Category:** A09 — Security Logging and Monitoring Failures  
**Severity:** Medium  
**File:** `backend/src/routes/auth.ts` (missing)

**Finding:** Failed login attempts are logged only as generic HTTP request/response entries (status 401 in Pino's access log). There are no security-specific log events. `grep -r "login_failed\|auth_failure\|security_event"` returns nothing.

Without structured security logs, detecting the following is impossible without replaying the full access log: brute force patterns, credential stuffing from distributed IPs, account enumeration (OWASP-01), or token theft.

**Fix — add two log events in the login handler:**
```ts
// Failed login
app.log.warn({
  event: 'auth.login_failed',
  email: email.toLowerCase().trim(),  // already validated, safe to log
  ip: request.ip,
  ua: request.headers['user-agent'],
}, 'Login failed');

// Successful login
app.log.info({
  event: 'auth.login_success',
  userId: user.id,
  ip: request.ip,
}, 'Login success');
```
Pino emits these as structured JSON. A log shipper (Loki, Elasticsearch) can then alert on `event: auth.login_failed` exceeding a threshold per IP per minute — which is the detection mechanism for OWASP-02.

---

## 4. Test Coverage Gaps

### COV-01 — `lib/api.ts` is 0% covered — the entire HTTP layer is untested
Every unit test mocks `api.*`. The actual `fetch` calls, `xhr.onload` handler, `handleResponse` error parsing, token storage side-effect, and XHR progress callback have zero test coverage. This is the most-used module in the frontend and the one most likely to introduce regressions when the cookie migration (OWASP-06 fix) is applied.

**Fix:** Use `msw` (Mock Service Worker) which intercepts `fetch`/XHR at the network layer and returns real `Response` objects. Tests then exercise `api.ts` code paths directly without a live server:
```ts
// api.test.ts
import { setupServer } from 'msw/node';
import { rest } from 'msw';
const server = setupServer(
  rest.post('http://localhost:4000/api/auth/login', (req, res, ctx) =>
    res(ctx.json({ token: 'tok', user: { id: '1', email: 'a@b.com', role: 'admin' } }))
  )
);
it('stores token in localStorage after login', async () => {
  await api.login('a@b.com', 'pass');
  expect(localStorage.getItem('vod_token')).toBe('tok');
});
```

---

### COV-02 — `upload/file/page.tsx` — drag-drop and clear-file handlers untested
`handleDrop` (lines 61–65), `clearFile` (lines 73–77), and the upload error path when `api.uploadFile` rejects mid-stream (line 90–92) have no tests. The drag path is the primary UX on desktop and the error path is a security-relevant code path (what happens when the server rejects a file).

---

### COV-03 — No test for timing-attack resistance in auth
The timing mitigation in `auth.ts` is broken (OWASP-01) and no test catches it because no test measures response time. Add a timing parity test to the auth route test suite:
```ts
it('responds in similar time for unknown vs known email', async () => {
  const t1 = Date.now(); await app.inject({ method:'POST', url:'/api/auth/login', payload:{email:'ghost@x.com',password:'x'}});
  const unknownMs = Date.now() - t1;
  const t2 = Date.now(); await app.inject({ method:'POST', url:'/api/auth/login', payload:{email:'admin@iitk.ac.in',password:'x'}});
  const knownMs = Date.now() - t2;
  expect(Math.abs(unknownMs - knownMs)).toBeLessThan(50); // within 50ms
});
```
This test will fail right now, which is the correct TDD signal.

---

### COV-04 — `app/page.tsx` is 0% covered
The root redirect page has no test. Trivial to fix.

---

## 5. npm Audit Summary

### Backend — 26 vulnerabilities (1 critical, 5 high, 20 moderate)

| Package | Severity | Prod / Dev | Action |
|---|---|---|---|
| `fast-jwt@4.0.5` | **Critical** — GHSA-3j8v-cgw4-2g6q: Stateful RegExp causes non-deterministic claim validation (auth bypass / logical DoS) | **Production** (via `@fastify/jwt`) | **Fix immediately** — `npm install @fastify/jwt@latest` |
| `jest-snapshot`, `@jest/expect`, `jest-resolve-dependencies` | High × 5 | Dev only | `npm audit fix` — safe, no breaking change |
| `babel-plugin-istanbul`, `@jest/transform`, `babel-jest` | Moderate × 20 | Dev only | `npm audit fix` — safe |

The critical `fast-jwt` finding is in a production dependency. It is the only finding in this project where a CVE directly impacts the auth layer at runtime.

---

### Frontend — 19 moderate vulnerabilities

| Package | Severity | Prod / Dev | Action |
|---|---|---|---|
| `postcss` (bundled in `next@16.x`) | Moderate — GHSA-qx2v-qp2m-jg93: XSS via unescaped `</style>` in CSS stringify output | **Production** (bundler dependency) | **Hold** — `npm audit fix --force` downgrades Next.js to 9.3.3. Wait for Next.js to patch its bundled postcss. Monitor advisory. |
| Remaining 18 moderate | Moderate | Mix | `npm audit fix` — review each before applying |

The postcss advisory affects CSS stringification during build, not runtime. It cannot be exploited by an end user unless they control the CSS input — which is not the case here. **Hold**, do not force-fix.

---

## 6. What Is Working Well

| Control | Test performed | Result observed |
|---|---|---|
| SQL injection — parameterized queries | Sent `'; DROP TABLE videos;--` as `title` in `POST /api/videos` | Stored as literal string, `SELECT COUNT(*) FROM videos` still returned correct count |
| JWT `alg:none` confusion | Sent `eyJhbGciOiJub25lIn0.<payload>.` (no signature) to `GET /api/videos` | `FAST_JWT_MISSING_SIGNATURE` — 401. Signature requirement enforced. |
| JWT signature tampering | Sent valid header+payload with last 4 bytes of signature flipped | `FST_JWT_AUTHORIZATION_TOKEN_INVALID` — 401 |
| Unauthenticated API access | Called `GET /api/videos`, `POST /api/videos`, `DELETE /api/videos/:id`, `POST /api/videos/:id/upload` with no `Authorization` header | All returned 401 |
| Oversized string fields | Sent 100,000-character email to `POST /api/auth/login` | `body/email must NOT have more than 254 characters` — 400 |
| Oversized JSON body (1MB) | Sent `{"email":"a@b.com","password":"x","extra":"A"*1048576}` to login | `Request body is too large` — 413 |
| CORS — unknown origin | Sent preflight with `Origin: https://evil.com` | No `Access-Control-Allow-Origin` in response — browser would block the request |
| Double-upload protection | Sent second upload to a video already in `status: ready` | `File already uploaded for this video` — 409 |
| Mass assignment — `status` field | Included `"status":"ready"` in `POST /api/videos` body | Response showed `status: pending` — extra field silently ignored by schema |
| Path traversal — file write | Uploaded with `filename: ../../etc/passwd` | File written as `uploads/<uuid>.mp4` — traversal path not used for the write destination |
| Large body on multipart | Would require a file > 10GB — not tested live but `limits.fileSize` config is present | Config confirmed in `app.ts:42` |
| X-Powered-By / Server header disclosure | `curl -I http://localhost:4000/health` | Neither `Server:` nor `X-Powered-By:` present in response — helmet removes them |
| Bcrypt cost factor | Inspected hash in DB: `$2b$12$...` | Cost 12 confirmed. ~190ms per compare, appropriate for login. |
| `authenticate` decorator — handler isolation | Sent bad token to `GET /api/videos`, checked if response body leaked video data | 401 only, no video data leaked. Fastify's reply lifecycle prevents continuation after `reply.send()`. |

---

## 7. Priority Fix Order

Issues are ordered by blast radius, not effort. Issues that undermine the auth layer before an attacker is even authenticated come first.

| # | ID | Fix | Why this order |
|---|---|---|---|
| 1 | OWASP-03 | `npm install @fastify/jwt@latest` — fixes `fast-jwt` ReDoS CVE | One command. Fixes a critical CVE in the JWT verification path that runs on every authenticated request. No refactoring needed. |
| 2 | OWASP-01 | Replace broken dummy hash with a startup-generated valid bcrypt hash | The timing attack requires zero authentication. Any internet-connected attacker can enumerate registered emails in minutes. The existing code comment falsely signals this is already fixed. |
| 3 | OWASP-02 | Add per-IP rate limit (5 req / 15 min) on `POST /api/auth/login` | Brute force requires OWASP-01 first to get a valid email. Once that is fixed, this is the next attack gate. |
| 4 | OWASP-07 | Implement refresh token rotation with `family_id` theft detection + `POST /api/auth/logout` | The 8h non-revocable token is the reason every other token-theft vector is high severity. Fixing OWASP-06 and OWASP-05 reduces the attack surface, but a stolen token must be revocable. |
| 5 | OWASP-06 | Move JWT to `httpOnly` cookie | This is the fix that breaks the XSS → token theft chain. Requires the cookie infrastructure added in step 4. |
| 6 | OWASP-05 | Add `pattern` constraints on string fields in the POST /api/videos schema | Closes the XSS input vector. Fast to implement since Ajv handles it at schema validation time. |
| 7 | OWASP-04 | Add UUID guard + global `setErrorHandler` in `app.ts` | Stops Postgres error codes reaching the client. 20 lines of code. |
| 8 | OWASP-08 | Add `AND uploaded_by = $2` to DELETE and scope GET to authenticated user | Requires auth to exploit, but is trivially fixable and becomes critical when multi-tenancy ships. |
| 9 | OWASP-09 | Magic byte validation on file upload | Prevents non-video files from entering the transcoding pipeline. |
| 10 | OWASP-10 | Add `auth.login_failed` structured log event | Needed for detection of OWASP-01 and OWASP-02 in production. |
| 11 | E2E-04 | Fix `beforeEach` to create a real video via the API | Unblocks 3 failing E2E tests and removes the stale-key drift. |
| 12 | E2E-01/02/03/07 | Fix strict-mode locator violations | 4 tests, 4 targeted selector changes. |
| 13 | E2E-08 | Remove auth bypass in full journey test | Security gap in test coverage, not just a broken test. |
| 14 | COV-01 | Add `msw`-based tests for `api.ts` | Will catch regressions during the cookie migration. |
| 15 | COV-03 | Add timing parity test for login handler | Prevents OWASP-01 from regressing silently after the fix. |
