import { FastifyInstance } from 'fastify';
import bcrypt from 'bcryptjs';
import { randomBytes } from 'crypto';
import { db } from '../db/client';

// Pre-computed at startup so unknown-email path runs the same KDF cost as known-email path.
// Prevents timing-based email enumeration (OWASP-01).
const DUMMY_HASH = bcrypt.hashSync(randomBytes(32).toString('hex'), 12);

export async function authRoutes(app: FastifyInstance) {
  // POST /api/auth/login
  app.post<{ Body: { email: string; password: string } }>(
    '/login',
    {
      config: {
        rateLimit: { max: 5, timeWindow: '15 minutes' },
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

      const { rows } = await db.query(
        'SELECT id, email, password_hash, role FROM users WHERE email = $1',
        [email.toLowerCase().trim()]
      );

      const user = rows[0];
      const hash = user?.password_hash ?? DUMMY_HASH;
      const valid = await bcrypt.compare(password, hash);

      if (!user || !valid) {
        return reply.status(401).send({ error: 'Invalid email or password' });
      }

      const token = app.jwt.sign(
        { sub: user.id, email: user.email, role: user.role },
        { expiresIn: '8h' }
      );

      return reply
        .setCookie('vod_token', token, {
          httpOnly: true,
          secure: process.env.NODE_ENV === 'production',
          sameSite: 'strict',
          path: '/',
          maxAge: 8 * 60 * 60,
        })
        .send({ user: { id: user.id, email: user.email, role: user.role } });
    }
  );

  // GET /api/auth/me
  app.get('/me', { onRequest: [app.authenticate] }, async (request, reply) => {
    const { rows } = await db.query(
      'SELECT id, email, role, created_at FROM users WHERE id = $1',
      [request.user.sub]
    );
    if (rows.length === 0) return reply.status(404).send({ error: 'User not found' });
    return reply.send(rows[0]);
  });

  // POST /api/auth/logout
  app.post('/logout', async (_request, reply) => {
    return reply
      .clearCookie('vod_token', { path: '/' })
      .send({ ok: true });
  });
}
