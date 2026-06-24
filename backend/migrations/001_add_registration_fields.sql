-- Migration: add organization registration fields to users table
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS username VARCHAR(100),
  ADD COLUMN IF NOT EXISTS org_name VARCHAR(200),
  ADD COLUMN IF NOT EXISTS phone    VARCHAR(20),
  ADD COLUMN IF NOT EXISTS logo_url TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS users_username_uniq
  ON users (username)
  WHERE username IS NOT NULL;
