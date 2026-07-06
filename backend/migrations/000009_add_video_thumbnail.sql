-- Up Migration

ALTER TABLE videos ADD COLUMN IF NOT EXISTS thumbnail_path TEXT;

-- Down Migration

ALTER TABLE videos DROP COLUMN IF EXISTS thumbnail_path;
