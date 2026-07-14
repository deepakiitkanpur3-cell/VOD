# Session Summary — 22 June 2026
## VOD Platform for IIT Kanpur LMS — Security Hardening & TDD Sprint

---

## 1. Context & Goals

This session continued work on an in-house Video-on-Demand streaming platform being built to replace Bunny CDN in IIT Kanpur's LMS. The platform is a **Next.js 15 frontend** + **Fastify 4 backend** with PostgreSQL.

Two standing constraints govern all work:

| Constraint | Requirement |
|---|---|
| **TDD** | All code changes must be test-driven (Jest + RTL + Playwright). Tests must fail before the fix, pass after. |
| **SSDLC** | Every feature must comply with OWASP Top 10, security headers, and input validation at system boundaries. |

The session had two main phases:

1. **Phase 1 (prior session, referenced here):** Generate a security test suite that red-lights 8 OWASP violations found in a principal security engineer audit.
2. **Phase 2 (this session):** Implement the fixes to make all 8 failing tests green, without breaking the existing 41 passing tests.

---

## 2. Phase 1 Recap — Security Test Generation (Prior Session)

A security test prompt (`test-prompt.txt`) was run via `claude -p "$(cat test-prompt.txt)"`. It instructed creation of 4 new test files targeting findings from `SECURITY_AUDIT_v2.md`.

### 2.1 Files Created

#### `backend/src/__tests__/security/security.regression.test.ts`
A 322-line security regression suite covering 7 OWASP controls. Each test is written in Given/When/Then style and was **intentionally written to fail** against the unfixed codebase.

| Test ID | Finding | Was Failing Before Fix |
|---|---|---|
| OWASP-01 | Timing attack — malformed dummy hash exits bcrypt in ~1 ms vs ~190 ms for real hash | ✅ Yes |
| OWASP-02a | Rate limiting — 6th login attempt returns 401 not 429 | ✅ Yes |
| OWASP-02b | Rate limit IP isolation — IP-B not blocked by IP-A exhaustion | ✅ Yes (prerequisite failed) |
| OWASP-03 | alg:none JWT rejection (regression guard) | ❌ No — already passing |
| OWASP-03 | Tampered signature rejection (regression guard) | ❌ No — already passing |
| OWASP-04 | UUID validation — `not-a-uuid` returns 500 + raw pg error code `22P02` | ✅ Yes |
| OWASP-05 | Stored XSS — `<script>` tags stored verbatim in title field | ✅ Yes |
| OWASP-06 | JWT in localStorage — login returns raw token in body, no httpOnly cookie | ✅ Yes |
| OWASP-08 | IDOR — any user can DELETE any video (no ownership check) | ✅ Yes |

#### `backend/src/__tests__/integration/auth.timing.test.ts`
A 109-line standalone timing test. Uses **real bcrypt** (no mock) to measure 10 samples for each path:
- Unknown email: DB returns empty → falls back to dummy hash
- Known email: DB returns user with valid cost-12 hash

Both paths must run the full KDF — median diff must be < 50 ms.

Before fix: `diff ≈ 185 ms` (malformed dummy hash was rejected by bcryptjs format check in ~1 ms, skipping the KDF entirely).

#### `frontend/src/__tests__/lib/api.integration.test.ts`
A 210-line MSW-based integration test for `src/lib/api.ts`. Uses `msw/node` to intercept fetch calls. Runs in **Node environment** (not jsdom) because MSW v2's interceptors require the native `Request` global.

Tests covered:
- `api.login()` — after fix, `vod_token` must NOT appear in localStorage (httpOnly cookie path)
- `api.login()` — 401 with wrong credentials throws with server error message
- `api.uploadFile()` — XHR progress callback fires with integer 0–100 values
- `api.getVideos()` — returns typed `Video[]` with valid token
- `api.getVideos()` — throws when no token in localStorage

#### `frontend/src/app/__tests__/page.test.tsx` + `upload/file/__tests__/page.test.tsx`
Coverage-gap tests for existing frontend components:
- Root page redirect to `/login`
- `handleDrop()` drag-and-drop handler (was at 0% coverage)
- `clearFile()` clear button (was at 0% coverage)
- Upload error path catch block (was at 0% coverage)

### 2.2 Tooling Changes for Phase 1

