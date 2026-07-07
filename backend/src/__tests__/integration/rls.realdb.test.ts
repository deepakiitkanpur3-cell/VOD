import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import { db } from '../../db/client';
import { tenantContext, withCrossTenantLookup } from '../../lib/tenant-context';
import { buildApp } from '../../app';
import { redis } from '../../lib/redis';

// Real-DB integration suite for migrations/000010_enable_row_level_security.sql
// — no mocks, unlike every other test in this repo (see
// audit-log.realdb.test.ts's header comment for the same requirements this
// suite has: migrations applied, backend/.env's DB_USER/DB_PASSWORD pointed
// at vod_app_role so `db` here resolves to the same role the running app
// uses, not vodadmin — vodadmin bypasses RLS as the table owner, which would
// make every assertion below meaningless).
const adminPool = new Pool({ connectionString: process.env.DATABASE_URL });

const RUN_ID = randomUUID().slice(0, 8);
let orgA: string;
let orgB: string;
let videoA: string;
let videoB: string;
let userA: string;
let userB: string;

beforeAll(async () => {
  const { rows } = await db.query('SELECT current_user');
  if (rows[0].current_user !== 'vod_app_role') {
    throw new Error(
      `Expected the app pool (src/db/client.ts) to connect as vod_app_role, got ` +
      `"${rows[0].current_user}". Update backend/.env's DB_USER/DB_PASSWORD to ` +
      `vod_app_role (see .env.example) before running this suite.`
    );
  }

  const { rows: orgRows } = await adminPool.query(
    `INSERT INTO organizations (name) VALUES ($1), ($2) RETURNING id, name`,
    [`rls-realdb-org-a-${RUN_ID}`, `rls-realdb-org-b-${RUN_ID}`]
  );
  orgA = orgRows.find((r) => r.name === `rls-realdb-org-a-${RUN_ID}`).id;
  orgB = orgRows.find((r) => r.name === `rls-realdb-org-b-${RUN_ID}`).id;

  const { rows: videoRows } = await adminPool.query(
    `INSERT INTO videos (title, org_id) VALUES ($1, $2), ($3, $4) RETURNING id, org_id`,
    ['rls-realdb-video-a', orgA, 'rls-realdb-video-b', orgB]
  );
  videoA = videoRows.find((r) => r.org_id === orgA).id;
  videoB = videoRows.find((r) => r.org_id === orgB).id;

  const { rows: userRows } = await adminPool.query(
    `INSERT INTO users (email, username, password_hash, role, org_id) VALUES
       ($1, $2, 'x', 'admin', $3), ($4, $5, 'x', 'admin', $6)
     RETURNING id, org_id`,
    [
      `rls-a-${RUN_ID}@test.local`, `rls-a-${RUN_ID}`, orgA,
      `rls-b-${RUN_ID}@test.local`, `rls-b-${RUN_ID}`, orgB,
    ]
  );
  userA = userRows.find((r) => r.org_id === orgA).id;
  userB = userRows.find((r) => r.org_id === orgB).id;
});

afterAll(async () => {
  await adminPool.query('DELETE FROM users WHERE org_id IN ($1, $2)', [orgA, orgB]);
  await adminPool.query('DELETE FROM videos WHERE org_id IN ($1, $2)', [orgA, orgB]);
  await adminPool.query('DELETE FROM organizations WHERE id IN ($1, $2)', [orgA, orgB]);
  await adminPool.end();
  await db.end();
});

describe('videos — RLS isolation (migrations/000010)', () => {
  it('no tenant context set → fail closed, zero visibility even for a real row', async () => {
    const { rows } = await db.query('SELECT id FROM videos WHERE id = $1', [videoA]);
    expect(rows).toHaveLength(0);
  });

  it("org A's context sees its own video but not org B's", async () => {
    await tenantContext.run({ orgId: orgA }, async () => {
      const own = await db.query('SELECT id FROM videos WHERE id = $1', [videoA]);
      expect(own.rows).toHaveLength(1);
      const other = await db.query('SELECT id FROM videos WHERE id = $1', [videoB]);
      expect(other.rows).toHaveLength(0);
    });
  });

  it("org B's context sees its own video but not org A's", async () => {
    await tenantContext.run({ orgId: orgB }, async () => {
      const own = await db.query('SELECT id FROM videos WHERE id = $1', [videoB]);
      expect(own.rows).toHaveLength(1);
      const other = await db.query('SELECT id FROM videos WHERE id = $1', [videoA]);
      expect(other.rows).toHaveLength(0);
    });
  });

  it('an unqualified SELECT * FROM videos never returns another org\'s row', async () => {
    await tenantContext.run({ orgId: orgA }, async () => {
      const { rows } = await db.query('SELECT id FROM videos');
      expect(rows.map((r) => r.id)).not.toContain(videoB);
    });
  });

  it('cannot INSERT a row claiming another org\'s id — WITH CHECK denies it', async () => {
    await tenantContext.run({ orgId: orgA }, async () => {
      await expect(
        db.query('INSERT INTO videos (title, org_id) VALUES ($1, $2)', ['spoofed', orgB])
      ).rejects.toThrow(/row-level security/i);
    });
  });

  it("an UPDATE scoped to org A's context silently matches zero rows for org B's video", async () => {
    await tenantContext.run({ orgId: orgA }, async () => {
      const result = await db.query('UPDATE videos SET title = $1 WHERE id = $2', ['tampered', videoB]);
      expect(result.rowCount).toBe(0);
    });
    const { rows } = await adminPool.query('SELECT title FROM videos WHERE id = $1', [videoB]);
    expect(rows[0].title).toBe('rls-realdb-video-b');
  });

  it("a DELETE scoped to org A's context silently matches zero rows for org B's video", async () => {
    await tenantContext.run({ orgId: orgA }, async () => {
      const result = await db.query('DELETE FROM videos WHERE id = $1', [videoB]);
      expect(result.rowCount).toBe(0);
    });
    const { rows } = await adminPool.query('SELECT id FROM videos WHERE id = $1', [videoB]);
    expect(rows).toHaveLength(1);
  });
});

