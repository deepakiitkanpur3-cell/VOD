-- Up Migration

-- PG16 has no native uuidv7() (that lands in PG18) and no pg_uuidv7 extension is
-- installed. Build one from pgcrypto's gen_random_bytes() instead: 48-bit
-- millisecond timestamp + 80 bits of randomness, with the version/variant
-- nibbles twiddled per the UUIDv7 layout. Time-ordered IDs keep audit_log
-- inserts (and its created_at-adjacent index) append-friendly at the btree
-- level instead of scattering writes like gen_random_uuid() would.
CREATE OR REPLACE FUNCTION uuid_generate_v7() RETURNS UUID AS $$
DECLARE
  unix_ts_ms BYTEA;
  rand_bytes BYTEA;
  result     BYTEA;
BEGIN
  unix_ts_ms := substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3 FOR 6);
  rand_bytes := gen_random_bytes(10);
  result := unix_ts_ms || rand_bytes;

  -- Version nibble (byte 6, high 4 bits) -> 0111 (7)
  result := set_byte(result, 6, (get_byte(result, 6) & 15) | 112);
  -- Variant bits (byte 8, high 2 bits) -> 10
  result := set_byte(result, 8, (get_byte(result, 8) & 63) | 128);

  RETURN encode(result, 'hex')::uuid;
END;
$$ LANGUAGE plpgsql VOLATILE;

-- Accountability-grade security log: upload, delete, org-membership changes,
-- and failed cross-org access attempts. No FK to users/videos/organizations
-- on purpose — this table must outlive the rows it describes (that's exactly
-- the "who uploaded what" durability gap PRODUCTION_READINESS_REVIEW_2026-07-06.md
-- flagged against videos.uploaded_by ON DELETE SET NULL). Composite PK because
-- Postgres requires the partition key in every unique constraint on a
-- partitioned table — not partitioning yet, just keeping the shape ready.
CREATE TABLE IF NOT EXISTS audit_log (
  id            UUID        NOT NULL DEFAULT uuid_generate_v7(),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  org_id        UUID        NOT NULL,
  actor_id      UUID,
  action        VARCHAR(50) NOT NULL,
  resource_type VARCHAR(30) NOT NULL,
  resource_id   UUID,
  metadata      JSONB       NOT NULL DEFAULT '{}'::jsonb,
  ip            VARCHAR(45),
  user_agent    TEXT,
  PRIMARY KEY (id, created_at)
);

CREATE INDEX IF NOT EXISTS audit_log_org_id_created_at_idx ON audit_log (org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS audit_log_actor_id_idx           ON audit_log (actor_id);
CREATE INDEX IF NOT EXISTS audit_log_action_idx             ON audit_log (action);

-- org_id/actor_id are stamped by this trigger from transaction-local session
-- GUCs, not trusted from whatever the INSERT statement passed in — so even a
-- SQL-injected INSERT into this table can't claim a false actor/org unless it
-- can also set the session GUC first. writeAuditLog() (backend/src/lib/audit.ts)
-- sets these with set_config(..., true) on the same client/transaction as the
-- INSERT before calling this.
CREATE OR REPLACE FUNCTION audit_log_stamp_context() RETURNS TRIGGER AS $$
BEGIN
  NEW.org_id   := NULLIF(current_setting('audit.org_id', true), '')::uuid;
  NEW.actor_id := NULLIF(current_setting('audit.actor_id', true), '')::uuid;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_log_stamp_context_trigger
  BEFORE INSERT ON audit_log
  FOR EACH ROW
  EXECUTE FUNCTION audit_log_stamp_context();

-- Append-only, enforced at the trigger level so it holds even for vodadmin
-- (the table owner, which bypasses GRANT/REVOKE and RLS alike). Only dropping
-- the trigger itself — an explicit, logged DDL action — can lift this.
CREATE OR REPLACE FUNCTION audit_log_block_mutation() RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only: % is not permitted', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_log_block_update_trigger
  BEFORE UPDATE ON audit_log
  FOR EACH ROW
  EXECUTE FUNCTION audit_log_block_mutation();

CREATE TRIGGER audit_log_block_delete_trigger
  BEFORE DELETE ON audit_log
  FOR EACH ROW
  EXECUTE FUNCTION audit_log_block_mutation();

-- Non-owner role for the running app. vodadmin (table owner) keeps full
-- privileges on everything and is used only for migrations (DATABASE_URL) and
-- admin tooling — the app itself connects as vod_app_role from here on so a
-- compromised app process can never UPDATE/DELETE audit_log, only INSERT/SELECT.
--
-- vodadmin doesn't have CREATEROLE, so this migration cannot create the role
-- itself — it must already exist before this migration runs. Bootstrap once,
-- as a Postgres superuser, outside the migration:
--   CREATE ROLE vod_app_role LOGIN PASSWORD '<a real password, not committed anywhere>';
GRANT USAGE ON SCHEMA public TO vod_app_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON users, videos, video_views, organizations TO vod_app_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO vod_app_role;
GRANT SELECT, INSERT ON audit_log TO vod_app_role;

-- Down Migration

REVOKE ALL PRIVILEGES ON audit_log FROM vod_app_role;
REVOKE ALL PRIVILEGES ON users, videos, video_views, organizations FROM vod_app_role;
REVOKE USAGE ON SCHEMA public FROM vod_app_role;
-- Role itself is left in place (this migration didn't create it) — drop it
-- manually as a superuser if it's no longer needed.

DROP TRIGGER IF EXISTS audit_log_block_delete_trigger ON audit_log;
DROP TRIGGER IF EXISTS audit_log_block_update_trigger ON audit_log;
DROP TRIGGER IF EXISTS audit_log_stamp_context_trigger ON audit_log;
DROP FUNCTION IF EXISTS audit_log_block_mutation();
DROP FUNCTION IF EXISTS audit_log_stamp_context();
DROP TABLE IF EXISTS audit_log;
DROP FUNCTION IF EXISTS uuid_generate_v7();
