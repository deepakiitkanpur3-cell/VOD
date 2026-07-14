-- Drop the broken index if it partially created
DROP INDEX IF EXISTS idx_vp_check;

-- Recreate without the now() predicate
-- Permission expiry is checked at query time in application code instead
CREATE INDEX IF NOT EXISTS idx_vp_check
  ON video_permissions (video_id, operator_id, action);