describe('users — RLS isolation (migrations/000010)', () => {
  it("org A's context cannot see org B's user row", async () => {
    await tenantContext.run({ orgId: orgA }, async () => {
      const { rows } = await db.query('SELECT id FROM users WHERE id = $1', [userB]);
      expect(rows).toHaveLength(0);
    });
  });

  it("org B's context cannot see org A's user row", async () => {
    await tenantContext.run({ orgId: orgB }, async () => {
      const { rows } = await db.query('SELECT id FROM users WHERE id = $1', [userA]);
      expect(rows).toHaveLength(0);
    });
  });

  it('withCrossTenantLookup can still find a user by email regardless of org — the login escape hatch', async () => {
    const { rows } = await withCrossTenantLookup(() =>
      db.query('SELECT id, org_id FROM users WHERE email = $1', [`rls-b-${RUN_ID}@test.local`])
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].org_id).toBe(orgB);
  });
});

describe('video_views — RLS isolation via the videos join (migrations/000010)', () => {
  let viewId: string;

  beforeAll(async () => {
    const { rows } = await adminPool.query(
      `INSERT INTO video_views (video_id, watch_duration_sec, source) VALUES ($1, 30, 'live') RETURNING id`,
      [videoB]
    );
    viewId = rows[0].id;
  });

  it("org A's context cannot see a view row belonging to org B's video", async () => {
    await tenantContext.run({ orgId: orgA }, async () => {
      const { rows } = await db.query('SELECT id FROM video_views WHERE video_id = $1', [videoB]);
      expect(rows).toHaveLength(0);
    });
  });

  it("org B's context can see its own video's view row", async () => {
    await tenantContext.run({ orgId: orgB }, async () => {
      const { rows } = await db.query('SELECT id FROM video_views WHERE id = $1', [viewId]);
      expect(rows).toHaveLength(1);
    });
  });
});

describe('end-to-end over the real HTTP API: org isolation holds through the actual app', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let tokenA: string;
  let tokenB: string;
  let e2eOrgAName: string;
  let e2eOrgBName: string;
  let e2eVideoBId: string;

  beforeAll(async () => {
    app = await buildApp({ logger: false });
    e2eOrgAName = `rls-e2e-org-a-${RUN_ID}`;
    e2eOrgBName = `rls-e2e-org-b-${RUN_ID}`;

    const regA = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        org_name: e2eOrgAName,
        username: `rls-e2e-a-${RUN_ID}`,
        email: `rls-e2e-a-${RUN_ID}@test.local`,
        password: 'Password123!',
        phone: '9999999999',
      },
    });
    expect(regA.statusCode).toBe(201);
    tokenA = regA.cookies.find((c) => c.name === 'vod_token')!.value;

    const regB = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        org_name: e2eOrgBName,
        username: `rls-e2e-b-${RUN_ID}`,
        email: `rls-e2e-b-${RUN_ID}@test.local`,
        password: 'Password123!',
        phone: '9999999999',
      },
    });
    expect(regB.statusCode).toBe(201);
    tokenB = regB.cookies.find((c) => c.name === 'vod_token')!.value;

    const createB = await app.inject({
      method: 'POST',
      url: '/api/videos',
      headers: { authorization: `Bearer ${tokenB}` },
      payload: { title: 'org b e2e video' },
    });
    expect(createB.statusCode).toBe(201);
    e2eVideoBId = createB.json().id;
  });

  afterAll(async () => {
    await adminPool.query(
      `DELETE FROM videos WHERE org_id IN (SELECT id FROM organizations WHERE name IN ($1, $2))`,
      [e2eOrgAName, e2eOrgBName]
    );
    await adminPool.query(
      `DELETE FROM users WHERE org_id IN (SELECT id FROM organizations WHERE name IN ($1, $2))`,
      [e2eOrgAName, e2eOrgBName]
    );
    await adminPool.query('DELETE FROM organizations WHERE name IN ($1, $2)', [e2eOrgAName, e2eOrgBName]);
    await app.close();
    // buildApp() pulls in the real (unmocked) ioredis singleton from
    // lib/redis.ts — it isn't a Fastify plugin, so app.close() doesn't quit
    // it. Every other test in this repo mocks '../lib/redis'; this e2e block
    // is the first to open a real connection, so it's the one that has to
    // close it — otherwise Jest hangs after the run waiting on that handle.
    redis.disconnect();
  });

  it("org A cannot fetch org B's video by ID over the real API", async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/videos/${e2eVideoBId}`,
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(res.statusCode).toBe(404);
  });

  it("org A's video list never contains org B's video", async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/videos',
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().map((v: { id: string }) => v.id)).not.toContain(e2eVideoBId);
  });

  it("org B can fetch its own video over the real API", async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/videos/${e2eVideoBId}`,
      headers: { authorization: `Bearer ${tokenB}` },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().id).toBe(e2eVideoBId);
  });
});
