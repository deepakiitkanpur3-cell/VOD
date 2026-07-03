-- Up Migration

CREATE TABLE organizations (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name       TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Nullable for now — backfilled in 000005, enforced NOT NULL in 000006.
ALTER TABLE users  ADD COLUMN org_id UUID REFERENCES organizations(id);
ALTER TABLE videos ADD COLUMN org_id UUID REFERENCES organizations(id);

-- Down Migration

ALTER TABLE videos DROP COLUMN IF EXISTS org_id;
ALTER TABLE users  DROP COLUMN IF EXISTS org_id;
DROP TABLE IF EXISTS organizations;
