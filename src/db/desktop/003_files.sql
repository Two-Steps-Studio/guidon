-- Guidon Desktop only (see 001_sync.sql): which kept files' bytes are on this
-- computer (desktop.ts fetchFiles). A file row whose path isn't here is
-- fetched from the cloud; a path the cloud has no file for is recorded too,
-- so it isn't asked for again.
CREATE TABLE IF NOT EXISTS guidon_desktop.fetched_files (
  storage_path text PRIMARY KEY,
  fetched_at   timestamptz NOT NULL DEFAULT now(),
  missing      boolean NOT NULL DEFAULT false
);
