-- Guidon Desktop only (see 001_sync.sql): local edits to kept cloud projects,
-- waiting to be sent to the cloud (src/lib/desktop-sync/push-core.ts).

-- One entry per changed row, however many times it changed: `base` is the row
-- as the cloud last had it (null for a row made here), so the cloud can tell
-- which fields this computer changed and which someone else changed meanwhile.
CREATE TABLE IF NOT EXISTS guidon_desktop.outbox (
  table_name text NOT NULL,
  row_id     uuid NOT NULL,
  project_id uuid NOT NULL,
  op         text NOT NULL CHECK (op IN ('insert', 'update', 'delete')),
  base       jsonb,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (table_name, row_id)
);

-- What the cloud refused or decided differently, for the person to look at
-- on /desktop/cloud. `local` is this computer's version of the row.
CREATE TABLE IF NOT EXISTS guidon_desktop.sync_issues (
  id         bigserial PRIMARY KEY,
  project_id uuid NOT NULL,
  table_name text NOT NULL,
  row_id     uuid NOT NULL,
  kind       text NOT NULL CHECK (kind IN ('rejected', 'conflict', 'deleted')),
  message    text NOT NULL,
  local      jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Records a local edit. Pulled rows never get here: the pull writes with
-- session_replication_role = replica, which skips this trigger. Runs as its
-- owner because the app writes as `authenticated`, which can't see this schema.
CREATE OR REPLACE FUNCTION guidon_desktop.capture_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  r jsonb := CASE WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
  pid uuid;
  existing text;
BEGIN
  IF r ? 'project_id' THEN
    pid := (r->>'project_id')::uuid;
  ELSIF r ? 'task_id' THEN
    -- Gone with its task (cascade): the cloud's delete of the task takes it too.
    SELECT project_id INTO pid FROM public.tasks WHERE id = (r->>'task_id')::uuid;
  ELSE
    -- A whiteboard note; likewise gone with its board.
    SELECT project_id INTO pid FROM public.whiteboards WHERE id = (r->>'board_id')::uuid;
  END IF;
  IF pid IS NULL OR NOT EXISTS (SELECT 1 FROM guidon_desktop.synced_projects WHERE project_id = pid) THEN
    RETURN NULL;
  END IF;

  SELECT op INTO existing FROM guidon_desktop.outbox
   WHERE table_name = TG_TABLE_NAME AND row_id = (r->>'id')::uuid FOR UPDATE;
  IF existing IS NULL THEN
    INSERT INTO guidon_desktop.outbox (table_name, row_id, project_id, op, base)
    VALUES (TG_TABLE_NAME, (r->>'id')::uuid, pid, lower(TG_OP), CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END);
  ELSIF TG_OP = 'DELETE' AND existing = 'insert' THEN
    -- Made and removed here: the cloud never needs to hear of it.
    DELETE FROM guidon_desktop.outbox WHERE table_name = TG_TABLE_NAME AND row_id = (r->>'id')::uuid;
  ELSE
    -- An insert stays an insert and keeps no base; an update keeps its first base.
    UPDATE guidon_desktop.outbox
       SET op = CASE WHEN TG_OP = 'DELETE' THEN 'delete' ELSE op END, changed_at = clock_timestamp()
     WHERE table_name = TG_TABLE_NAME AND row_id = (r->>'id')::uuid;
  END IF;
  RETURN NULL;
END $$;

-- The tables push-core.ts's PUSH_TABLES sends.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'tasks', 'task_comments', 'task_attempts', 'technologies', 'context_sources', 'context_decisions',
    'project_memory', 'roadmap_phases', 'whiteboards', 'whiteboard_elements', 'whiteboard_edges',
    'task_attachments', 'project_files', 'project_references', 'context_relations'
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS guidon_desktop_capture ON public.%I', t);
    EXECUTE format(
      'CREATE TRIGGER guidon_desktop_capture AFTER INSERT OR UPDATE OR DELETE ON public.%I
         FOR EACH ROW EXECUTE FUNCTION guidon_desktop.capture_change()', t);
  END LOOP;
END $$;
