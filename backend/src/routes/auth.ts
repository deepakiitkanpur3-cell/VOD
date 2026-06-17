import { FastifyInstance } from 'fastify';
import bcrypt from 'bcryptjs';
import { db } from '../db/client';

export async function authRoutes(app: FastifyInstance) {
  // POST /api/auth/login
  app.post<{ Body: { email: string; password: string } }>(
    '/login',
    {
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
      // Always run bcrypt compare to prevent timing attacks when user not found
      const hash = user?.password_hash ?? '$2b$12$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
      const valid = await bcrypt.compare(password, hash);

      if (!user || !valid) {
        return reply.status(401).send({ error: 'Invalid email or password' });
      }

      const token = app.jwt.sign(
        { sub: user.id, email: user.email, role: user.role },
        { expiresIn: '8h' }
      );

      return reply.send({
        token,
        user: { id: user.id, email: user.email, role: user.role },
      });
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
}
