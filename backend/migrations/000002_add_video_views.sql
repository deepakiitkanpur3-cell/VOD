-- Up Migration

-- Create video_views table for watch-time analytics
CREATE TABLE IF NOT EXISTS video_views (
  id                 BIGSERIAL PRIMARY KEY,
  video_id           UUID        NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  watch_duration_sec INTEGER     NOT NULL DEFAULT 0,
  viewed_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS video_views_video_id_idx  ON video_views(video_id);
CREATE INDEX IF NOT EXISTS video_views_viewed_at_idx ON video_views(viewed_at);

-- Seed demo view data for the last 7 days
DO $$
DECLARE
  vid   RECORD;
  d     INT;
  i     INT;
  views INT;
  dur   INT;
BEGIN
  FOR vid IN SELECT id FROM videos LOOP
    FOR d IN 0..6 LOOP
      -- each video gets between 8 and 60 views per day, varied by video+day
      views := 8 + ((hashtext(vid.id::text || d::text) & 127) % 53);
      FOR i IN 1..views LOOP
        dur := 180 + ((hashtext(vid.id::text || d::text || i::text) & 255) % 3421);
        INSERT INTO video_views (video_id, watch_duration_sec, viewed_at)
        VALUES (
          vid.id,
          dur,
          NOW()
            - (d || ' days')::INTERVAL
            - (((hashtext(vid.id::text || i::text) & 65535) % 86400) || ' seconds')::INTERVAL
        );
      END LOOP;
    END LOOP;
  END LOOP;
END $$;

-- Down Migration

DROP TABLE IF EXISTS video_views;
