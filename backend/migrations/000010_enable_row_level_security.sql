-- Up Migration

-- Row-Level Security as a backstop against a missing/wrong `WHERE org_id = $1`
-- in application code (per CLAUDE.md: "RLS is the backstop, not the only
-- check"). vodadmin (table owner, used only by migrations/admin tooling) is
-- exempt from RLS by default — that's intentional, not a gap: FORCE ROW LEVEL
-- SECURITY is deliberately NOT set, so admin tooling keeps full visibility.
-- vod_app_role (the running app, see 000007) is a non-owner grantee, so these
-- policies fully apply to it.
--
-- Every policy is keyed off the `app.org_id` session GUC, which
-- backend/src/db/client.ts sets (via set_config, session-scoped) on whichever
-- physical connection is servicing the current request, using the org_id the
-- app already trusts from the caller's JWT — see backend/src/lib/tenant-context.ts.
-- If the GUC is unset (NULL), NULLIF(...)::uuid is NULL and org_id = NULL is
-- never true, so the default is fail-closed: no context, no rows.
--
-- A handful of pre-existing routes deliberately read across org boundaries on
-- purpose — login by email (org isn't known until after the row is found),
-- registration/invite email-uniqueness checks (email is a global identity,
-- not per-org), and a few "look up the row's *real* org so we can log a
-- cross-org access attempt before returning 404" checks (videos.ts DELETE,
-- upload.ts). Those call sites explicitly set app.rls_bypass = 'cross_tenant_lookup'
-- around just that one query (backend/src/lib/tenant-context.ts's
-- withCrossTenantLookup) rather than silently failing open — grep
-- 'withCrossTenantLookup' / 'rls_bypass' to see every call site that can see
-- across orgs and why.

ALTER TABLE videos ENABLE ROW LEVEL SECURITY;

CREATE POLICY videos_tenant_isolation ON videos
  USING (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    OR current_setting('app.rls_bypass', true) = 'cross_tenant_lookup'
  )
  WITH CHECK (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    OR current_setting('app.rls_bypass', true) = 'cross_tenant_lookup'
  );

ALTER TABLE users ENABLE ROW LEVEL SECURITY;

CREATE POLICY users_tenant_isolation ON users
  USING (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    OR current_setting('app.rls_bypass', true) = 'cross_tenant_lookup'
  )
  WITH CHECK (
    org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    OR current_setting('app.rls_bypass', true) = 'cross_tenant_lookup'
  );

-- video_views has no org_id column of its own — scoped transitively through
-- its video_id's owning video. Same GUC, same fail-closed default; the
-- bypass isn't needed here (no route reads/writes video_views across orgs).
ALTER TABLE video_views ENABLE ROW LEVEL SECURITY;

CREATE POLICY video_views_tenant_isolation ON video_views
  USING (
    video_id IN (
      SELECT id FROM videos
      WHERE org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    )
  )
  WITH CHECK (
    video_id IN (
      SELECT id FROM videos
      WHERE org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    )
  );

-- Down Migration

DROP POLICY IF EXISTS video_views_tenant_isolation ON video_views;
ALTER TABLE video_views DISABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS users_tenant_isolation ON users;
ALTER TABLE users DISABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS videos_tenant_isolation ON videos;
ALTER TABLE videos DISABLE ROW LEVEL SECURITY;
