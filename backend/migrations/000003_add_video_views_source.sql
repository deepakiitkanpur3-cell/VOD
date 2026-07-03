-- Up Migration

-- Distinguish seeded demo data (migration 002) from real playback pings so
-- analytics aggregates can be filtered/audited by provenance.
ALTER TABLE video_views
  ADD COLUMN source VARCHAR(10) NOT NULL DEFAULT 'seed' CHECK (source IN ('live', 'seed'));

-- Rows that existed before this migration are the seeded demo data (or
-- ad-hoc manual test rows) — 'seed' is the correct backfill value.
-- New rows (real player pings) default to 'live' from here on.
ALTER TABLE video_views ALTER COLUMN source SET DEFAULT 'live';

-- Down Migration

ALTER TABLE video_views DROP COLUMN IF EXISTS source;
