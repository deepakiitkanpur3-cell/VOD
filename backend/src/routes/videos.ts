import { FastifyInstance } from 'fastify';
import { db } from '../db/client';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_HTML = '^[^<>{}\\[\\]]*$';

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

  // GET /api/videos/:id/status — narrow read for frontend polling
  app.get<{ Params: { id: string } }>('/:id/status', async (request, reply) => {
    if (!UUID_RE.test(request.params.id)) {
      return reply.status(400).send({ error: 'Invalid video ID' });
    }
    const { rows } = await db.query(
      'SELECT id, status, updated_at AS "updatedAt" FROM videos WHERE id = $1',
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
          additionalProperties: false,
          properties: {
            title:       { type: 'string', minLength: 1, maxLength: 200,  pattern: NO_HTML },
            course:      { type: 'string', minLength: 1, maxLength: 20,   pattern: NO_HTML },
            department:  { type: 'string', minLength: 1, maxLength: 100,  pattern: NO_HTML },
            description: { type: 'string',               maxLength: 2000, pattern: NO_HTML },
            language:    { type: 'string', minLength: 1, maxLength: 30,   pattern: NO_HTML },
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
        [
          title.trim(),
          course.trim().toUpperCase(),
          department.trim(),
          description.trim(),
          language.trim(),
          request.user.sub,
        ]
      );

      return reply.status(201).send(rows[0]);
    }
  );

  // PATCH /api/videos/:id — update metadata; status field is internal-only
  app.patch<{
    Params: { id: string };
    Body: {
      title?: string;
      course?: string;
      department?: string;
      description?: string;
      language?: string;
    };
  }>(
    '/:id',
    {
      schema: {
        body: {
          type: 'object',
          minProperties: 1,
          additionalProperties: false,
          properties: {
            title:       { type: 'string', minLength: 1, maxLength: 200,  pattern: NO_HTML },
            course:      { type: 'string', minLength: 1, maxLength: 20,   pattern: NO_HTML },
            department:  { type: 'string', minLength: 1, maxLength: 100,  pattern: NO_HTML },
            description: { type: 'string',               maxLength: 2000, pattern: NO_HTML },
            language:    { type: 'string', minLength: 1, maxLength: 30,   pattern: NO_HTML },
          },
        },
      },
    },
    async (request, reply) => {
      if (!UUID_RE.test(request.params.id)) {
        return reply.status(400).send({ error: 'Invalid video ID' });
      }

      const { rows: existing } = await db.query(
        'SELECT uploaded_by FROM videos WHERE id = $1',
        [request.params.id]
      );
      if (existing.length === 0) return reply.status(404).send({ error: 'Video not found' });
      if (existing[0].uploaded_by !== request.user.sub) {
        return reply.status(403).send({ error: 'Forbidden' });
      }

      const body = request.body;
      const fields: string[] = [];
      const values: unknown[] = [];
      let idx = 1;

      if (body.title !== undefined)       { fields.push(`title = $${idx++}`);       values.push(body.title.trim()); }
      if (body.course !== undefined)      { fields.push(`course = $${idx++}`);      values.push(body.course.trim().toUpperCase()); }
      if (body.department !== undefined)  { fields.push(`department = $${idx++}`);  values.push(body.department.trim()); }
      if (body.description !== undefined) { fields.push(`description = $${idx++}`); values.push(body.description.trim()); }
      if (body.language !== undefined)    { fields.push(`language = $${idx++}`);    values.push(body.language.trim()); }

      fields.push('updated_at = NOW()');
      values.push(request.params.id);

      const { rows } = await db.query(
        `UPDATE videos SET ${fields.join(', ')} WHERE id = $${idx} RETURNING *`,
        values
      );

      return reply.send(rows[0]);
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
