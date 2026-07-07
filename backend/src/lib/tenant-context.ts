import { AsyncLocalStorage } from 'async_hooks';

type Store = { orgId: string } | { bypass: 'cross_tenant_lookup' };

// Carries the current request's org (or an explicit cross-tenant-lookup
// bypass) across the async chain so db/client.ts can stamp the right
// `app.org_id` / `app.rls_bypass` session GUC on whichever connection ends up
// servicing a given query — see migrations/000010_enable_row_level_security.sql.
export const tenantContext = new AsyncLocalStorage<Store>();

// Call from an onRequest hook once the caller's org is known (from the JWT).
// Uses enterWith (not run()) because Fastify hooks aren't nested callbacks —
// it attaches the store to the rest of this request's async chain, including
// the route handler that runs after this hook resolves.
export function enterTenantOrg(orgId: string): void {
  tenantContext.enterWith({ orgId });
}

// Narrow, explicit escape hatch for the handful of queries that must see rows
// outside the caller's own org by definition: login-by-email (org isn't known
// until the row is found), email/username uniqueness checks (email is a
// global identity, not per-org), and "look up a row's *real* org so we can
// log a cross-org access attempt" checks ahead of a 404. Only ever wraps one
// query at each call site — grep this function's name to see all of them.
// Nested under an outer enterTenantOrg() (e.g. inside an already
// org-scoped route), this reverts to that outer org once fn() resolves.
export function withCrossTenantLookup<T>(fn: () => Promise<T>): Promise<T> {
  return tenantContext.run({ bypass: 'cross_tenant_lookup' }, fn);
}
