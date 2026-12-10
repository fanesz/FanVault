-- FanVault v3: track when each file was last opened/viewed

ALTER TABLE files ADD COLUMN last_seen_at INTEGER;

CREATE INDEX IF NOT EXISTS idx_files_last_seen ON files(last_seen_at);
