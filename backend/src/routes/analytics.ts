import { FastifyInstance } from 'fastify';
import { db } from '../db/client';

export async function analyticsRoutes(app: FastifyInstance) {
  app.addHook('onRequest', app.authenticate);

  // GET /api/analytics — dashboard aggregates from the videos table
  app.get('/', async (_req, reply) => {
    const [summary, byStatus, byDepartment, uploadsByDay] = await Promise.all([
      db.query<{
        total: string;
        ready: string;
        transcoding: string;
        pending: string;
        storage_bytes: string;
        dept_count: string;
      }>(`
        SELECT
          COUNT(*)                                               AS total,
          COUNT(*) FILTER (WHERE status = 'ready')              AS ready,
          COUNT(*) FILTER (WHERE status = 'transcoding')        AS transcoding,
          COUNT(*) FILTER (WHERE status = 'pending')            AS pending,
          COALESCE(SUM(file_size_bytes), 0)                     AS storage_bytes,
          COUNT(DISTINCT department)                             AS dept_count
        FROM videos
      `),

      db.query<{ status: string; count: string }>(`
        SELECT status, COUNT(*) AS count
        FROM videos
        GROUP BY status
        ORDER BY count DESC
      `),

      db.query<{ department: string; count: string; storage_bytes: string }>(`
        SELECT
          department,
          COUNT(*)                          AS count,
          COALESCE(SUM(file_size_bytes), 0) AS storage_bytes
        FROM videos
        GROUP BY department
        ORDER BY count DESC
      `),

      db.query<{ date: string; count: string }>(`
        SELECT
          TO_CHAR(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS date,
          COUNT(*) AS count
        FROM videos
        WHERE created_at >= NOW() - INTERVAL '30 days'
        GROUP BY date
        ORDER BY date
      `),
    ]);

    const s = summary.rows[0];

    return reply.send({
      summary: {
        totalVideos:    Number(s.total),
        readyCount:     Number(s.ready),
        transcodingCount: Number(s.transcoding),
        pendingCount:   Number(s.pending),
        storageBytes:   Number(s.storage_bytes),
        departmentCount: Number(s.dept_count),
      },
      byStatus: byStatus.rows.map((r) => ({
        status: r.status,
        count:  Number(r.count),
      })),
      byDepartment: byDepartment.rows.map((r) => ({
        department:   r.department,
        count:        Number(r.count),
        storageBytes: Number(r.storage_bytes),
      })),
      uploadsByDay: uploadsByDay.rows.map((r) => ({
        date:  r.date,
        count: Number(r.count),
      })),
    });
  });
}
