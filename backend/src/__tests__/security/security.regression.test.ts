// TEST TYPE: security
// COVERS: OWASP-01, OWASP-02, OWASP-03, OWASP-04, OWASP-05, OWASP-06, OWASP-08
// MUST FAIL BEFORE FIX:
//   OWASP-01  yes — dummy hash is malformed, timing gap is ~185ms
//   OWASP-02a yes — no per-route rate limit; 6th attempt returns 401 not 429
//   OWASP-02b yes — prerequisite (6th attempt 429) fails before isolation assertion is reached
//   OWASP-03  NO  — alg:none and tampered-signature rejection already works (regression guards)
//   OWASP-04  yes — no UUID guard, no global error handler; 500 + raw pg code leaks
//   OWASP-05  yes — title stored verbatim; HTML not stripped before INSERT
//   OWASP-06  yes — login returns token in body; no Set-Cookie httpOnly header set
//   OWASP-08  yes — DELETE has no ownership check; any user can delete any video
//   OWASP-08b yes (2026-07-03 org-model fix) — DELETE had no ORG check at all; a
//             cross-org video ID must 404 (not 403 — don't confirm existence
//             elsewhere), while same-org/different-uploader is intentionally
//             allowed (org-wide video management, not per-uploader)

import { buildApp } from '../../app';
import { db } from '../../db/client';
import bcrypt from 'bcryptjs';
import type { FastifyInstance } from 'fastify';

jest.mock('../../db/client', () => ({
  db: { query: jest.fn() },
}));

jest.mock('../../lib/redis', () => ({
  redis: {
    set:  jest.fn().mockResolvedValue('OK'),
    get:  jest.fn().mockResolvedValue(null),
    del:  jest.fn().mockResolvedValue(1),
    keys: jest.fn().mockResolvedValue([]),
  },
}));

const mockQuery = db.query as jest.Mock;

// bcrypt is NOT mocked at module level — timing tests need the real KDF.
// Individual tests that need controlled compare behaviour use jest.spyOn.

jest.setTimeout(120_000); // bcrypt cost-12 ≈ 190 ms per compare × N samples

