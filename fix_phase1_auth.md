# Auth Service — Phase 1 Fix Prompt for Claude CLI
<!-- Save this file in your project root and run: claude < fix_phase1_auth.md -->

You are a Senior Backend Engineer working on a production VOD platform built at IIT Kanpur.
The stack is: Fastify + TypeScript backend, PostgreSQL (raw pg pool), Redis (ElastiCache), JWT auth via HttpOnly cookies.

Your job today is ONLY the Auth Service. Do not touch video routes, frontend, or any other file outside the auth scope defined below.

---

## RULES — read these before touching any file

1. Read every file before editing it. Never assume content.
2. Make one change at a time. After each change, explain what you did and why.
3. Do not change function signatures that other routes depend on unless explicitly told to.
4. Do not install new packages without asking first.
5. If you are unsure about a file path, run `find . -type f -name "*.ts" | grep -v node_modules` and confirm before assuming.
6. After every file edit, re-read the file to confirm the change landed correctly.
7. Never leave a TODO comment. Either implement it or flag it explicitly to me.
8. Run the test suite after every logical group of changes and show me the output.

---

## CONTEXT — what was already done

The refactor session on 2026-06-25 established these rules (do not break them):
- Auth exclusively via HttpOnly cookie named `vod_token`
- No JWT in localStorage anywhere
- No `use client` on any page.tsx or layout.tsx
- Middleware at `frontend/src/middleware.ts` handles route guards
- Backend uses `fast-jwt` for signing (CVE in v4.0.5 — check version before doing anything)
- bcrypt with cost 12 for password hashing — do not change this
- The cookie name `vod_token` is used across all SSR pages — if you rename it, every frontend page breaks

---

## AUDIT FINDINGS YOU MUST FIX — in this exact order

### FIX 1 — Global Fastify error handler (SEC-01)

**Problem:** Passing an invalid UUID to any route returns raw PostgreSQL internals:
```json
{ "code": "22P02", "message": "invalid input syntax for type uuid..." }
```
This leaks the database type and internal error codes to any caller.

**What to do:**
1. Find the main Fastify app entry point (likely `backend/src/app.ts` or `backend/src/server.ts`)
2. Read it fully
3. Add a global `app.setErrorHandler` that:
   - Logs the full error internally via `app.log.error`
   - Returns `{ error: 'An internal error occurred' }` with status 500 for any unhandled or DB error
   - Still passes through intentional 4xx errors (validation errors, 401, 404) with their original message
   - Detects DB errors by checking if `error.code` is a PostgreSQL error code (starts with digits, e.g. `22P02`, `23505`)
4. Also add UUID format validation on any route that accepts an `:id` param — reject with 400 before hitting the DB:
```ts
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
if (!UUID_REGEX.test(request.params.id)) {
  return reply.status(400).send({ error: 'Invalid ID format' });
}
```
5. Run the test suite after this change and show output.
6. Manually verify: `curl http://localhost:3001/api/videos/not-a-valid-uuid` should now return `{ "error": "Invalid ID format" }` not a Postgres stack trace.

---

### FIX 2 — Per-IP rate limit on login (SEC-02)

**Problem:** The backend has a global rate limit (100 req/window) but no per-route per-IP limit on login. The frontend has a 5-attempt lockout but it is client-side only — bypassing it directly via the API allows unlimited brute force attempts.

**What to do:**
1. Find the auth routes file (likely `backend/src/routes/auth.ts`)
2. Read it fully
3. Check if `@fastify/rate-limit` is already installed — run `cat backend/package.json | grep rate-limit`
4. Add a route-level rate limit config to the login route ONLY:
```ts
{
  config: {
    rateLimit: {
      max: 5,
      timeWindow: '15 minutes',
      keyGenerator: (request) => request.ip,
      errorResponseBuilder: (_request, context) => ({
        error: `Too many login attempts. Try again in ${Math.ceil(context.ttl / 1000)} seconds.`,
      }),
    },
  }
}
```
5. Do NOT apply this to register or logout — only login.
6. Run test suite. Show output.
7. Verify: make 6 rapid POST requests to `/api/auth/login` and confirm the 6th returns 429.

---

### FIX 3 — JWT secret startup guard (SEC-06)

