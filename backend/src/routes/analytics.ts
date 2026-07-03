import { FastifyInstance } from 'fastify';
import { db } from '../db/client';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function analyticsRoutes(app: FastifyInstance) {
  app.addHook('onRequest', app.authenticate);

  // GET /api/analytics — existing library aggregates
  app.get('/', async (request, reply) => {
    const orgId = request.user.org_id;
    const [summary, byStatus, byDepartment, uploadsByDay] = await Promise.all([
      db.query<{
        total: string; ready: string; transcoding: string;
        pending: string; storage_bytes: string; dept_count: string;
      }>(`
        SELECT
          COUNT(*)                                               AS total,
          COUNT(*) FILTER (WHERE status = 'ready')              AS ready,
          COUNT(*) FILTER (WHERE status = 'transcoding')        AS transcoding,
          COUNT(*) FILTER (WHERE status = 'pending')            AS pending,
          COALESCE(SUM(file_size_bytes), 0)                     AS storage_bytes,
          COUNT(DISTINCT department)                            AS dept_count
        FROM videos
        WHERE org_id = $1
      `, [orgId]),
      db.query<{ status: string; count: string }>(`
        SELECT status, COUNT(*) AS count FROM videos WHERE org_id = $1 GROUP BY status ORDER BY count DESC
      `, [orgId]),
      db.query<{ department: string; count: string; storage_bytes: string }>(`
        SELECT department, COUNT(*) AS count,
               COALESCE(SUM(file_size_bytes), 0) AS storage_bytes
        FROM videos WHERE org_id = $1 GROUP BY department ORDER BY count DESC
      `, [orgId]),
      db.query<{ date: string; count: string }>(`
        SELECT TO_CHAR(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS date,
               COUNT(*) AS count
        FROM videos WHERE org_id = $1 AND created_at >= NOW() - INTERVAL '30 days'
        GROUP BY date ORDER BY date
      `, [orgId]),
    ]);

    const s = summary.rows[0];
    return reply.send({
      summary: {
        totalVideos:      Number(s.total),
        readyCount:       Number(s.ready),
        transcodingCount: Number(s.transcoding),
        pendingCount:     Number(s.pending),
        storageBytes:     Number(s.storage_bytes),
        departmentCount:  Number(s.dept_count),
      },
      byStatus:     byStatus.rows.map((r) => ({ status: r.status, count: Number(r.count) })),
      byDepartment: byDepartment.rows.map((r) => ({
        department: r.department, count: Number(r.count), storageBytes: Number(r.storage_bytes),
      })),
      uploadsByDay: uploadsByDay.rows.map((r) => ({ date: r.date, count: Number(r.count) })),
    });
  });

  // GET /api/analytics/watch-time — weekly watch time + top 5 + most watched today
  // All queries filter to source = 'live' — real player pings only, never the seeded demo rows.
  app.get('/watch-time', async (request, reply) => {
    const orgId = request.user.org_id;
    const [weekly, topVideos, todayTop] = await Promise.all([
      // Last 7 days filled with 0s for missing days
      db.query<{ day: string; date: string; minutes: string; views: string }>(`
        WITH days AS (
          SELECT generate_series(
            DATE_TRUNC('day', NOW() - INTERVAL '6 days'),
            DATE_TRUNC('day', NOW()),
            INTERVAL '1 day'
          )::DATE AS date
        ),
        agg AS (
          SELECT DATE_TRUNC('day', vv.viewed_at)::DATE AS date,
                 FLOOR(SUM(vv.watch_duration_sec) / 60.0) AS minutes,
                 COUNT(*) AS views
          FROM video_views vv
          JOIN videos v ON v.id = vv.video_id
          WHERE vv.viewed_at >= NOW() - INTERVAL '7 days'
            AND vv.source = 'live'
            AND v.org_id = $1
          GROUP BY 1
        )
        SELECT TO_CHAR(d.date, 'Dy') AS day,
               d.date::TEXT,
               COALESCE(a.minutes, 0) AS minutes,
               COALESCE(a.views,   0) AS views
        FROM days d LEFT JOIN agg a ON a.date = d.date
        ORDER BY d.date
      `, [orgId]),

      // Top 5 by total watch minutes (last 7 days)
      db.query<{
        id: string; title: string; course: string; department: string;
        total_minutes: string; view_count: string;
      }>(`
        SELECT v.id, v.title, v.course, v.department,
               FLOOR(COALESCE(SUM(vv.watch_duration_sec), 0) / 60.0) AS total_minutes,
               COUNT(vv.id) AS view_count
        FROM videos v
        LEFT JOIN video_views vv ON vv.video_id = v.id
          AND vv.viewed_at >= NOW() - INTERVAL '7 days'
          AND vv.source = 'live'
        WHERE v.org_id = $1
        GROUP BY v.id, v.title, v.course, v.department
        ORDER BY total_minutes DESC
        LIMIT 5
      `, [orgId]),

      // Most watched today (by view count)
      db.query<{
        id: string; title: string; course: string; department: string;
        total_minutes: string; view_count: string;
      }>(`
        SELECT v.id, v.title, v.course, v.department,
               FLOOR(COALESCE(SUM(vv.watch_duration_sec), 0) / 60.0) AS total_minutes,
               COUNT(vv.id) AS view_count
        FROM videos v
        LEFT JOIN video_views vv ON vv.video_id = v.id
          AND vv.viewed_at >= DATE_TRUNC('day', NOW())
          AND vv.source = 'live'
        WHERE v.org_id = $1
        GROUP BY v.id, v.title, v.course, v.department
        ORDER BY view_count DESC
        LIMIT 1
      `, [orgId]),
    ]);

    return reply.send({
      weeklyWatchTime: weekly.rows.map((r) => ({
        day:     r.day,
        minutes: Number(r.minutes),
        views:   Number(r.views),
      })),
      topVideos: topVideos.rows.map((r) => ({
        id:           r.id,
        title:        r.title,
        course:       r.course,
        department:   r.department,
        totalMinutes: Number(r.total_minutes),
        viewCount:    Number(r.view_count),
      })),
      mostWatchedToday: todayTop.rows[0]
        ? {
            id:           todayTop.rows[0].id,
            title:        todayTop.rows[0].title,
            course:       todayTop.rows[0].course,
            department:   todayTop.rows[0].department,
            totalMinutes: Number(todayTop.rows[0].total_minutes),
            viewCount:    Number(todayTop.rows[0].view_count),
          }
        : null,
    });
  });

  // GET /api/analytics/watch-time/:videoId — per-video weekly breakdown + all-time total
  // source = 'live' throughout — this is the per-video stats page; it must never show seeded demo data.
  app.get<{ Params: { videoId: string } }>('/watch-time/:videoId', async (req, reply) => {
    const { videoId } = req.params;

    if (!UUID_RE.test(videoId)) {
      return reply.status(400).send({ error: 'Invalid video ID' });
    }

    // Org-scoped existence check before running the aggregates below — without
    // this, a foreign-org video ID would return a clean-but-empty analytics
    // shape instead of a 404, which itself leaks "this ID exists somewhere."
    const { rows: videoRows } = await db.query(
      'SELECT id FROM videos WHERE id = $1 AND org_id = $2',
      [videoId, req.user.org_id]
    );
    if (videoRows.length === 0) return reply.status(404).send({ error: 'Video not found' });

    const [weekly, total] = await Promise.all([
      db.query<{ day: string; minutes: string; views: string }>(`
        WITH days AS (
          SELECT generate_series(
            DATE_TRUNC('day', NOW() - INTERVAL '6 days'),
            DATE_TRUNC('day', NOW()),
            INTERVAL '1 day'
          )::DATE AS date
        ),
        agg AS (
          SELECT DATE_TRUNC('day', viewed_at)::DATE AS date,
                 FLOOR(SUM(watch_duration_sec) / 60.0) AS minutes,
                 COUNT(*) AS views
          FROM video_views
          WHERE video_id = $1
            AND viewed_at >= NOW() - INTERVAL '7 days'
            AND source = 'live'
          GROUP BY 1
        )
        SELECT TO_CHAR(d.date, 'Dy') AS day,
               COALESCE(a.minutes, 0) AS minutes,
               COALESCE(a.views,   0) AS views
        FROM days d LEFT JOIN agg a ON a.date = d.date
        ORDER BY d.date
      `, [videoId]),

      // All-time count, same filter — kept as a separate query since it's not bounded to 7 days
      db.query<{ count: string }>(`
        SELECT COUNT(*) AS count FROM video_views WHERE video_id = $1 AND source = 'live'
      `, [videoId]),
    ]);

    return reply.send({
      weeklyWatchTime: weekly.rows.map((r) => ({
        day:     r.day,
        minutes: Number(r.minutes),
        views:   Number(r.views),
      })),
      totalViews: Number(total.rows[0].count),
    });
  });
}
