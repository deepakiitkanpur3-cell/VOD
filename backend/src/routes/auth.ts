import { FastifyInstance } from 'fastify';
import bcrypt from 'bcryptjs';
import { randomBytes, randomUUID } from 'crypto';
import { db } from '../db/client';
import { redis } from '../lib/redis';
import { enterTenantOrg, withCrossTenantLookup } from '../lib/tenant-context';

// Pre-computed at startup so unknown-email path runs the same KDF cost as known-email path.
// Prevents timing-based email enumeration (OWASP-01).
const DUMMY_HASH = bcrypt.hashSync(randomBytes(32).toString('hex'), 12);

const ACCESS_TTL_SEC  = 15 * 60;           // 15 minutes
const REFRESH_TTL_SEC = 7 * 24 * 60 * 60; // 7 days

// Cursor-based key enumeration — unlike KEYS, never blocks the Redis event
// loop for other clients while walking a large keyspace.
async function scanKeys(pattern: string): Promise<string[]> {
  const keys: string[] = [];
  let cursor = '0';
  do {
    const [nextCursor, batch] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', 100);
    keys.push(...batch);
    cursor = nextCursor;
  } while (cursor !== '0');
  return keys;
}

function cookieOpts(maxAge: number) {
  return {
    httpOnly: true  as const,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict' as const,
    path:    '/',
    maxAge,
  };
}

async function issueTokenPair(
  app: FastifyInstance,
  user: { id: string; email: string; role: string; org_id: string }
) {
  const accessToken = app.jwt.sign(
    { sub: user.id, email: user.email, role: user.role, org_id: user.org_id },
    { expiresIn: '15m' }
  );

  const tokenId     = randomUUID();
  const refreshToken = app.jwt.sign(
    { sub: user.id, tokenId },
    { expiresIn: '7d' }
  );

  await redis.set(
    `refresh:${user.id}:${tokenId}`,
    JSON.stringify({ userId: user.id, issuedAt: Date.now() }),
    'EX',
    REFRESH_TTL_SEC
  );

  return { accessToken, refreshToken };
}