**Problem:** `.env` contains `JWT_SECRET=dev-jwt-secret-change-in-prod-min-32-chars!!` — a known predictable string. If this is deployed as-is, anyone with the repo can forge valid JWTs.

**What to do:**
1. Find where the app reads environment variables and boots (likely `backend/src/config.ts` or `backend/src/app.ts`)
2. Read it fully
3. Add a startup validation block that runs before `app.listen()`:
```ts
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.startsWith('dev-jwt-secret')) {
  throw new Error(
    'JWT_SECRET must be changed from the development default. ' +
    'Generate one with: openssl rand -hex 64'
  );
}
if (process.env.JWT_SECRET.length < 32) {
  throw new Error('JWT_SECRET must be at least 32 characters');
}
```
4. This check must throw BEFORE the server starts listening — it should prevent boot, not just log a warning.
5. After adding this, temporarily set `JWT_SECRET=dev-jwt-secret-test` in your local env and confirm the server refuses to start with the correct error message.
6. Then restore a valid secret and confirm the server starts normally.
7. Show me the boot log for both cases.

---

### FIX 4 — Structured security event logging (SEC-08)

**Problem:** Failed login attempts are logged only as generic `401` HTTP entries. There is no structured log capturing IP, email attempted, user-agent, or timestamp. Detecting brute-force or account enumeration attacks is impossible.

**What to do:**
1. In the auth routes file, find the login handler
2. Read the current logging setup — check if Pino is configured (Fastify uses Pino by default)
3. Add structured security logging in these exact places:

On failed login (wrong password or email not found):
```ts
request.log.warn({
  event: 'login_failed',
  email: email.toLowerCase().trim(),
  ip: request.ip,
  userAgent: request.headers['user-agent'],
  reason: 'invalid_credentials',
}, 'Failed login attempt');
```

On successful login:
```ts
request.log.info({
  event: 'login_success',
  userId: user.id,
  ip: request.ip,
  userAgent: request.headers['user-agent'],
}, 'Successful login');
```

On logout:
```ts
request.log.info({
  event: 'logout',
  userId: user.id,
  ip: request.ip,
}, 'User logged out');
```

4. Important: when email is not found, do NOT log the attempted email in a way that confirms existence. Log it as a security event but make sure the API response to the client is identical whether the email exists or not (`"Invalid credentials"` — never `"Email not found"`).
5. Run test suite. Show output.

---

### FIX 5 — Refresh token rotation (deferred security item)

**Problem:** A single JWT is issued on login with no rotation. A stolen cookie is valid until expiry. There is no revocation mechanism.

**What to do:**
1. First read the current login and logout handlers completely
2. Then read the Redis client setup (likely `backend/src/lib/redis.ts` or similar)
3. Propose the implementation plan to me BEFORE writing any code — specifically:
   - What the two cookies will be named
   - What the access token TTL will be
   - What the refresh token TTL will be
   - How the refresh token will be stored in Redis
   - What the `POST /auth/refresh` endpoint will look like
   - How logout will invalidate the refresh token
4. Wait for my confirmation before implementing.
5. This is the most complex change — do not rush it.

---

## AFTER ALL FIXES

Once Fixes 1–4 are done and Fix 5 is planned:

1. Run the full backend test suite: `cd backend && npm test -- --watchAll=false 2>&1`
2. Show me the complete output
3. If any previously passing test now fails, fix it before moving on
4. Produce a short summary in this format:

```
FIX 1 — Global error handler:     DONE / FAILED
FIX 2 — Login rate limit:         DONE / FAILED
FIX 3 — JWT startup guard:        DONE / FAILED
FIX 4 — Security logging:         DONE / FAILED
FIX 5 — Refresh token plan:       PROPOSED (waiting for approval)

Tests before: XX passing
Tests after:  XX passing
New tests added: XX
```

---

## WHAT NOT TO DO

- Do not touch `frontend/` at all
- Do not touch video routes, analytics routes, or team routes
- Do not change the cookie name `vod_token` (frontend depends on it)
- Do not change bcrypt cost factor
- Do not add new npm packages without asking
- Do not fix things not listed above — if you spot something else, flag it to me as a note, do not fix it silently
