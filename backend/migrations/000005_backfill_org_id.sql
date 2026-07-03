-- Up Migration

-- One organization per distinct non-blank trimmed org_name. Confirmed against
-- real data (2026-07-03): 'IIT Kanpur', 'MIT', 'KIT', 'Test Org',
-- 'IIT Kanpur VOD' are all distinct strings with no case/whitespace
-- collisions, and vod.admin1/vod.admin2 correctly share 'IIT Kanpur VOD'.
INSERT INTO organizations (name)
SELECT DISTINCT TRIM(org_name)
FROM users
WHERE org_name IS NOT NULL AND TRIM(org_name) <> ''
  AND TRIM(org_name) NOT IN (SELECT name FROM organizations);

-- Fallback organization for legacy rows with no org_name (pre-dates the
-- registration-fields migration — e.g. the original seed admin).
INSERT INTO organizations (name)
SELECT 'Unassigned (Legacy)'
WHERE EXISTS (
  SELECT 1 FROM users WHERE org_name IS NULL OR TRIM(org_name) = ''
)
AND NOT EXISTS (
  SELECT 1 FROM organizations WHERE name = 'Unassigned (Legacy)'
);

-- Attach each user to its matching org (idempotent: only touches unset rows).
UPDATE users u
SET org_id = o.id
FROM organizations o
WHERE u.org_id IS NULL
  AND o.name = TRIM(u.org_name);

UPDATE users u
SET org_id = o.id
FROM organizations o
WHERE u.org_id IS NULL
  AND (u.org_name IS NULL OR TRIM(u.org_name) = '')
  AND o.name = 'Unassigned (Legacy)';

-- Attach each video to its uploader's org.
UPDATE videos v
SET org_id = u.org_id
FROM users u
WHERE v.org_id IS NULL
  AND v.uploaded_by = u.id;

-- Fall back to the legacy org for videos whose uploader was deleted
-- (uploaded_by IS NULL) or otherwise unresolvable, so this migration can
-- never leave an org_id NULL behind for 000006 to choke on.
UPDATE videos v
SET org_id = (SELECT id FROM organizations WHERE name = 'Unassigned (Legacy)')
WHERE v.org_id IS NULL;

-- Fail loudly rather than silently leaving nulls behind.
DO $$
DECLARE
  bad_users  INT;
  bad_videos INT;
BEGIN
  SELECT COUNT(*) INTO bad_users  FROM users  WHERE org_id IS NULL;
  SELECT COUNT(*) INTO bad_videos FROM videos WHERE org_id IS NULL;
  IF bad_users > 0 OR bad_videos > 0 THEN
    RAISE EXCEPTION 'org_id backfill incomplete: % users, % videos still NULL', bad_users, bad_videos;
  END IF;
END $$;

-- Down Migration

-- Not meaningfully reversible — this just clears the backfilled links so
-- 000004's down migration can drop the columns/table cleanly.
UPDATE videos SET org_id = NULL;
UPDATE users  SET org_id = NULL;
DELETE FROM organizations;
