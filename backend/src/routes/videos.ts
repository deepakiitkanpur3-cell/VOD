import { FastifyInstance } from 'fastify';
import { db } from '../db/client';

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

      const { rows } = await db.query(
        `INSERT INTO videos (title, course, department, description, language, uploaded_by)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [title, course.toUpperCase(), department, description, language, request.user.sub]
      );

      return reply.status(201).send(rows[0]);
    }
  );

  // DELETE /api/videos/:id
  app.delete<{ Params: { id: string } }>('/:id', async (request, reply) => {
    const { rowCount } = await db.query(
      'DELETE FROM videos WHERE id = $1',
      [request.params.id]
    );
    if (!rowCount) return reply.status(404).send({ error: 'Video not found' });
    return reply.status(204).send();
  });
}