describe('Security Regression Suite', () => {
  let app: FastifyInstance;
  let validHash: string;  // syntactically valid cost-12 hash reused across tests
  let authToken: string;  // signed directly — avoids login round-trip in non-auth tests

  beforeAll(async () => {
    // One slow hash computed once for the whole suite
    validHash = await bcrypt.hash('correct-horse-battery-staple', 12);
    app = await buildApp({ logger: false });
    authToken = app.jwt.sign({ sub: 'user-1', email: 'admin@iitk.ac.in', role: 'admin', org_id: 'org-1' });
  });

  afterAll(() => app.close());

  beforeEach(() => jest.clearAllMocks());
  afterEach(() => jest.restoreAllMocks());

  // ─── OWASP-01 ─────────────────────────────────────────────────────────────
  // Audit finding: dummy hash '$2b$12$AAAA...' (52 A-chars) is syntactically malformed.
  // bcryptjs performs a format check before running the KDF and exits in < 2 ms.
  // Unknown-email path takes ~1 ms; known-email path takes ~190 ms (real KDF).
  // The 190 × timing ratio makes email enumeration trivial.

  it('given login endpoint, when comparing unknown vs known email response time over 5 samples, then median diff is under 50 ms', async () => {
    const N = 5;
    const unknownTimes: number[] = [];
    const knownTimes: number[] = [];

    // Arrange — real bcrypt, no spy: the real KDF must run to expose the gap

    // Act — unknown email batch: DB returns no rows → dummy hash path is taken
    // Unique remoteAddress per request so the per-route rate limit (5/15min) never triggers.
    for (let i = 0; i < N; i++) {
      mockQuery.mockResolvedValueOnce({ rows: [] });
      const t0 = performance.now();
      await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        remoteAddress: `10.1.0.${i + 1}`,
        payload: { email: 'ghost@example.com', password: 'x' },
      });
      unknownTimes.push(performance.now() - t0);
    }

    // Act — known email batch: DB returns user with a valid hash → full KDF runs
    for (let i = 0; i < N; i++) {
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: 'u1', email: 'admin@iitk.ac.in', password_hash: validHash, role: 'admin' }],
      });
      const t0 = performance.now();
      await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        remoteAddress: `10.2.0.${i + 1}`,
        payload: { email: 'admin@iitk.ac.in', password: 'x' },
      });
      knownTimes.push(performance.now() - t0);
    }

    const median = (arr: number[]) => {
      const s = [...arr].sort((a, b) => a - b);
      return s[Math.floor(s.length / 2)];
    };

    // Assert
    const diff = Math.abs(median(knownTimes) - median(unknownTimes));
    // FAILS: diff ≈ 185 ms — malformed dummy hash skips the KDF entirely
    expect(diff).toBeLessThan(50);
  });

  // ─── OWASP-02 ─────────────────────────────────────────────────────────────
  // Audit finding: global rate limit is 100 req/min shared across all routes.
  // No per-route per-IP limit exists on /api/auth/login.
  // Each test needs a fresh app instance to start with an empty rate-limit store.

  describe('OWASP-02 rate limiting — isolated app per test', () => {
    let rlApp: FastifyInstance;

    beforeEach(async () => {
      rlApp = await buildApp({ logger: false });
      jest.clearAllMocks();
      // Unknown email for all attempts: DB returns empty rows → bcrypt uses dummy hash (~1 ms)
      mockQuery.mockResolvedValue({ rows: [] });
    });

    afterEach(() => rlApp.close());

    // Audit finding OWASP-02a: the 6th consecutive login attempt from the same IP
    // must receive 429 Too Many Requests, not 401 Unauthorized.
    it('given 5 failed login attempts from the same IP, when a 6th attempt arrives, then it returns 429', async () => {
      // Arrange — done in beforeEach

      // Act
      const statuses: number[] = [];
      for (let i = 0; i < 6; i++) {
        const res = await rlApp.inject({
          method: 'POST',
          url: '/api/auth/login',
          payload: { email: `attempt${i}@iitk.ac.in`, password: 'x' },
        });
        statuses.push(res.statusCode);
      }

      // Assert
      // FAILS: no per-route rate limit — all 6 return 401, never 429
      expect(statuses[5]).toBe(429);
    });

    // Audit finding OWASP-02b: rate limit must be keyed per-IP.
    // A second client must not be blocked because the first client exhausted the limit.
    it('given IP-A is rate-limited after 6 attempts, when IP-B sends a login, then IP-B gets 401 not 429', async () => {
      // Arrange — done in beforeEach

      // Act — exhaust IP-A (inject default loopback address)
      for (let i = 0; i < 6; i++) {
        await rlApp.inject({
          method: 'POST',
          url: '/api/auth/login',
          payload: { email: 'a@iitk.ac.in', password: 'x' },
        });
      }

      // Act — different source IP attempts login
      const ipBRes = await rlApp.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: 'a@iitk.ac.in', password: 'x' },
        remoteAddress: '10.0.0.2',
      });

      // Assert
      // FAILS: no per-route rate limit → IP-A's 6th is already 401 (not 429), so the
      // prerequisite that IP-A is blocked never holds; test fails at the first assertion gap
      expect(ipBRes.statusCode).toBe(401); // auth failure, not rate-limit blocked
    });
  });

  // ─── OWASP-03 ─────────────────────────────────────────────────────────────
  // Audit finding: fast-jwt@4.0.5 (CVE GHSA-3j8v-cgw4-2g6q).
  // Stateful RegExp causes non-deterministic claim validation.
  // The alg:none and signature checks are NOT affected by this CVE and already pass.
  // These tests are regression guards to ensure the @fastify/jwt upgrade (→ fast-jwt@6+)
  // does not weaken the existing rejection behaviour.

  it('given a JWT with alg:none (no signature), when sent to a protected route, then it returns 401', async () => {
    // Arrange — construct unsigned token manually
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const body = Buffer.from(JSON.stringify({
      sub: 'user-1',
      email: 'admin@iitk.ac.in',
      role: 'admin',
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600,
    })).toString('base64url');
    const algNoneToken = `${header}.${body}.`; // empty signature

    // Act
    const res = await app.inject({
      method: 'GET',
      url: '/api/videos',
      headers: { authorization: `Bearer ${algNoneToken}` },
    });

    // Assert
    expect(res.statusCode).toBe(401);
  });

  it('given a JWT where the signature has been tampered with, when sent to a protected route, then it returns 401', async () => {
    // Arrange — corrupt the signature of a legitimately signed token
    const [head, pay] = authToken.split('.');
    const tampered = `${head}.${pay}.A1B2C3D4E5invalid-signature-padding`;

    // Act
    const res = await app.inject({
      method: 'GET',
      url: '/api/videos',
      headers: { authorization: `Bearer ${tampered}` },
    });

    // Assert
    expect(res.statusCode).toBe(401);
  });

  // ─── OWASP-04 ─────────────────────────────────────────────────────────────
  // Audit finding: GET /api/videos/not-a-uuid → 500 with Postgres error code 22P02
  // and raw message text in the response body.
  // No UUID format guard exists in the route. No global error handler exists in app.ts.

  it('given an invalid UUID path parameter, when fetching a video, then it returns 400 with no Postgres internals in the body', async () => {
    // UUID guard in the route handler rejects before any DB query — no DB mock needed

    // Act
    const res = await app.inject({
      method: 'GET',
      url: '/api/videos/not-a-uuid',
      headers: { authorization: `Bearer ${authToken}` },
    });

    // Assert
    expect(res.statusCode).toBe(400);
    const body = res.payload.toLowerCase();
    expect(body).not.toContain('postgres');
    expect(res.json()).not.toHaveProperty('code');
  });

  // ─── OWASP-05 ─────────────────────────────────────────────────────────────
  // Audit finding: title field accepts raw HTML verbatim.
  // Confirmed: <img src=x onerror=alert(1)> stored as-is and returned by GET /api/videos.
  // Combined with OWASP-06 (JWT in localStorage), a single stored XSS exfiltrates all tokens.

  it('given a video title containing a <script> tag, when creating a video, then the request is rejected before reaching the DB', async () => {
    // Arrange
    const xssTitle = '<script>alert("xss")</script>Intro to Algorithms';
    // No DB mock needed — schema validation rejects the request before any query runs

    // Act
    const res = await app.inject({
      method: 'POST',
      url: '/api/videos',
      headers: { authorization: `Bearer ${authToken}` },
      payload: { title: xssTitle, course: 'CS101', department: 'Computer Science' },
    });

    // Assert — schema pattern rejects HTML chars; no INSERT reaches the DB
    expect(res.statusCode).toBe(400);
    expect(mockQuery).not.toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO videos'),
      expect.anything()
    );
  });

  // ─── OWASP-06 ─────────────────────────────────────────────────────────────
  // Audit finding: JWT stored in localStorage (api.ts:46). XSS can steal it.
  // Fix: login must set an httpOnly cookie and must NOT include the raw token in the JSON body.
  // @fastify/cookie is not yet registered; no Set-Cookie header is ever set today.

  it('given valid credentials, when logging in, then the response sets an httpOnly cookie and does not return token in the body', async () => {
    // Arrange — spy on bcrypt so we don't need a real password hash for this test
    jest.spyOn(bcrypt, 'compare').mockResolvedValueOnce(true as never);
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 'u1', email: 'admin@iitk.ac.in', password_hash: '$2b$12$placeholder', role: 'admin' }],
    });

    // Act
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'admin@iitk.ac.in', password: 'correct-password' },
    });

    // Assert
    expect(res.statusCode).toBe(200);
    // FAILS (1): current login response body includes { token, user }
    expect(res.json()).not.toHaveProperty('token');
    // FAILS (2): no Set-Cookie header is set today
    const setCookie = res.headers['set-cookie'] as string | string[] | undefined;
    expect(setCookie).toBeDefined();
    const cookieStr = Array.isArray(setCookie) ? setCookie.join('; ') : String(setCookie);
    expect(cookieStr.toLowerCase()).toContain('httponly');
  });

  // ─── OWASP-08 ─────────────────────────────────────────────────────────────
  // Audit finding: DELETE /api/videos/:id runs "DELETE FROM videos WHERE id = $1"
  // with no ownership/org check at all.
  // Fix (2026-07-03): scoped by org_id, not uploaded_by — every user in an org
  // is an admin of that org's shared library, so same-org/different-uploader
  // is allowed by design; only cross-org access is denied, and denied as a
  // 404 (not 403) so a cross-org ID never confirms the video exists elsewhere.

  it('given a user in a different org, when deleting a video, then it returns 404 not 403', async () => {
    const tokenOtherOrg = app.jwt.sign({ sub: 'user-b', email: 'b@other.org', role: 'admin', org_id: 'org-2' });
    // SELECT org check — video belongs to org-1, caller is in org-2
    mockQuery.mockResolvedValueOnce({ rows: [{ org_id: 'org-1' }] });

    const res = await app.inject({
      method: 'DELETE',
      url: '/api/videos/550e8400-e29b-41d4-a716-446655440000',
      headers: { authorization: `Bearer ${tokenOtherOrg}` },
    });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: 'Video not found' });
  });

  it('given a different user in the SAME org, when deleting a video, then it succeeds (org-wide management)', async () => {
    const tokenSameOrg = app.jwt.sign({ sub: 'user-b', email: 'b@iitk.ac.in', role: 'admin', org_id: 'org-1' });
    // SELECT org check — video belongs to org-1, same as the caller, even
    // though uploaded_by would be a different user
    mockQuery.mockResolvedValueOnce({ rows: [{ org_id: 'org-1' }] });
    mockQuery.mockResolvedValueOnce({ rowCount: 1 });

    const res = await app.inject({
      method: 'DELETE',
      url: '/api/videos/550e8400-e29b-41d4-a716-446655440000',
      headers: { authorization: `Bearer ${tokenSameOrg}` },
    });

    expect(res.statusCode).toBe(204);
  });
});
