// TEST TYPE: integration
// COVERS: OWASP-01 — timing attack on login, dummy hash mitigation
// MUST FAIL BEFORE FIX: yes
//   Root cause: dummy hash '$2b$12$AAAA...' (52 A-chars) is syntactically malformed.
//   bcryptjs detects the invalid encoding and returns false in < 2 ms without running the KDF.
//   Known-email path: bcryptjs runs the full cost-12 KDF ≈ 190 ms.
//   Timing ratio ≈ 100×. Any attacker measuring response time can enumerate valid emails.
//
//   Fix required: generate a valid bcrypt hash at startup:
//     const DUMMY_HASH = await bcrypt.hash(randomBytes(32).toString('hex'), 12);
//   Use DUMMY_HASH as the fallback when the email is not found. This ensures the KDF
//   always runs, making unknown-email and known-email paths statistically indistinguishable.

import { buildApp } from '../../app';
import { db } from '../../db/client';

jest.mock('../../lib/redis', () => ({
  redis: {
    set:  jest.fn().mockResolvedValue('OK'),
    get:  jest.fn().mockResolvedValue(null),
    del:  jest.fn().mockResolvedValue(1),
    keys: jest.fn().mockResolvedValue([]),
  },
}));
import bcrypt from 'bcryptjs';

jest.mock('../../db/client', () => ({
  db: { query: jest.fn() },
}));

const mockQuery = db.query as jest.Mock;

// Real bcrypt — must NOT be mocked. The whole point is to measure the real KDF cost.
jest.setTimeout(120_000); // 10 known-email samples × ~190 ms + headroom = ~2.5 s

describe('OWASP-01 — login timing parity (10-sample median)', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let validHash: string;

  beforeAll(async () => {
    // Compute a syntactically correct cost-12 hash once.
    // This is the hash a real registered user would have in the DB.
    validHash = await bcrypt.hash('timing-test-reference-password', 12);
    app = await buildApp({ logger: false });
  });

  afterAll(() => app.close());

  beforeEach(() => jest.clearAllMocks());

  it(
    'given login endpoint, when comparing 10 unknown-email vs 10 known-email response times, then the median difference is under 50 ms',
    async () => {
      const N = 10;
      const unknownTimes: number[] = [];
      const knownTimes: number[] = [];

      // Arrange
      // No bcrypt spy — real implementation must run so the timing gap is observable.
      // Unknown email: DB returns empty rows → auth.ts falls back to dummy hash
      //   '$2b$12$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
      //   bcryptjs rejects this as malformed and returns false immediately.
      // Known email:   DB returns user with validHash → full cost-12 KDF runs.

      // Act — unknown email batch
      // Unique remoteAddress per request so the per-route rate limit (5/15min) never triggers.
      for (let i = 0; i < N; i++) {
        mockQuery.mockResolvedValueOnce({ rows: [] });
        const t0 = performance.now();
        await app.inject({
          method: 'POST',
          url: '/api/auth/login',
          remoteAddress: `10.1.0.${i + 1}`,
          payload: { email: 'nobody@example.com', password: 'x' },
        });
        unknownTimes.push(performance.now() - t0);
      }

      // Act — known email batch
      for (let i = 0; i < N; i++) {
        mockQuery.mockResolvedValueOnce({
          rows: [{
            id: 'u1',
            email: 'admin@iitk.ac.in',
            password_hash: validHash,
            role: 'admin',
          }],
        });
        const t0 = performance.now();
        await app.inject({
          method: 'POST',
          url: '/api/auth/login',
          remoteAddress: `10.2.0.${i + 1}`,
          payload: { email: 'admin@iitk.ac.in', password: 'x' }, // wrong password — compare still runs KDF
        });
        knownTimes.push(performance.now() - t0);
      }

      // Assert — use median to suppress JIT / GC outliers
      const median = (arr: number[]) => {
        const sorted = [...arr].sort((a, b) => a - b);
        const mid = Math.floor(sorted.length / 2);
        return sorted.length % 2 === 0
          ? (sorted[mid - 1] + sorted[mid]) / 2
          : sorted[mid];
      };

      const medUnknown = median(unknownTimes);
      const medKnown = median(knownTimes);
      const diff = Math.abs(medKnown - medUnknown);

      // Diagnostic output — visible in the test failure message
      console.info(
        `[timing-audit] median unknown=${medUnknown.toFixed(1)} ms  known=${medKnown.toFixed(1)} ms  diff=${diff.toFixed(1)} ms`
      );

      // FAILS: medUnknown ≈ 1–2 ms, medKnown ≈ 185–195 ms, diff ≈ 185 ms >> 50 ms
      expect(diff).toBeLessThan(50);
    }
  );
});
