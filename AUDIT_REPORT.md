# VOD Platform — Integrity & Security Audit Report
**Date:** 2026-06-22  
**Scope:** Full stack — Next.js frontend + Fastify backend  
**Standards:** TDD (Jest + RTL + Playwright) · SSDLC · OWASP Top 10 2021

---

## Executive Summary

| Area | Status | Pass | Fail |
|---|---|---|---|
| Unit Tests (Frontend) | ⚠️ Partial | 36/36 | 0 (but 3 coverage gaps) |
| Unit Tests (Backend) | ✅ Full | 41/41 | 0 (100% coverage) |
| E2E Tests (Playwright) | ❌ Failing | 4/12 | 8/12 |
| OWASP Top 10 | ⚠️ Issues Found | 6/10 | 4/10 |
| npm audit (Frontend) | ❌ | — | 19 moderate |
| npm audit (Backend) | ❌ | — | 26 (1 critical, 5 high, 20 moderate) |

---

## 1. E2E Test Failures (8 of 12 tests)

### F-01 — Strict mode violation: `[role="alert"]` matches 2 elements
**File:** `e2e/login.spec.ts:17`  
**Severity:** Test Infrastructure  

**Finding:** `page.getByRole('alert')` resolves to both the error `<div role="alert">` and Next.js's built-in route announcer `<div role="alert" aria-live="assertive" id="__next-route-announcer__">`. Playwright strict mode throws because two elements match.

**Fix:**
```ts
// Before
await expect(page.getByRole('alert')).toContainText(/please enter both/i);

// After
await expect(page.locator('[role="alert"]:not(#__next-route-announcer__)').first())
  .toContainText(/please enter both/i);
```

---

### F-02 — Strict mode violation: `getByText('Video Details')` matches 2 elements
**File:** `e2e/upload-flow.spec.ts:20`  
**Severity:** Test Infrastructure  

**Finding:** Matches both the step-indicator `<span>` and the `<h1>` heading on the same page.

**Fix:**
```ts
// Before
await expect(page.getByText('Video Details')).toBeVisible();

// After
await expect(page.getByRole('heading', { name: /video details/i })).toBeVisible();
```

---

### F-03 — Strict mode violation: `getByRole('button', { name: /next/i })` matches 2 elements
**File:** `e2e/upload-flow.spec.ts:25, 34`  
**Severity:** Test Infrastructure  

**Finding:** Next.js dev tools injects a button with `aria-label="Open Next.js Dev Tools"` which also matches `/next/i`. This is a dev-only issue but breaks the test suite locally.

**Fix:**
```ts
// Before
await page.getByRole('button', { name: /next/i }).click();

// After
await page.getByRole('button', { name: /^next$/i }).click();
// or
await page.locator('form button[type="submit"]').click();
```

---

### F-04 — Stale sessionStorage key in E2E beforeEach
**File:** `e2e/upload-flow.spec.ts:47`  
**Severity:** Test Infrastructure (Implementation drift)  

**Finding:** Step 2 tests pre-seed sessionStorage with the old key `vod_upload_details`. The implementation was updated to `vod_pending_video` (which also requires an `id` field from the created video). The beforeEach seeds wrong data so the page immediately redirects to `/upload/details`, causing 3 tests to timeout waiting for elements that never appear.

**Fix:**
```ts
// Before — seeds old key without id
sessionStorage.setItem('vod_upload_details', JSON.stringify({
  title: 'Algo Lecture 1', course: 'CS101', department: 'Computer Science', ...
}));

// After — seeds correct key with id, OR do a real API call to create the video
sessionStorage.setItem('vod_pending_video', JSON.stringify({
  id: '<uuid from api.createVideo()>',
  title: 'Algo Lecture 1', course: 'CS101', department: 'Computer Science', language: 'English'
}));
```
The cleanest fix is to make the beforeEach perform a real login + `POST /api/videos` and use the returned `id`.

---

### F-05 — Stale button name: `"OK"` vs `"Upload Video"`
**File:** `e2e/upload-flow.spec.ts:65, 72, 107, 110`  
**Severity:** Test Infrastructure (Implementation drift)  

