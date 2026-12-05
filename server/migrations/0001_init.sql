-- FanVault SQLite WAL Schema

CREATE TABLE IF NOT EXISTS users (
    id            TEXT PRIMARY KEY,
    username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name  TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role          TEXT NOT NULL CHECK (role IN ('admin', 'user')),
    is_active     INTEGER NOT NULL DEFAULT 1,
    created_at    INTEGER NOT NULL,
    updated_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS refresh_tokens (
    id            TEXT PRIMARY KEY,
    user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash    TEXT NOT NULL UNIQUE,
    device_label  TEXT,
    expires_at    INTEGER NOT NULL,
    created_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS folders (
    id            TEXT PRIMARY KEY,
    parent_id     TEXT REFERENCES folders(id) ON DELETE CASCADE,
    owner_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name          TEXT NOT NULL,
    access_mode   TEXT NOT NULL CHECK (access_mode IN ('inherit', 'private', 'public_read', 'public_write')),
    created_at    INTEGER NOT NULL,
    updated_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS folder_permissions (
    folder_id     TEXT NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
    user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    permission    TEXT NOT NULL CHECK (permission IN ('read', 'write')),
    created_at    INTEGER NOT NULL,
    PRIMARY KEY (folder_id, user_id)
);

CREATE TABLE IF NOT EXISTS files (
    id            TEXT PRIMARY KEY,
    folder_id     TEXT REFERENCES folders(id) ON DELETE CASCADE,
    owner_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name          TEXT NOT NULL,
    mime_type     TEXT NOT NULL,
    media_kind    TEXT NOT NULL CHECK (media_kind IN ('image', 'video', 'document', 'other')),
    size_bytes    INTEGER NOT NULL,
    sha256        TEXT NOT NULL,
    storage_rel   TEXT NOT NULL,
    thumb_status  TEXT NOT NULL DEFAULT 'pending' CHECK (thumb_status IN ('none', 'pending', 'ready', 'failed')),
    thumbhash     TEXT,
    width         INTEGER,
    height        INTEGER,
    duration_ms   INTEGER,
    taken_at      INTEGER,
    created_at    INTEGER NOT NULL,
    updated_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS upload_sessions (
    id              TEXT PRIMARY KEY,
    user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    folder_id       TEXT REFERENCES folders(id) ON DELETE CASCADE,
    filename        TEXT NOT NULL,
    mime_type       TEXT NOT NULL,
    total_size      INTEGER NOT NULL,
    chunk_size      INTEGER NOT NULL,
    total_chunks    INTEGER NOT NULL,
    uploaded_chunks TEXT NOT NULL DEFAULT '[]',
    temp_path       TEXT NOT NULL,
    expires_at      INTEGER NOT NULL,
    created_at      INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_folders_parent ON folders(parent_id, name);
CREATE INDEX IF NOT EXISTS idx_folders_owner ON folders(owner_id, parent_id);
CREATE INDEX IF NOT EXISTS idx_folders_access ON folders(access_mode);
CREATE INDEX IF NOT EXISTS idx_folder_perms_user ON folder_permissions(user_id, folder_id);
CREATE INDEX IF NOT EXISTS idx_files_folder_created ON files(folder_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_files_folder_taken ON files(folder_id, COALESCE(taken_at, created_at) DESC);
CREATE INDEX IF NOT EXISTS idx_files_folder_sha ON files(folder_id, sha256);
CREATE INDEX IF NOT EXISTS idx_files_thumb_pending ON files(thumb_status) WHERE thumb_status = 'pending';