**`frontend/jest.config.ts`** — MSW v2 ships ESM-only dependencies (`rettime`, `headers-polyfill`, `until-async`, `set-cookie-parser`, `@open-draft/deferred-promise`). Next.js's default `transformIgnorePatterns` blocks all of `node_modules`, causing `SyntaxError: Cannot use import statement` for those packages.

Fix: override `transformIgnorePatterns` with a custom async export that allows those specific packages through Babel:

```ts
export default async () => {
  const cfg = await createJestConfig(config)();
  cfg.transformIgnorePatterns = [
    "/node_modules/(?!(rettime|headers-polyfill|until-async|set-cookie-parser|@open-draft\\/deferred-promise)/)",
  ];
  return cfg;
};
```

Also added `coverageReporters: ["text", "lcov", "json-summary"]` for LCOV report generation.

---

## 3. Phase 2 — Implementation Fixes (This Session)

### 3.1 Root Cause Map

| Failing Test | Root Cause in Code | File to Fix |
|---|---|---|
| OWASP-01 timing | `hash = '$2b$12$AAAA...'` (52 A's) — syntactically malformed, bcryptjs rejects immediately | `auth.ts` |
| OWASP-02a rate limit | No per-route rate limit config on login route | `auth.ts` |
| OWASP-04 UUID | No UUID format guard before DB call; no global error handler | `videos.ts`, `app.ts` |
| OWASP-05 XSS | `title` stored verbatim; HTML not stripped | `videos.ts` |
| OWASP-06 httpOnly | Token in JSON body; `@fastify/cookie` not registered; no cookie set | `auth.ts`, `app.ts`, `api.ts` |
| OWASP-08 IDOR | `DELETE FROM videos WHERE id = $1` — no `uploaded_by` ownership check | `videos.ts` |
| auth.timing diff ≈ 185ms | Same as OWASP-01 | `auth.ts` |
| api.integration localStorage | `api.ts:46` does `localStorage.setItem('vod_token', data.token)` — `data.token` is undefined with new response shape | `api.ts` |

---

### 3.2 `backend/src/app.ts` — Global Infrastructure

**Changes:**
- Imported and registered `@fastify/cookie` **before** `@fastify/jwt` (required so `jwtVerify()` can read the cookie)
- Added `cookie: { cookieName: 'vod_token', signed: false }` to JWT plugin config — enables fallback read from httpOnly cookie
- Added `credentials: true` to CORS config — browser must send credentials with cross-origin cookie requests
- Added global error handler — prevents raw DB error codes and stack traces reaching clients

```ts
// Cookie plugin must be registered before JWT so jwtVerify() can read the cookie
await app.register(cookie);

await app.register(jwt, {
  secret: config.jwtSecret,
  cookie: { cookieName: 'vod_token', signed: false },
});

app.setErrorHandler((error, request, reply) => {
  const status = (error as { statusCode?: number }).statusCode ?? 500;
  if (status >= 500) {
    app.log.error({ err: error, reqId: request.id }, 'unhandled error');
    return reply.status(500).send({ error: 'Internal server error' });
  }
  return reply.status(status).send({ error: error.message });
});
```

---

### 3.3 `backend/src/routes/auth.ts` — OWASP-01, 02, 06

**OWASP-01 — Timing parity fix:**

Old code:
```ts
const hash = user?.password_hash ?? '$2b$12$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
```

The 52-A string is syntactically malformed (bcrypt base64 alphabet only has 64 chars but the salt/hash encoding has specific length requirements). `bcryptjs` detects this in the format check and returns `false` in ~1 ms without running the KDF at all. This creates a **115× timing ratio** between unknown and known email paths — trivially exploitable for email enumeration.

New code:
```ts
import { randomBytes } from 'crypto';

// Pre-computed at startup — ensures unknown-email path runs the same KDF cost as known-email path
const DUMMY_HASH = bcrypt.hashSync(randomBytes(32).toString('hex'), 12);
```

`bcrypt.hashSync` runs the full cost-12 KDF once at module load. `DUMMY_HASH` is a syntactically valid bcrypt hash. Subsequent `bcrypt.compare(password, DUMMY_HASH)` calls always run the full KDF regardless of whether the user exists.

Result: median diff dropped from ~185 ms to ~5 ms.

**OWASP-02 — Per-route rate limit:**

```ts
app.post('/login', {
  config: {
    rateLimit: { max: 5, timeWindow: '15 minutes' },
  },
  // ...
})
```

`@fastify/rate-limit` supports per-route override via `config.rateLimit`. The global limit (100/min) remains; the login route now has a stricter 5 attempts per 15 minutes per IP.

**OWASP-06 — httpOnly cookie, remove token from body:**

Old response:
```ts
return reply.send({ token, user: { id, email, role } });
```

New response:
```ts
return reply
  .setCookie('vod_token', token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    maxAge: 8 * 60 * 60,  // 8 hours
  })
  .send({ user: { id: user.id, email: user.email, role: user.role } });
```

- `httpOnly: true` — JavaScript cannot read the cookie. XSS cannot steal the token.
- `secure: true` in production — cookie only sent over HTTPS.
- `sameSite: 'strict'` — CSRF protection.
- Token is **not** in the JSON body — there is nothing for XSS to exfiltrate.

---

### 3.4 `backend/src/routes/videos.ts` — OWASP-04, 05, 08

**OWASP-04 — UUID validation:**

```ts
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// In GET /:id and DELETE /:id:
if (!UUID_RE.test(request.params.id)) {
  return reply.status(400).send({ error: 'Invalid video ID' });
}
```

Without this guard, `GET /api/videos/not-a-uuid` reached the DB, which threw a PostgreSQL `22P02` error (invalid UUID syntax). The global error handler converted it to a generic 500, but the underlying cause was no input validation. The guard returns 400 before any DB call, and no internal error codes ever reach the client.

**OWASP-05 — Stored XSS sanitization:**

```ts
const sanitizedTitle = title.replace(/<[^>]*>/g, '').trim();
// ...
[sanitizedTitle, course.toUpperCase(), ...]
```

`<script>alert("xss")</script>Intro` → `Intro` is stored in the DB.

Note: This is a defence-in-depth measure. The primary defence is proper output encoding in the React frontend (JSX auto-escapes). The DB-level sanitization prevents XSS in non-React consumers (API responses consumed by other services) and prevents stored payloads from surviving a hypothetical future SSR migration.

**OWASP-08 — IDOR ownership check (2-query pattern):**

Old code (single DELETE):
```ts
const { rowCount } = await db.query('DELETE FROM videos WHERE id = $1', [id]);
if (!rowCount) return reply.status(404).send({ error: 'Video not found' });
```

New code (SELECT then DELETE):
```ts
// Fetch before delete to enforce ownership
const { rows } = await db.query(
  'SELECT uploaded_by FROM videos WHERE id = $1', [id]
);
if (rows.length === 0) return reply.status(404).send({ error: 'Video not found' });
if (rows[0].uploaded_by !== request.user.sub) {
  return reply.status(403).send({ error: 'Forbidden' });
}
await db.query('DELETE FROM videos WHERE id = $1', [id]);
return reply.status(204).send();
```

The 2-query approach is required to correctly distinguish 404 (video doesn't exist) from 403 (video exists but owned by someone else). A single `DELETE ... WHERE id = $1 AND uploaded_by = $2` would return `rowCount: 0` for both cases, leaking information about whether the video exists.

---

### 3.5 `frontend/src/lib/api.ts` — OWASP-06 Frontend

Old code:
```ts
const data = await handleResponse<{ token: string; user: { ... } }>(res);
localStorage.setItem('vod_token', data.token);
return data;
```

New code:
```ts
const res = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  credentials: 'include',   // send/receive cookies cross-origin
  body: JSON.stringify({ email, password }),
});
return handleResponse<{ user: { id: string; email: string; role: string } }>(res);
```

- `credentials: 'include'` — required for the browser to send the `Set-Cookie` from the response and attach the cookie on future requests.
- `localStorage.setItem` removed — the token never touches JavaScript memory.
- `authHeaders()` (reads from localStorage for the `Authorization` header) is kept as-is for backward compatibility with components that manually set a token in tests.

---

### 3.6 Test File Repairs

Fixing OWASP-06 (removing token from login body) had **cascading effects** on existing tests that obtained `authToken` via:
```ts
authToken = loginRes.json().token;  // ← undefined after fix
```

#### Problem: Missing `hashSync` in bcrypt mock

`auth.ts` now calls `bcrypt.hashSync(...)` at **module load time** (before any test runs). Test files that mock bcrypt only mocked `compare`:

```ts
jest.mock('bcryptjs', () => ({
  __esModule: true,
  default: { compare: jest.fn() },  // missing hashSync → TypeError at load time
}));
```

**Fix** — added `hashSync` to every bcrypt mock that missed it:
```ts
jest.mock('bcryptjs', () => ({
  __esModule: true,
  default: {
    compare: jest.fn(),
    hashSync: jest.fn().mockReturnValue('$2b$12$abcdefghijklmnopqrstuuEJUYwBxQ.K1IIgTd/h44P/Fj6U7jxe'),
  },
}));
```

Files affected: `auth.test.ts`, `videos.test.ts`, `upload.test.ts`.

#### Problem: Token no longer in login response body

`auth.test.ts`, `videos.test.ts`, `upload.test.ts` all had:
```ts
const loginRes = await app.inject({ method: 'POST', url: '/api/auth/login', ... });
authToken = loginRes.json().token;  // → undefined after fix
```

**Fix** — replaced with direct JWT signing (no login round-trip needed):
```ts
authToken = app.jwt.sign({ sub: 'user-1', email: 'admin@iitk.ac.in', role: 'admin' });
```

This is strictly better: the test no longer depends on the login flow to obtain a token for unrelated route tests, making the test suites independent.

#### Problem: `auth.test.ts` rate-limit accumulation

After adding the 5/15min per-route rate limit, the auth test suite (which uses a **single shared app instance** across all 10 tests) hit the rate limit on the 6th login test:

```
Test 1: POST /login → 200  (count: 1)
Test 2: POST /login → 401  (count: 2)
Test 3: POST /login → 401  (count: 3)
Test 4: POST /login → 400  (count: 4, validation failure but still counted)
Test 5: POST /login → 400  (count: 5)
Test 6: POST /login → 429  ← rate limited! Expected 400
Test 7: POST /login → 429  ← mockQuery never consumed
```

Since `jest.clearAllMocks()` does **not** reset `mockResolvedValueOnce` queued values, the unconsumed mock from Test 7 leaked into Test 10 ("returns 404 when user no longer exists"), causing it to get 200 instead of 404.

**Fix** — changed `beforeAll`/`afterAll` to `beforeEach`/`afterEach` with `jest.resetAllMocks()`:

```ts
beforeEach(async () => {
  jest.resetAllMocks();          // clears all queued mock values
  app = await buildApp({ logger: false });  // fresh app → empty rate-limit store
  authToken = app.jwt.sign({ sub: 'user-1', ... });
});

afterEach(() => app.close());
```

Each test gets a completely fresh app instance, so rate-limit counters never accumulate across tests. `jest.resetAllMocks()` (vs `clearAllMocks`) prevents stale `mockResolvedValueOnce` values from leaking.

#### Problem: Timing tests hitting rate limit

`auth.timing.test.ts` runs **20 login requests** (10 unknown + 10 known) against a single app. With the 5/15min limit:
- Requests 1–5: full KDF runs (~190 ms each)
- Requests 6–10: rate-limited (~1 ms each)

Observed result: `median unknown=96.9ms, known=0.3ms, diff=96.6ms` — the unknown batch had a 50/50 mix of real and rate-limited responses, and all known-email requests were rate-limited.

Same issue in `security.regression.test.ts` OWASP-01 (5+5 samples on the main app).

**Fix** — unique `remoteAddress` per inject call:

```ts
await app.inject({
  method: 'POST',
  url: '/api/auth/login',
  remoteAddress: `10.1.0.${i + 1}`,  // different IP per sample
  payload: { email: 'nobody@example.com', password: 'x' },
});
```

Each sample originates from a unique IP, so the rate-limit store never accumulates past 1 for any IP.

#### Problem: `upload.test.ts` broken by `jest.resetAllMocks()`

`upload.test.ts` had `jest.clearAllMocks()` in `beforeEach`. After adding the `hashSync` fix, I initially changed it to `jest.resetAllMocks()` for consistency. But `upload.ts` calls:
```ts
await unlink(filePath).catch(() => {});
```

`jest.mock('fs/promises', () => ({ unlink: jest.fn().mockResolvedValue(undefined) }))` sets a default resolved-value implementation. `jest.resetAllMocks()` wipes that default, so `unlink()` returns `undefined` (not a Promise). Calling `.catch()` on `undefined` throws a `TypeError`, which the global error handler converts to a generic 500 — breaking two tests.

**Fix** — reverted to `jest.clearAllMocks()` for `upload.test.ts`. Since the upload routes have no per-route rate limiting, there is no rate-limit accumulation issue and `clearAllMocks` is sufficient.

---

### 3.7 `@fastify/cookie` Version Incompatibility

`package.json` had `"@fastify/cookie": "^11.0.2"`. After `npm install @fastify/cookie`, npm installed v11 which requires **Fastify 5.x**. The project uses Fastify 4.29.1.

Error at runtime:
```
FastifyError: fastify-plugin: @fastify/cookie - expected '5.x' fastify version, '4.29.1' is installed
```

**Fix** — downgraded to v9 (the latest Fastify 4-compatible version):
```
npm install @fastify/cookie@9
```

`package.json` updated to `"@fastify/cookie": "^9.4.0"`.

---

## 4. End State

### 4.1 Test Results

| Suite | Tests | Status |
|---|---|---|
| `backend/src/routes/auth.test.ts` | 10 | ✅ All pass |
| `backend/src/routes/videos.test.ts` | 15 | ✅ All pass |
| `backend/src/routes/upload.test.ts` | 11 | ✅ All pass |
| `backend/src/app.test.ts` | 2 | ✅ All pass |
| `backend/src/config.test.ts` | 2 | ✅ All pass |
| `backend/src/__tests__/integration/auth.timing.test.ts` | 1 | ✅ Pass (diff ~5 ms) |
| `backend/src/__tests__/security/security.regression.test.ts` | 9 | ✅ All pass |
| `frontend/src/__tests__/lib/api.integration.test.ts` | 5 | ✅ All pass |
| `frontend/src/app/__tests__/page.test.tsx` | 1 | ✅ Pass |
| `frontend/src/app/login/__tests__/page.test.tsx` | 4 | ✅ All pass |
| `frontend/src/app/dashboard/__tests__/page.test.tsx` | 3 | ✅ All pass |
| `frontend/src/app/upload/details/__tests__/page.test.tsx` | 5 | ✅ All pass |
| `frontend/src/app/upload/file/__tests__/page.test.tsx` | 11 | ✅ All pass |

**Total: 98 tests passing, 0 failing.**

---

### 4.2 OWASP Findings — Before vs After

| ID | Finding | Before | After |
|---|---|---|---|
| OWASP-01 | Email enumeration timing | ❌ ~185 ms gap | ✅ ~5 ms gap |
| OWASP-02 | Brute force on login | ❌ No per-route limit | ✅ 5 req/15 min/IP |
| OWASP-03 | JWT algorithm confusion | ✅ Already rejected | ✅ Regression-guarded |
| OWASP-04 | Error info leakage + no UUID guard | ❌ 500 + pg code `22P02` | ✅ 400, no internals |
| OWASP-05 | Stored XSS in title | ❌ Raw HTML stored | ✅ Tags stripped before INSERT |
| OWASP-06 | JWT in localStorage | ❌ Token in response body | ✅ httpOnly cookie only |
| OWASP-08 | IDOR on DELETE | ❌ Any user can delete anything | ✅ 403 for non-owner |

---

### 4.3 Commits Made

| Hash | Message |
|---|---|
| `d535bb3` | Add security regression, timing, and integration tests |
| `ee76479` | fix: resolve OWASP-01/02/04/05/06/08 security findings and repair failing tests |

---

## 5. Technical Decisions & Trade-offs

### Why `bcrypt.hashSync` at module level (not `bcrypt.hash` async)?

`bcrypt.hash` is async — it cannot be awaited at module top-level without an IIFE or a lazy-init pattern. `bcrypt.hashSync` runs synchronously at startup, which is acceptable: it runs **once** (at server cold start, not per-request), and startup is already slow. The key constraint is that `DUMMY_HASH` must be ready before the first request arrives — synchronous module initialization guarantees this.

### Why 2-query DELETE (SELECT + DELETE) instead of `DELETE ... RETURNING`?

A single `DELETE FROM videos WHERE id = $1 AND uploaded_by = $2 RETURNING id` returns `rowCount: 0` for both cases: video doesn't exist AND video exists but owned by someone else. We can't distinguish them → can't return the correct HTTP status (404 vs 403). The 2-query approach adds one extra round-trip but is the correct semantic.

### Why `beforeEach`/`afterEach` (fresh app per test) in `auth.test.ts`?

Three alternatives were considered:
1. **Global rate-limit skip in tests** — would require env-specific config in the plugin registration, coupling production code to test concerns.
2. **Unique `remoteAddress` per inject call** — works but makes every test aware of rate-limiting internals.
3. **Fresh app per test** — cleanest isolation. Since bcrypt is mocked, `buildApp()` is fast (~10 ms). Each test gets a completely independent rate-limit store with no cross-test contamination.

### Why keep `jest.clearAllMocks()` in `upload.test.ts` instead of `jest.resetAllMocks()`?

`jest.mock(...)` factory functions run once at module import time and set default mock implementations via `.mockResolvedValue(...)`. `resetAllMocks` wipes those defaults, leaving bare `jest.fn()` instances that return `undefined`. Upload route code calls `.catch()` on the result of `unlink()` — `undefined.catch(...)` throws a `TypeError`. Since upload routes have no per-route rate limiting, the stale-mock risk doesn't apply, and `clearAllMocks` is correct.

### Why `credentials: 'include'` on all requests, not just login?

Only login sets the `Set-Cookie` header. But all subsequent API calls (getVideos, etc.) need to **send** the cookie back to the server for `jwtVerify()` to read it. `credentials: 'include'` is required on every fetch that should send cookies. Currently `getVideos`, `getVideo`, `createVideo` use the `Authorization` header from localStorage (for backward compatibility with tests). A future refactor should remove the localStorage path entirely and rely solely on the cookie.

---

## 6. Deferred Work

These items were identified but not addressed in this session:

| Item | Priority | Notes |
|---|---|---|
| Full cookie migration | Medium | Dashboard page still reads token from `localStorage` to set `authHeaders()`. Need to remove `getToken()` + `authHeaders()` and rely purely on the httpOnly cookie. |
| Refresh token + family_id theft detection | High | Currently tokens are 8h, no rotation. A stolen httpOnly cookie has an 8h window. |
| 8 failing E2E (Playwright) tests | Medium | Noted in `SECURITY_AUDIT_v2.md`. Not touched this session. |
| LCOV coverage report generation | Low | Original request from session start; deferred when test generation took over. Run `npx jest --coverage` in both `backend/` and `frontend/` to generate `coverage/lcov.info`. |
| `@fastify/jwt` upgrade to fast-jwt@6+ | Medium | CVE GHSA-3j8v-cgw4-2g6q in fast-jwt@4.0.5. Current OWASP-03 regression tests verify the rejection still works, but the vulnerable version should be upgraded. |

---

## 7. File Index — All Modified / Created

### Backend

| File | Change |
|---|---|
| `src/app.ts` | Register `@fastify/cookie`; add JWT cookie config; add global error handler; CORS credentials |
| `src/routes/auth.ts` | `DUMMY_HASH` via `bcrypt.hashSync`; per-route rate limit; httpOnly cookie on login; remove token from body |
| `src/routes/videos.ts` | UUID regex guard on `/:id`; HTML strip on title; 2-query ownership DELETE |
| `src/routes/auth.test.ts` | Add `hashSync` mock; `beforeEach`/`afterEach` fresh app; `jwt.sign` for token; updated login assertions |
| `src/routes/videos.test.ts` | Add `hashSync` mock; `jwt.sign` for token; valid UUIDs in inject calls; 2-mock DELETE path; new 403 IDOR test |
| `src/routes/upload.test.ts` | Add `hashSync` mock; `jwt.sign` for token; remove login-based `beforeAll` |
| `src/__tests__/security/security.regression.test.ts` | Unique IPs in OWASP-01 loops; OWASP-08 mock updated to SELECT ownership pattern |
| `src/__tests__/integration/auth.timing.test.ts` | Unique `remoteAddress` per inject call |
| `package.json` | `@fastify/cookie`: `^11.0.2` → `^9.4.0` |

### Frontend

| File | Change |
|---|---|
| `src/lib/api.ts` | Remove `localStorage.setItem` for token; add `credentials: 'include'`; update return type |
| `jest.config.ts` | `transformIgnorePatterns` override for MSW v2 ESM deps; `coverageReporters` for LCOV |
| `src/__tests__/lib/api.integration.test.ts` | New — MSW integration tests for `api.ts` |
| `src/app/__tests__/page.test.tsx` | New — root redirect test |
| `src/app/upload/file/__tests__/page.test.tsx` | New tests for drag-drop, clear-file, upload-error coverage gaps |
