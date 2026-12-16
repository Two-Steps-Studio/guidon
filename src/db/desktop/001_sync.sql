-- Guidon Desktop's local database only (desktop/local-server/launch.mjs runs
-- every file here after the migrations, each time it starts, so each must be
-- safe to run again). Never applied to a cloud or self-hosted server: this is
-- the desktop's own bookkeeping for its offline copy of cloud projects
-- (docs/desktop-offline.md, src/lib/desktop-sync). Read and written by the
-- local server's own connection, never through RLS or the API.
CREATE SCHEMA IF NOT EXISTS guidon_desktop;
REVOKE ALL ON SCHEMA guidon_desktop FROM PUBLIC;

-- The cloud account this computer is linked to: one at most.
CREATE TABLE IF NOT EXISTS guidon_desktop.cloud_account (
  one         boolean PRIMARY KEY DEFAULT true CHECK (one),
  server_url  text NOT NULL,
  user_id     uuid NOT NULL,
  api_key     text NOT NULL,
  email       text,
  name        text,
  linked_at   timestamptz NOT NULL DEFAULT now(),
  -- Set when the server refused the key: sign in again.
  needs_login boolean NOT NULL DEFAULT false
);

-- Cloud projects kept on this computer, and how far each was pulled.
CREATE TABLE IF NOT EXISTS guidon_desktop.synced_projects (
  project_id   uuid PRIMARY KEY,
  -- The cloud's `now` of the last pull: the next one asks for changes since.
  last_now     timestamptz,
  -- The last full copy; one is taken again every day.
  last_full    timestamptz,
  last_attempt timestamptz,
  last_error   text
);

-- The tables the last full copy had (sync-tables.ts SYNC_TABLE_NAMES): when a
-- newer Guidon Desktop syncs more, its next pull is a full copy again.
ALTER TABLE guidon_desktop.synced_projects ADD COLUMN IF NOT EXISTS full_tables text;
