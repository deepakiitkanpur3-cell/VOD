import { db } from '../db/client';

export interface AuditEvent {
  orgId:        string;
  actorId?:     string | null;
  action:       string;
  resourceType: string;
  resourceId?:  string | null;
  metadata?:    Record<string, unknown>;
  ip?:          string | null;
  userAgent?:   string | null;
}

// audit_log's org_id/actor_id columns are stamped by a BEFORE INSERT trigger
// from transaction-local GUCs (see migrations/000007_add_audit_log.sql), not
// trusted from the INSERT's own column values. set_config(..., true) is
// transaction-scoped (like SET LOCAL), so it and the INSERT it backs MUST run
// on the same physical connection — db.query() from the pool can hand out a
// different connection per call, which would silently decouple the two. A
// single checked-out client, BEGIN...COMMIT, is required here.
export async function writeAuditLog(event: AuditEvent): Promise<void> {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('audit.org_id', $1, true)`, [event.orgId]);
    await client.query(`SELECT set_config('audit.actor_id', $1, true)`, [event.actorId ?? '']);
    await client.query(
      `INSERT INTO audit_log (action, resource_type, resource_id, metadata, ip, user_agent)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        event.action,
        event.resourceType,
        event.resourceId ?? null,
        JSON.stringify(event.metadata ?? {}),
        event.ip ?? null,
        event.userAgent ?? null,
      ]
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
