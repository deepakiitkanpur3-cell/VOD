-- Up Migration

-- course/department/language are no longer collected or displayed anywhere
-- in the product (upload form, analytics breakdowns, video badges). Dropped
-- rather than left nullable-but-unused — existing videos permanently lose
-- these values (title/description/file_path/etc. are untouched).
ALTER TABLE videos
  DROP COLUMN IF EXISTS course,
  DROP COLUMN IF EXISTS department,
  DROP COLUMN IF EXISTS language;

-- Down Migration

-- Original NOT NULL data is gone for good — re-added nullable, not restored.
ALTER TABLE videos
  ADD COLUMN IF NOT EXISTS course      VARCHAR(20),
  ADD COLUMN IF NOT EXISTS department  VARCHAR(100),
  ADD COLUMN IF NOT EXISTS language    VARCHAR(30) DEFAULT 'English';
