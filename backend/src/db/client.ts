import { Pool, QueryResult, QueryResultRow } from 'pg';
import { config } from '../config';
import { tenantContext } from '../lib/tenant-context';

const pool = new Pool(config.db);

// Required: an idle client losing its connection (DB restart, network blip,
// a proxy/LB idle-timeout, a statement_timeout kill) emits 'error' on the
// pool itself, outside any request's try/catch. An EventEmitter 'error' with
// no listener throws and takes down the whole process — this just logs it so
// a transient DB blip degrades that one connection instead of the server.
pool.on('error', (err) => {
  console.error({ err }, 'idle pg client error');
});

// Every query that runs with a tenant-context store (set by an onRequest hook
// via enterTenantOrg, or narrowly overridden by withCrossTenantLookup) gets
// its own checked-out client so the `app.org_id` / `app.rls_bypass` GUCs it
// sets are guaranteed to apply to the query that follows on the very same
// physical connection — see migrations/000010_enable_row_level_security.sql
// and lib/tenant-context.ts. The GUCs are reset before the client goes back
// to the pool so a later caller with no context of its own (or a different
// org) never inherits a stale value from a previous request.
//
// No context at all → the fast path straight to pool.query(). This is the
// pre-auth path (login/register before org is known) and any query against
// tables RLS doesn't cover (organizations, audit_log, redis-backed state).
async function query<T extends QueryResultRow = any>(
  text: string,
  params?: unknown[]
): Promise<QueryResult<T>> {
  const store = tenantContext.getStore();
  if (!store) {
    return pool.query<T>(text, params);
  }

  const client = await pool.connect();
  try {
    if ('orgId' in store) {
      await client.query(`SELECT set_config('app.org_id', $1, false)`, [store.orgId]);
    } else {
      await client.query(`SELECT set_config('app.rls_bypass', $1, false)`, [store.bypass]);
    }
    return await client.query<T>(text, params);
  } finally {
    // The reset has to be able to fail without stranding the client. If this
    // connection is already broken (DB restart, statement_timeout kill, LB idle
    // reap) the reset query throws, and an unguarded `await` here would skip
    // release() entirely and leak the client out of the pool for good — a few
    // blips and pool.connect() blocks forever with nothing logged.
    let resetErr: Error | undefined;
    try {
      await client.query(`SELECT set_config('app.org_id', '', false), set_config('app.rls_bypass', '', false)`);
    } catch (err) {
      resetErr = err as Error;
      console.error({ err: resetErr }, 'failed to reset tenant GUCs; discarding pg client');
    }
    // Releasing *with* an error tells pg to destroy the connection instead of
    // returning it to the pool, so a client whose GUCs we couldn't clear can
    // never hand a stale app.org_id to the next tenant that checks it out.
    client.release(resetErr);
  }
}

export const db = {
  query,
  connect: () => pool.connect(),
  end: () => pool.end(),
};
