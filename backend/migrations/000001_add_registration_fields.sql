-- Up Migration

-- Migration: add organization registration fields to users table
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS username VARCHAR(100),
  ADD COLUMN IF NOT EXISTS org_name VARCHAR(200),
  ADD COLUMN IF NOT EXISTS phone    VARCHAR(20),
  ADD COLUMN IF NOT EXISTS logo_url TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS users_username_uniq
  ON users (username)
  WHERE username IS NOT NULL;

-- Down Migration

DROP INDEX IF EXISTS users_username_uniq;
ALTER TABLE users
  DROP COLUMN IF EXISTS username,
  DROP COLUMN IF EXISTS org_name,
  DROP COLUMN IF EXISTS phone,
  DROP COLUMN IF EXISTS logo_url;
