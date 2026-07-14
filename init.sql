-- ■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■
-- VoD PLATFORM — MONOLITHIC DATABASE
-- Single database: vod
-- All 8 tables in one schema
-- Version 1.0 · June 2026
-- ■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ■■ users ■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■
CREATE TABLE IF NOT EXISTS users (
  id            UUID         NOT NULL DEFAULT gen_random_uuid(),
  email         VARCHAR(255) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  full_name     VARCHAR(255) NOT NULL,
  status        VARCHAR(20)  NOT NULL DEFAULT 'active'
                CHECK (status IN ('active', 'suspended', 'deleted')),
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ  NOT NULL DEFAULT now(),
  CONSTRAINT users_pkey         PRIMARY KEY (id),
  CONSTRAINT users_email_unique UNIQUE (email)
);

-- ■■ roles ■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■
CREATE TABLE IF NOT EXISTS roles (
  id          UUID         NOT NULL DEFAULT gen_random_uuid(),
  name        VARCHAR(100) NOT NULL,
  description TEXT,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
  CONSTRAINT roles_pkey        PRIMARY KEY (id),
  CONSTRAINT roles_name_unique UNIQUE (name)
);

-- ■■ user_roles ■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■
CREATE TABLE IF NOT EXISTS user_roles (
  user_id     UUID        NOT NULL,
  role_id     UUID        NOT NULL,
  assigned_by UUID,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT user_roles_pkey    PRIMARY KEY (user_id, role_id),
  CONSTRAINT ur_user_fk        FOREIGN KEY (user_id)
    REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT ur_role_fk        FOREIGN KEY (role_id)
    REFERENCES roles(id) ON DELETE CASCADE,
  CONSTRAINT ur_assigned_by_fk FOREIGN KEY (assigned_by)
    REFERENCES users(id) ON DELETE SET NULL
);

-- ■■ refresh_tokens ■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■
CREATE TABLE IF NOT EXISTS refresh_tokens (
  id         UUID         NOT NULL DEFAULT gen_random_uuid(),
  user_id    UUID         NOT NULL,
  family_id  UUID         NOT NULL,
  token_hash VARCHAR(255) NOT NULL,
  revoked    BOOLEAN      NOT NULL DEFAULT FALSE,
  expires_at TIMESTAMPTZ  NOT NULL,
  ip_address VARCHAR(45),
  created_at TIMESTAMPTZ  NOT NULL DEFAULT now(),
  CONSTRAINT rt_pkey        PRIMARY KEY (id),
  CONSTRAINT rt_hash_unique UNIQUE (token_hash),
  CONSTRAINT rt_user_fk     FOREIGN KEY (user_id)
    REFERENCES users(id) ON DELETE CASCADE
);

-- ■■ videos ■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■
CREATE TABLE IF NOT EXISTS videos (
  id               UUID         NOT NULL DEFAULT gen_random_uuid(),
  owner_id         UUID         NOT NULL,
  updated_by       UUID,
  title            VARCHAR(255) NOT NULL,
  description      TEXT,
  status           VARCHAR(20)  NOT NULL DEFAULT 'draft'
                   CHECK (status IN ('draft', 'published', 'archived')),
  visibility       VARCHAR(20)  NOT NULL DEFAULT 'private'
                   CHECK (visibility IN ('public', 'private', 'unlisted')),
  storage_key      VARCHAR(500),
  thumbnail_key    VARCHAR(500),
  duration_seconds INTEGER      CHECK (duration_seconds > 0),
  watermark_config JSONB,
  has_subtitles    BOOLEAN      NOT NULL DEFAULT FALSE,
  like_count       INTEGER      NOT NULL DEFAULT 0 CHECK (like_count >= 0),
  dislike_count    INTEGER      NOT NULL DEFAULT 0 CHECK (dislike_count >= 0),
  metadata         JSONB        NOT NULL DEFAULT '{}',
  published_at     TIMESTAMPTZ,
  archived_at      TIMESTAMPTZ,
  created_at       TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ  NOT NULL DEFAULT now(),
  CONSTRAINT videos_pkey        PRIMARY KEY (id),
  CONSTRAINT vid_owner_fk       FOREIGN KEY (owner_id)
    REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT vid_updated_by_fk  FOREIGN KEY (updated_by)
    REFERENCES users(id) ON DELETE SET NULL
);