**Finding:** All upload step 2 tests look for `getByRole('button', { name: /ok/i })`. The button was renamed to `"Upload Video"` in the implementation.

**Fix:** Replace every `/ok/i` with `/upload video/i` in the E2E file.

---

### F-06 — Full journey test bypasses authentication
**File:** `e2e/upload-flow.spec.ts:91`  
**Severity:** Test Quality  

**Finding:** The "Full upload journey" test navigates directly to `/dashboard` instead of logging in. This means the test never exercises the login → dashboard flow, and it silently passes through a dashboard that may redirect to `/login` in a real session (depending on cookie/localStorage state from a prior test).

**Fix:** Begin the journey with a real login:
```ts
await page.goto('/login');
await page.fill('#email', 'admin@iitk.ac.in');
await page.fill('#password', 'iitk@vod2026');
await page.click('button[type="submit"]');
await page.waitForURL('**/dashboard');
```

---

## 2. OWASP Top 10 Security Findings

### SEC-01 — Internal database errors exposed to client (A05 — HIGH)
**Endpoint:** `GET /api/videos/:id` with invalid UUID  
**Severity:** High  

**Finding:** Passing a non-UUID string returns a raw PostgreSQL error including the internal error code:
```json
{
  "statusCode": 500,
  "code": "22P02",
  "error": "Internal Server Error",
  "message": "invalid input syntax for type uuid: \"not-a-valid-uuid\""
}
```
This leaks the database type (PostgreSQL), internal error codes, and query structure to attackers.

**Fix:** Add a global Fastify error handler that catches validation/DB errors and returns sanitized messages:
```ts
// backend/src/app.ts
app.setErrorHandler((error, _request, reply) => {
  const isDbError = error.code?.startsWith('2') || error.code?.startsWith('23');
  if (isDbError || (!error.statusCode || error.statusCode >= 500)) {
    app.log.error(error); // log internally
    return reply.status(500).send({ error: 'An internal error occurred' });
  }
  return reply.status(error.statusCode ?? 400).send({ error: error.message });
});
```
Add UUID validation in the route itself before hitting the DB:
```ts
// Validate UUID format before query
if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(request.params.id)) {
  return reply.status(400).send({ error: 'Invalid video ID' });
}
```

---

### SEC-02 — No server-side rate limiting on login endpoint (A04 — HIGH)
**Endpoint:** `POST /api/auth/login`  
**Severity:** High  

**Finding:** The frontend enforces a 5-attempt lockout (client-side only). The backend has a global rate limit (100 req/window) via `@fastify/rate-limit` but no per-endpoint per-IP limit on login. An attacker can make unlimited brute-force attempts directly against the API, bypassing the frontend lockout entirely. 10 consecutive failed login attempts all returned `401`, never `429`.

**Fix:** Add a strict per-IP rate limit on the login route:
```ts
// backend/src/routes/auth.ts
app.post('/login', {
  config: {
    rateLimit: {
      max: 5,
      timeWindow: '15 minutes',
      errorResponseBuilder: () => ({
        error: 'Too many login attempts. Try again in 15 minutes.',
      }),
    },
  },
  schema: { ... },
}, async (request, reply) => { ... });
```

---

### SEC-03 — File content not validated (magic bytes), only MIME type (A08 — MEDIUM)
**Endpoint:** `POST /api/videos/:id/upload`  
**Severity:** Medium  

**Finding:** The upload route validates `data.mimetype` (declared by the client in the multipart form). A client can send any file (shell script, PHP file, JSON) with `Content-Type: video/mp4` and it will be accepted and stored on disk. Tested: a JSON file uploaded with `type=video/mp4` was accepted and stored.

