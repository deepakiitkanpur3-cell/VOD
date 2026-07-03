import { FastifyInstance } from 'fastify';
import bcrypt from 'bcryptjs';
import { db } from '../db/client';

export async function userRoutes(app: FastifyInstance) {
  app.addHook('onRequest', app.authenticate);

  // GET /api/users — list all users (admin only)
  app.get('/', async (request, reply) => {
    if (request.user.role !== 'admin') {
      return reply.status(403).send({ error: 'Admin access required' });
    }
    const { rows } = await db.query(
      'SELECT id, email, role, created_at FROM users WHERE org_id = $1 ORDER BY created_at ASC',
      [request.user.org_id]
    );
    return reply.send(rows);
  });

  // POST /api/users — create a new user account (admin only)
  app.post<{ Body: { email: string; password: string; role?: string } }>(
    '/',
    {
      schema: {
        body: {
          type: 'object',
          required: ['email', 'password'],
          properties: {
            email:    { type: 'string', maxLength: 254 },
            password: { type: 'string', minLength: 8, maxLength: 128 },
            role:     { type: 'string', enum: ['admin', 'operator'] },
          },
        },
      },
    },
    async (request, reply) => {
      if (request.user.role !== 'admin') {
        return reply.status(403).send({ error: 'Admin access required' });
      }

      const { email, password, role = 'admin' } = request.body;
      const normalizedEmail = email.toLowerCase().trim();

      const { rows: existing } = await db.query(
        'SELECT id FROM users WHERE email = $1',
        [normalizedEmail]
      );
      if (existing.length > 0) {
        return reply.status(409).send({ error: 'Email already registered' });
      }

      const password_hash = await bcrypt.hash(password, 12);
      // Joins the inviter's own org — this is the "add a teammate" path,
      // distinct from self-registration's "create a new org" path.
      const { rows } = await db.query(
        `INSERT INTO users (email, password_hash, role, org_id)
         VALUES ($1, $2, $3, $4)
         RETURNING id, email, role, created_at`,
        [normalizedEmail, password_hash, role, request.user.org_id]
      );

      return reply.status(201).send(rows[0]);
    }
  );
}
