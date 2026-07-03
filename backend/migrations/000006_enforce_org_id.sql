-- Up Migration

ALTER TABLE users  ALTER COLUMN org_id SET NOT NULL;
ALTER TABLE videos ALTER COLUMN org_id SET NOT NULL;

-- Every list/read query on these tables now filters by org_id.
CREATE INDEX IF NOT EXISTS users_org_id_idx  ON users(org_id);
CREATE INDEX IF NOT EXISTS videos_org_id_idx ON videos(org_id);

-- Down Migration

DROP INDEX IF EXISTS videos_org_id_idx;
DROP INDEX IF EXISTS users_org_id_idx;
ALTER TABLE videos ALTER COLUMN org_id DROP NOT NULL;
ALTER TABLE users  ALTER COLUMN org_id DROP NOT NULL;
