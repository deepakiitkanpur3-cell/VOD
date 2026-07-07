import { Pool } from 'pg';
import { db } from '../../db/client';
import { writeAuditLog } from '../../lib/audit';
import { enterTenantOrg } from '../../lib/tenant-context';

// Real-DB integration suite — no mocks, unlike every other test in this repo.
// Requires:
//   1. migrations/000007_add_audit_log.sql applied (npm run migrate:up)
//   2. backend/.env's DB_USER/DB_PASSWORD pointed at vod_app_role (per
//      .env.example) — `db` (imported from src/db/client.ts, the exact pool
//      the running app uses) must resolve to that role, not vodadmin, or the
//      grant-restriction assertions below are meaningless. beforeAll fails
//      loudly with an actionable message if that isn't the case.
// DATABASE_URL stays on vodadmin (same split node-pg-migrate itself uses) —
// used here to set up/tear down fixtures and to assert the owner-side
// trigger behavior independently of the grant-based restriction.
const adminPool = new Pool({ connectionString: process.env.DATABASE_URL });

let orgId: string;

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
    `INSERT INTO organizations (name) VALUES ('audit-log-realdb-test-org') RETURNING id`
  );
  orgId = orgRows[0].id;
});

afterAll(async () => {
  // audit_log rows created below are permanent by design (append-only) — no
  // FK from audit_log to organizations, so this delete succeeds regardless,
  // which is itself the durability property migrations/000007 exists for.
  await adminPool.query('DELETE FROM organizations WHERE id = $1', [orgId]);
  await adminPool.end();
  await db.end();
});

describe('audit_log — vod_app_role grants (the role the app actually runs as)', () => {
  it('writeAuditLog() succeeds, and the row is stamped from the session GUC', async () => {
    await writeAuditLog({
      orgId,
      actorId: null,
      action: 'test.integration_insert',
      resourceType: 'video',
      resourceId: null,
      metadata: { note: 'from vod_app_role' },
    });

    const { rows } = await adminPool.query(
      `SELECT org_id, actor_id, metadata FROM audit_log
       WHERE action = 'test.integration_insert' AND org_id = $1`,
      [orgId]
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].org_id).toBe(orgId);
    expect(rows[0].actor_id).toBeNull();
    expect(rows[0].metadata).toEqual({ note: 'from vod_app_role' });
  });

  it('cannot spoof org_id/actor_id via plain INSERT column values — the trigger overrides them from the GUC', async () => {
    const fakeId = '11111111-1111-1111-1111-111111111111';
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('audit.org_id', $1, true)`, [orgId]);
      await client.query(`SELECT set_config('audit.actor_id', $1, true)`, ['']);
      await client.query(
        `INSERT INTO audit_log (org_id, actor_id, action, resource_type)
         VALUES ($1, $2, 'test.spoof_attempt', 'video')`,
        [fakeId, fakeId]
      );
      await client.query('COMMIT');
    } finally {
      client.release();
    }

    const { rows } = await adminPool.query(
      `SELECT org_id, actor_id FROM audit_log WHERE action = 'test.spoof_attempt' AND org_id = $1`,
      [orgId]
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].org_id).toBe(orgId);
    expect(rows[0].actor_id).toBeNull();
  });

  it('cannot UPDATE audit_log (no grant)', async () => {
    await expect(
      db.query(`UPDATE audit_log SET action = 'tampered' WHERE org_id = $1`, [orgId])
    ).rejects.toThrow(/permission denied/i);
  });

  it('cannot DELETE from audit_log (no grant)', async () => {
    await expect(
      db.query(`DELETE FROM audit_log WHERE org_id = $1`, [orgId])
    ).rejects.toThrow(/permission denied/i);
  });

  it('retains full CRUD on the pre-existing tenant tables (role split did not break normal app behavior)', async () => {
    // migrations/000010 put RLS on videos — as of that migration, vod_app_role
    // needs the app.org_id GUC set (via tenant-context.ts) to see/write any
    // row here at all, fail-closed by default.
    enterTenantOrg(orgId);
    const { rows } = await db.query(
      `INSERT INTO videos (title, org_id) VALUES ($1, $2) RETURNING id`,
      ['audit-log-realdb-test-video', orgId]
    );
    const videoId = rows[0].id;
    await db.query(`UPDATE videos SET title = 'renamed' WHERE id = $1`, [videoId]);
    await db.query(`DELETE FROM videos WHERE id = $1`, [videoId]);
  });
});

describe('audit_log — append-only trigger (holds even for vodadmin, the table owner)', () => {
  it('vodadmin still cannot UPDATE audit_log', async () => {
    await expect(
      adminPool.query(`UPDATE audit_log SET action = 'tampered' WHERE org_id = $1`, [orgId])
    ).rejects.toThrow(/append-only/i);
  });

  it('vodadmin still cannot DELETE from audit_log', async () => {
    await expect(
      adminPool.query(`DELETE FROM audit_log WHERE org_id = $1`, [orgId])
    ).rejects.toThrow(/append-only/i);
  });
});