export async function authRoutes(app: FastifyInstance) {
  // POST /api/auth/register
  app.post<{
    Body: {
      org_name: string;
      username: string;
      email: string;
      password: string;
      phone: string;
      logo_url?: string;
    };
  }>(
    '/register',
    {
      config: { rateLimit: { max: 3, timeWindow: '1 hour' } },
      schema: {
        body: {
          type: 'object',
          required: ['org_name', 'username', 'email', 'password', 'phone'],
          additionalProperties: false,
          properties: {
            org_name: { type: 'string', minLength: 1, maxLength: 200 },
            username: { type: 'string', minLength: 3, maxLength: 100, pattern: '^[a-zA-Z0-9_-]+$' },
            email:    { type: 'string', maxLength: 254 },
            password: { type: 'string', minLength: 8, maxLength: 128 },
            phone:    { type: 'string', minLength: 7, maxLength: 20 },
            logo_url: { type: 'string', maxLength: 2048 },
          },
        },
      },
    },
    async (request, reply) => {
      const { org_name, username, email, password, phone, logo_url } = request.body;
      const normalizedEmail = email.toLowerCase().trim();

      // Email/username are global identities, not per-org — this check must
      // see across every org's users, so it deliberately crosses the tenant
      // boundary (see tenant-context.ts's withCrossTenantLookup).
      const { rows: existing } = await withCrossTenantLookup(() => db.query(
        'SELECT id FROM users WHERE email = $1 OR username = $2',
        [normalizedEmail, username.trim()]
      ));
      if (existing.length > 0) {
        return reply.status(409).send({ error: 'Email or username already registered' });
      }

      const password_hash = await bcrypt.hash(password, 12);

      // Self-registration always creates a brand-new organization — there is no
      // "join an existing org" flow yet — so the org insert and user insert are
      // wrapped in a transaction for atomicity.
      const client = await db.connect();
      let user: { id: string; email: string; username: string; org_name: string; role: string; org_id: string };
      try {
        await client.query('BEGIN');
        // This transaction runs on a client checked out directly via
        // db.connect(), bypassing db/client.ts's tenant-context wrapper — so
        // the RLS bypass GUC has to be set here explicitly, transaction-
        // scoped, matching the pattern lib/audit.ts uses for audit.org_id.
        // Needed because the new user's org_id belongs to the org just
        // created below, which no session context can match yet.
        await client.query(`SELECT set_config('app.rls_bypass', 'cross_tenant_lookup', true)`);
        const { rows: orgRows } = await client.query(
          'INSERT INTO organizations (name) VALUES ($1) RETURNING id',
          [org_name.trim()]
        );
        const orgId = orgRows[0].id;

        const { rows: userRows } = await client.query(
          `INSERT INTO users (org_name, username, email, password_hash, phone, logo_url, role, org_id)
           VALUES ($1, $2, $3, $4, $5, $6, 'admin', $7)
           RETURNING id, email, username, org_name, role, org_id`,
          [org_name.trim(), username.trim(), normalizedEmail, password_hash, phone.trim(), logo_url ?? null, orgId]
        );
        user = userRows[0];
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }

      const { accessToken, refreshToken } = await issueTokenPair(app, user);

      return reply
        .setCookie('vod_token',   accessToken,  cookieOpts(ACCESS_TTL_SEC))
        .setCookie('vod_refresh', refreshToken, cookieOpts(REFRESH_TTL_SEC))
        .status(201)
        .send({ user: { id: user.id, email: user.email, role: user.role } });
    }
  );

  // POST /api/auth/login
  app.post<{ Body: { email: string; password: string } }>(
    '/login',
    {
      config: {
        rateLimit: {
          max: 5,
          timeWindow: '15 minutes',
          keyGenerator: (request) => request.ip,
          errorResponseBuilder: (_request, context) => {
            const err = new Error(
              `Too many login attempts. Try again in ${Math.ceil((context as { ttl: number }).ttl / 1000)} seconds.`
            ) as Error & { statusCode: number };
            err.statusCode = 429;
            return err;
          },
        },
      },
      schema: {
        body: {
          type: 'object',
          required: ['email', 'password'],
          properties: {
            email:    { type: 'string', maxLength: 254 },
            password: { type: 'string', maxLength: 128, minLength: 1 },
          },
        },
      },
    },
    async (request, reply) => {
      const { email, password } = request.body;

      // Org isn't known until this row is found — deliberately crosses the
      // tenant boundary (see tenant-context.ts's withCrossTenantLookup).
      const { rows } = await withCrossTenantLookup(() => db.query(
        'SELECT id, email, password_hash, role, org_id FROM users WHERE email = $1',
        [email.toLowerCase().trim()]
      ));

      const user = rows[0];
      const hash = user?.password_hash ?? DUMMY_HASH;
      const valid = await bcrypt.compare(password, hash);

      if (!user || !valid) {
        request.log.warn({
          event: 'login_failed',
          email: email.toLowerCase().trim(),
          ip: request.ip,
          userAgent: request.headers['user-agent'],
          reason: 'invalid_credentials',
        }, 'Failed login attempt');
        return reply.status(401).send({ error: 'Invalid email or password' });
      }

      request.log.info({
        event: 'login_success',
        userId: user.id,
        ip: request.ip,
        userAgent: request.headers['user-agent'],
      }, 'Successful login');

      const { accessToken, refreshToken } = await issueTokenPair(app, user);

      return reply
        .setCookie('vod_token',   accessToken,  cookieOpts(ACCESS_TTL_SEC))
        .setCookie('vod_refresh', refreshToken, cookieOpts(REFRESH_TTL_SEC))
        .send({ user: { id: user.id, email: user.email, role: user.role } });
    }
  );

  // GET /api/auth/me
  app.get('/me', { onRequest: [app.authenticate] }, async (request, reply) => {
    enterTenantOrg(request.user.org_id);
    const { rows } = await db.query(
      'SELECT id, email, role, created_at FROM users WHERE id = $1',
      [request.user.sub]
    );
    if (rows.length === 0) return reply.status(404).send({ error: 'User not found' });
    return reply.send(rows[0]);
  });

  // POST /api/auth/refresh
  app.post(
    '/refresh',
    {
      // Every other auth-sensitive route (login, register) has a per-route
      // limit tighter than the global 100/min; refresh had none. Generous
      // enough for legitimate multi-tab/multi-device use (each access token
      // is only good for 15 minutes) while still bounding brute-force/replay
      // spam attempts.
      config: {
        rateLimit: {
          max: 20,
          timeWindow: '5 minutes',
          keyGenerator: (request) => request.ip,
        },
      },
    },
    async (request, reply) => {
    const refreshCookie = request.cookies.vod_refresh;
    if (!refreshCookie) {
      return reply.status(401).send({ error: 'No refresh token' });
    }

    let payload: { sub: string; tokenId: string };
    try {
      payload = app.jwt.verify<{ sub: string; tokenId: string }>(refreshCookie);
    } catch {
      return reply.status(401).send({ error: 'Invalid refresh token' });
    }

    const { sub: userId, tokenId } = payload;
    const redisKey = `refresh:${userId}:${tokenId}`;

    const stored = await redis.get(redisKey);
    if (!stored) {
      // Token missing from Redis — either already used or revoked.
      // Treat as a possible replay attack: revoke ALL refresh tokens for this user.
      // SCAN (not KEYS) — KEYS blocks the single-threaded Redis event loop for
      // every client while it walks the whole keyspace; SCAN is cursor-based
      // and non-blocking, at the cost of needing a loop here.
      const allKeys = await scanKeys(`refresh:${userId}:*`);
      if (allKeys.length > 0) {
        await redis.del(...allKeys);
      }
      request.log.warn({
        event: 'refresh_token_replay',
        userId,
        ip: request.ip,
      }, 'Possible refresh token replay — all tokens revoked');
      return reply.status(401).send({ error: 'Refresh token expired or already used' });
    }

    // Single-use: delete the consumed token before issuing a new pair
    await redis.del(redisKey);

    // The refresh JWT only proves identity (sub), not org — but that's
    // exactly this row's own primary key, so this deliberately crosses the
    // tenant boundary to look it up (see tenant-context.ts).
    const { rows } = await withCrossTenantLookup(() => db.query(
      'SELECT id, email, role, org_id FROM users WHERE id = $1',
      [userId]
    ));
    if (rows.length === 0) {
      return reply.status(401).send({ error: 'User not found' });
    }

    const user = rows[0];
    const { accessToken, refreshToken } = await issueTokenPair(app, user);

    request.log.info({
      event: 'token_refreshed',
      userId,
      ip: request.ip,
    }, 'Tokens rotated');

    return reply
      .setCookie('vod_token',   accessToken,  cookieOpts(ACCESS_TTL_SEC))
      .setCookie('vod_refresh', refreshToken, cookieOpts(REFRESH_TTL_SEC))
      .send({ ok: true });
    }
  );

  // POST /api/auth/logout
  app.post('/logout', async (request, reply) => {
    try {
      const refreshCookie = request.cookies.vod_refresh;
      if (refreshCookie) {
        const decoded = app.jwt.decode<{ sub: string; tokenId: string }>(refreshCookie);
        if (decoded?.sub && decoded?.tokenId) {
          await redis.del(`refresh:${decoded.sub}:${decoded.tokenId}`);
        }
        request.log.info({
          event: 'logout',
          userId: decoded?.sub,
          ip: request.ip,
        }, 'User logged out');
      }
    } catch {
      // best-effort: always clear cookies regardless
    }
    return reply
      .clearCookie('vod_token',   { path: '/' })
      .clearCookie('vod_refresh', { path: '/' })
      .send({ ok: true });
  });
}
