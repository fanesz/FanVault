-- FanVault v2: atomic chunk tracking, root visibility, and 30-day trash soft-delete

ALTER TABLE files ADD COLUMN visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'public'));
ALTER TABLE files ADD COLUMN deleted_at INTEGER;
ALTER TABLE files ADD COLUMN deleted_by TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE files ADD COLUMN trashed_by_folder_id TEXT;

ALTER TABLE folders ADD COLUMN deleted_at INTEGER;
ALTER TABLE folders ADD COLUMN deleted_by TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE folders ADD COLUMN trashed_by_folder_id TEXT;

ALTER TABLE upload_sessions ADD COLUMN visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'public'));

CREATE TABLE IF NOT EXISTS upload_session_chunks (
    upload_id   TEXT NOT NULL REFERENCES upload_sessions(id) ON DELETE CASCADE,
    chunk_index INTEGER NOT NULL,
    PRIMARY KEY (upload_id, chunk_index)
);

CREATE INDEX IF NOT EXISTS idx_files_root_visibility ON files(folder_id, visibility, deleted_at);
CREATE INDEX IF NOT EXISTS idx_files_deleted ON files(deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_folders_deleted ON folders(deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_files_trashed_folder ON files(trashed_by_folder_id) WHERE trashed_by_folder_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_folders_trashed_folder ON folders(trashed_by_folder_id) WHERE trashed_by_folder_id IS NOT NULL;