**Fix:** Read the first 12 bytes of the stream and verify against known video magic bytes before writing:
```ts
const MAGIC_BYTES: Record<string, Buffer[]> = {
  'video/mp4':       [Buffer.from([0x00,0x00,0x00,0x18,0x66,0x74,0x79,0x70]),
                      Buffer.from([0x00,0x00,0x00,0x20,0x66,0x74,0x79,0x70])],
  'video/quicktime': [Buffer.from([0x00,0x00,0x00,0x14,0x66,0x74,0x79,0x70])],
  'video/x-matroska':[Buffer.from([0x1a,0x45,0xdf,0xa3])],
  'video/webm':      [Buffer.from([0x1a,0x45,0xdf,0xa3])],
};
```
Read the first chunk of the stream, verify magic bytes, then pipe the remainder to disk.

---

### SEC-04 — XSS payload accepted and stored without sanitization (A03 — MEDIUM)
**Endpoint:** `POST /api/videos`  
**Severity:** Medium  

**Finding:** The title field accepts and stores raw HTML/script:
```json
{ "title": "<script>alert(1)</script>", "course": "XSS1", "department": "Test" }
```
The stored payload is returned verbatim by `GET /api/videos`. React's JSX rendering escapes this correctly in the current dashboard, but if the data is ever consumed by: (a) an embeddable player rendered outside React, (b) a mobile app, (c) PDF export, (d) email notifications — it becomes a stored XSS vector.

**Fix:** Sanitize string inputs on write at the API layer:
```ts
import { escape } from 'html-entities'; // or use DOMPurify server-side
title: escape(form.title.trim())
```
Or enforce a stricter schema allowing only printable non-HTML characters:
```ts
// Fastify schema
title: { type: 'string', maxLength: 200, pattern: '^[^<>{}]*$' }
```

---

### SEC-05 — Original filename not sanitized before DB storage (A08 — LOW-MEDIUM)
**Severity:** Low-Medium  

**Finding:** Path traversal attempt `../../etc/passwd` as the filename stores `"passwd"` as `original_filename` in the database. While the actual file is saved safely with a UUID filename (no traversal happens), the unsanitized original name is stored and returned in API responses. This could confuse admin UIs or trigger issues if the filename is later used in `Content-Disposition` headers.

**Fix:**
```ts
import { basename } from 'path';
const safeOriginalName = basename(data.filename).replace(/[^\w.\-]/g, '_');
```

---

### SEC-06 — JWT secret is a predictable dev value in .env (A02 — MEDIUM)
**Severity:** Medium (dev environment — critical if deployed as-is)  

**Finding:** `.env` contains:
```
JWT_SECRET=dev-jwt-secret-change-in-prod-min-32-chars!!
```
This is a known/predictable string. Anyone with access to the repo can forge valid JWTs.

**Fix:** Generate a cryptographically random secret and document the process:
```bash
openssl rand -hex 64
```
Add a startup validation that refuses to start if `JWT_SECRET` matches the dev default:
```ts
if (config.jwtSecret.startsWith('dev-jwt-secret')) {
  throw new Error('JWT_SECRET must be changed from the development default before running');
}
```

---

### SEC-07 — `unsafe-eval` in frontend CSP (A05 — LOW)
**Severity:** Low (dev only; must be fixed before production)  

**Finding:** `next.config.ts` includes `script-src 'self' 'unsafe-inline' 'unsafe-eval'`. `unsafe-eval` enables `eval()`, `Function()`, and dynamic code execution — precisely what CSP is designed to prevent.

**Fix:** `unsafe-eval` is required by Next.js in dev mode (Turbopack). For production builds:
```ts
const isDev = process.env.NODE_ENV === 'development';
`script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`
```
Long-term: implement nonce-based CSP to remove `unsafe-inline` as well.

---

### SEC-08 — No security event logging (A09 — MEDIUM)
**Severity:** Medium  

**Finding:** Failed login attempts are logged only as generic HTTP request/response entries (status 401). There is no structured security log capturing: IP address, email attempted, user-agent, or timestamp in a security-specific format. Without this, detecting brute-force patterns or account enumeration is impossible.

**Fix:** Add structured security logging to the auth route:
```ts
app.log.warn({
  event: 'login_failed',
  email: email.toLowerCase().trim(),
  ip: request.ip,
  userAgent: request.headers['user-agent'],
}, 'Failed login attempt');
```

---