-- ■■ video_subtitles ■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■
CREATE TABLE IF NOT EXISTS video_subtitles (
  id             UUID         NOT NULL DEFAULT gen_random_uuid(),
  video_id       UUID         NOT NULL,
  language_code  VARCHAR(10)  NOT NULL,
  language_label VARCHAR(100) NOT NULL,
  storage_key    VARCHAR(500) NOT NULL,
  format         VARCHAR(10)  NOT NULL DEFAULT 'vtt'
                 CHECK (format IN ('vtt', 'srt')),
  is_default     BOOLEAN      NOT NULL DEFAULT FALSE,
  created_at     TIMESTAMPTZ  NOT NULL DEFAULT now(),
  CONSTRAINT vs_pkey        PRIMARY KEY (id),
  CONSTRAINT vs_video_fk    FOREIGN KEY (video_id)
    REFERENCES videos(id) ON DELETE CASCADE,
  CONSTRAINT vs_lang_unique UNIQUE (video_id, language_code)
);

-- ■■ video_permissions ■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■
CREATE TABLE IF NOT EXISTS video_permissions (
  id          UUID        NOT NULL DEFAULT gen_random_uuid(),
  video_id    UUID        NOT NULL,
  operator_id UUID        NOT NULL,
  granted_by  UUID,
  action      VARCHAR(30) NOT NULL
              CHECK (action IN ('view', 'edit', 'delete', 'manage_permissions')),
  expires_at  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT vp_pkey     PRIMARY KEY (id),
  CONSTRAINT vp_video_fk FOREIGN KEY (video_id)
    REFERENCES videos(id) ON DELETE CASCADE,
  CONSTRAINT vp_op_fk    FOREIGN KEY (operator_id)
    REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT vp_grantor_fk FOREIGN KEY (granted_by)
    REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT vp_unique   UNIQUE (video_id, operator_id, action)
);

-- ■■ video_tags ■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■
CREATE TABLE IF NOT EXISTS video_tags (
  id         UUID         NOT NULL DEFAULT gen_random_uuid(),
  video_id   UUID         NOT NULL,
  tag        VARCHAR(100) NOT NULL,
  created_at TIMESTAMPTZ  NOT NULL DEFAULT now(),
  CONSTRAINT vt_pkey     PRIMARY KEY (id),
  CONSTRAINT vt_video_fk FOREIGN KEY (video_id)
    REFERENCES videos(id) ON DELETE CASCADE,
  CONSTRAINT vt_unique   UNIQUE (video_id, tag)
);

-- ■■ indexes ■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■
CREATE INDEX IF NOT EXISTS idx_users_status
  ON users (status);

CREATE INDEX IF NOT EXISTS idx_user_roles_user_id
  ON user_roles (user_id);

CREATE INDEX IF NOT EXISTS idx_user_roles_role_id
  ON user_roles (role_id);

CREATE INDEX IF NOT EXISTS idx_rt_user_id
  ON refresh_tokens (user_id);

CREATE INDEX IF NOT EXISTS idx_rt_family_id
  ON refresh_tokens (family_id);

CREATE INDEX IF NOT EXISTS idx_rt_active
  ON refresh_tokens (token_hash, expires_at)
  WHERE revoked = FALSE;

CREATE INDEX IF NOT EXISTS idx_videos_owner_id
  ON videos (owner_id);

CREATE INDEX IF NOT EXISTS idx_videos_status
  ON videos (status);

CREATE INDEX IF NOT EXISTS idx_videos_owner_status
  ON videos (owner_id, status);

CREATE INDEX IF NOT EXISTS idx_videos_status_visibility
  ON videos (status, visibility);

CREATE INDEX IF NOT EXISTS idx_vs_video_id
  ON video_subtitles (video_id);

CREATE INDEX IF NOT EXISTS idx_vp_operator_id
  ON video_permissions (operator_id);

CREATE INDEX IF NOT EXISTS idx_vp_video_id
  ON video_permissions (video_id);

CREATE INDEX IF NOT EXISTS idx_vp_check
  ON video_permissions (video_id, operator_id, action)
  WHERE (expires_at IS NULL OR expires_at > now());

CREATE INDEX IF NOT EXISTS idx_vt_tag
  ON video_tags (tag);

CREATE INDEX IF NOT EXISTS idx_vt_video_id
  ON video_tags (video_id);

-- ■■ trigger: auto-update updated_at ■■■■■■■■■■■■■■■■■■■■
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_users_updated_at
  BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_videos_updated_at
  BEFORE UPDATE ON videos
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ■■ seed: roles ■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■■
INSERT INTO roles (name, description) VALUES
  ('admin',    'Full platform access — can manage users, roles, and all videos'),
  ('operator', 'Uploads and manages own videos only')
ON CONFLICT (name) DO NOTHING;
