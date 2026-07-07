import { FastifyInstance } from 'fastify';
import bcrypt from 'bcryptjs';
import { db } from '../db/client';
import { writeAuditLog } from '../lib/audit';
import { enterTenantOrg, withCrossTenantLookup } from '../lib/tenant-context';

export async function userRoutes(app: FastifyInstance) {
  app.addHook('onRequest', app.authenticate);
  // RLS backstop (migrations/000010): scope every query below to the
  // caller's own org via the app.org_id GUC.
  app.addHook('onRequest', async (request) => {
    enterTenantOrg(request.user.org_id);
  });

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

      // Email is a global identity, not per-org — this check must see across
      // every org's users, so it deliberately crosses the tenant boundary
      // (see tenant-context.ts's withCrossTenantLookup).
      const { rows: existing } = await withCrossTenantLookup(() => db.query(
        'SELECT id FROM users WHERE email = $1',
        [normalizedEmail]
      ));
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

      // Best-effort: an audit write failure shouldn't block account creation
      // the caller is authorized to perform — logged with context instead.
      writeAuditLog({
        orgId:        request.user.org_id,
        actorId:      request.user.sub,
        action:       'org_member.add',
        resourceType: 'user',
        resourceId:   rows[0].id,
        metadata:     { email: normalizedEmail, role },
        ip:           request.ip,
        userAgent:    request.headers['user-agent'],
      }).catch((err) => request.log.error({ err }, 'audit log write failed (org_member.add)'));

      return reply.status(201).send(rows[0]);
    }
  );
}
