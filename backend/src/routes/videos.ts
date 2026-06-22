import { FastifyInstance } from 'fastify';
import { db } from '../db/client';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function videoRoutes(app: FastifyInstance) {
  app.addHook('onRequest', app.authenticate);

  // GET /api/videos
  app.get('/', async (_req, reply) => {
    const { rows } = await db.query(
      'SELECT * FROM videos ORDER BY created_at DESC'
    );
    return reply.send(rows);
  });

  // GET /api/videos/:id
  app.get<{ Params: { id: string } }>('/:id', async (request, reply) => {
    if (!UUID_RE.test(request.params.id)) {
      return reply.status(400).send({ error: 'Invalid video ID' });
    }
    const { rows } = await db.query(
      'SELECT * FROM videos WHERE id = $1',
      [request.params.id]
    );
    if (rows.length === 0) return reply.status(404).send({ error: 'Video not found' });
    return reply.send(rows[0]);
  });

  // POST /api/videos — create metadata record, returns id for the upload step
  app.post<{
    Body: {
      title: string;
      course: string;
      department: string;
      description?: string;
      language?: string;
    };
  }>(
    '/',
    {
      schema: {
        body: {
          type: 'object',
          required: ['title', 'course', 'department'],
          properties: {
            title:       { type: 'string', maxLength: 200 },
            course:      { type: 'string', maxLength: 20 },
            department:  { type: 'string', maxLength: 100 },
            description: { type: 'string', maxLength: 2000 },
            language:    { type: 'string', maxLength: 30 },
          },
        },
      },
    },
    async (request, reply) => {
      const {
        title,
        course,
        department,
        description = '',
        language = 'English',
      } = request.body;

      // Strip HTML tags before storing (OWASP-05: stored XSS prevention)
      const sanitizedTitle = title.replace(/<[^>]*>/g, '').trim();

      const { rows } = await db.query(
        `INSERT INTO videos (title, course, department, description, language, uploaded_by)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [sanitizedTitle, course.toUpperCase(), department, description, language, request.user.sub]
      );

      return reply.status(201).send(rows[0]);
    }
  );

  // DELETE /api/videos/:id
  app.delete<{ Params: { id: string } }>('/:id', async (request, reply) => {
    if (!UUID_RE.test(request.params.id)) {
      return reply.status(400).send({ error: 'Invalid video ID' });
    }
    // Fetch before delete to enforce ownership (OWASP-08: IDOR prevention)
    const { rows } = await db.query(
      'SELECT uploaded_by FROM videos WHERE id = $1',
      [request.params.id]
    );
    if (rows.length === 0) return reply.status(404).send({ error: 'Video not found' });
    if (rows[0].uploaded_by !== request.user.sub) {
      return reply.status(403).send({ error: 'Forbidden' });
    }
    await db.query('DELETE FROM videos WHERE id = $1', [request.params.id]);
    return reply.status(204).send();
  });
}