## 3. Test Coverage Gaps

### COV-01 — `lib/api.ts` has 0% test coverage
**Severity:** Medium (TDD violation)  

The API client module (`src/lib/api.ts`) — which handles all fetch calls, error parsing, JWT storage, XHR upload — is entirely mocked out in unit tests. Zero real coverage. The integration-level behavior (network errors, token storage, XHR progress events) is never exercised by the test suite.

**Fix:** Add integration tests for `api.ts` using `msw` (Mock Service Worker) which intercepts real `fetch` calls at the network layer without requiring a live server.

---

### COV-02 — Root redirect page (`app/page.tsx`) has 0% coverage

**Fix:** Add a trivial test:
```ts
it('redirects to /login', () => {
  render(<RootPage />);
  expect(mockReplace).toHaveBeenCalledWith('/login');
});
```

---

### COV-03 — `upload/file/page.tsx` drag-drop and clear-file paths untested (42.85% function coverage)
**Lines uncovered:** 61–65 (`handleDrop`), 73–77 (`clearFile`), 90–92 (upload error path via drag)  

**Fix:** Add tests that simulate `fireEvent.dragOver` / `fireEvent.drop` and the clear (×) button.

---

### COV-04 — Backend `db/client.ts` and `db/seed.ts` not in coverage scope
Neither the DB pool initialisation nor the seed script are covered. Low priority but worth tracking.

---

## 4. npm Audit Summary

### Backend — 26 vulnerabilities (1 critical, 5 high, 20 moderate)
All in **Jest/testing** dev dependencies (`jest-snapshot`, `babel-plugin-istanbul`). No production dependency vulnerabilities.  
**Action:** Run `npm audit fix` in `/backend` — the critical/high items are in test infrastructure only and do not affect the running server. Monitor for fixes upstream.

### Frontend — 19 moderate vulnerabilities
One in `postcss` (XSS via unescaped `</style>`) — but the auto-fix would downgrade Next.js to 9.3.3 (breaking change). Wait for an official Next.js patch.  
**Action:** Track `postcss` advisory. Do not run `npm audit fix --force`.

---

## 5. What Is Working Well

| Check | Result |
|---|---|
| SQL injection (parameterized queries) | ✅ Safe — `pg` parameterized queries prevent all injection |
| JWT algorithm confusion (`none` alg) | ✅ Rejected with 401 |
| Tampered JWT signature | ✅ Rejected with 401 |
| Oversized inputs (100KB email) | ✅ Blocked by Fastify schema (max 254 chars) |
| CORS — rejects unknown origins | ✅ Only `http://localhost:3000` allowed |
| Unauthenticated API access | ✅ All protected routes return 401 |
| Double-upload prevention | ✅ Second upload to `ready` video returns 409 |
| Path traversal in filename | ✅ File stored safely with UUID; traversal path not used |
| Backend 100% unit test coverage | ✅ All routes, config, app bootstrap fully covered |
| Security headers (frontend) | ✅ X-Frame-Options DENY, HSTS, CSP, Referrer-Policy all present |
| Password hashing | ✅ bcrypt with cost 12; constant-time comparison prevents timing attacks |

---

## 6. Priority Fix Order

| # | Issue | Severity | Effort |
|---|---|---|---|
| 1 | SEC-02 — Server-side rate limit on login | High | Low (1 config block) |
| 2 | SEC-01 — Expose internal DB errors | High | Low (global error handler) |
| 3 | F-04/F-05/F-06 — Fix all 8 E2E test failures | Medium | Medium (rewrite E2E) |
| 4 | SEC-03 — Magic byte validation on upload | Medium | Medium |
| 5 | SEC-08 — Security event logging | Medium | Low |
| 6 | SEC-04 — XSS input sanitization | Medium | Low |
| 7 | SEC-05 — Sanitize original filename | Low | Low |
| 8 | COV-01 — api.ts integration tests (msw) | Medium | Medium |
| 9 | SEC-07 — Remove unsafe-eval in prod CSP | Low | Low |
| 10 | SEC-06 — JWT secret startup guard | Medium | Low |
