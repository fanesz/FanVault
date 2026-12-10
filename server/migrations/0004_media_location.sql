-- FanVault v5: EXIF/video GPS location, metadata backfill version, and client file modification timestamps

ALTER TABLE files ADD COLUMN gps_lat REAL;
ALTER TABLE files ADD COLUMN gps_lon REAL;
ALTER TABLE files ADD COLUMN meta_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE upload_sessions ADD COLUMN client_modified_at INTEGER;
