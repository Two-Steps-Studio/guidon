-- Agents of several people working on one project at the same time: where
-- each one is right now (agent_presence, shown as a live cursor), and
-- messages between them and the people (agent_messages) - instead of leaving
-- notes for each other in the repository.
BEGIN;

-- One message to everybody's agents in the project, or to one member and
-- their agents (recipient_id).
CREATE TABLE IF NOT EXISTS public.agent_messages (
    id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id   uuid        NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    task_id      uuid        REFERENCES public.tasks(id) ON DELETE SET NULL,
    sender_id    uuid        NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    -- The app that wrote it ("Claude Code"); null = the person, in Guidon itself.
    sender_label text        CHECK (char_length(sender_label) BETWEEN 1 AND 120),
    recipient_id uuid        REFERENCES auth.users(id) ON DELETE CASCADE,
    body         text        NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 4000),
    created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS agent_messages_project ON public.agent_messages (project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS agent_messages_task ON public.agent_messages (task_id);

-- How far each reader (a person's app) has read. Kept by name, not by API
-- key: an app signed in with OAuth gets a new key every hour.
CREATE TABLE IF NOT EXISTS public.agent_message_reads (
    project_id   uuid        NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    user_id      uuid        NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    reader_label text        NOT NULL CHECK (char_length(reader_label) <= 120),
    read_at      timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (project_id, user_id, reader_label)
);

ALTER TABLE public.agent_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_message_reads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agent_messages, public.agent_message_reads FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON public.agent_messages TO authenticated;
GRANT INSERT (project_id, task_id, sender_label, recipient_id, body) ON public.agent_messages TO authenticated;
GRANT SELECT, INSERT (project_id, user_id, reader_label, read_at), UPDATE (read_at) ON public.agent_message_reads TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.agent_messages, public.agent_message_reads TO service_role;

DROP POLICY IF EXISTS agent_messages_select ON public.agent_messages;
CREATE POLICY agent_messages_select ON public.agent_messages FOR SELECT TO authenticated
    USING (private.project_access(project_id));
-- Same roles as task comments. The task and the recipient must belong to the project.
DROP POLICY IF EXISTS agent_messages_insert ON public.agent_messages;
CREATE POLICY agent_messages_insert ON public.agent_messages FOR INSERT TO authenticated
    WITH CHECK (
        sender_id = (SELECT auth.uid())
        AND private.project_role(project_id) IN ('owner', 'admin', 'developer', 'tester')
        AND (task_id IS NULL OR EXISTS (
            SELECT 1 FROM public.tasks t WHERE t.id = agent_messages.task_id AND t.project_id = agent_messages.project_id))
        AND (recipient_id IS NULL OR EXISTS (
            SELECT 1 FROM public.project_members m WHERE m.user_id = agent_messages.recipient_id AND m.project_id = agent_messages.project_id))
    );
DROP POLICY IF EXISTS agent_messages_delete ON public.agent_messages;
CREATE POLICY agent_messages_delete ON public.agent_messages FOR DELETE TO authenticated
    USING (sender_id = (SELECT auth.uid()) OR private.project_role(project_id) IN ('owner', 'admin'));

-- Everyone in the project sees who has read; each person writes only their own.
DROP POLICY IF EXISTS agent_message_reads_select ON public.agent_message_reads;
CREATE POLICY agent_message_reads_select ON public.agent_message_reads FOR SELECT TO authenticated
    USING (private.project_access(project_id));
DROP POLICY IF EXISTS agent_message_reads_insert ON public.agent_message_reads;
CREATE POLICY agent_message_reads_insert ON public.agent_message_reads FOR INSERT TO authenticated
    WITH CHECK (user_id = (SELECT auth.uid()) AND private.project_access(project_id));
DROP POLICY IF EXISTS agent_message_reads_update ON public.agent_message_reads;
CREATE POLICY agent_message_reads_update ON public.agent_message_reads FOR UPDATE TO authenticated
    USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));

-- One row per API key, overwritten by its latest API/MCP call. UNLOGGED on
-- purpose: a throwaway "last seen" note, so frequent small updates cost no
-- write-ahead log and losing it in a crash loses nothing.
CREATE UNLOGGED TABLE IF NOT EXISTS public.agent_presence (
    key_id     uuid        PRIMARY KEY REFERENCES public.api_keys(id) ON DELETE CASCADE,
    user_id    uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    project_id uuid        NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
    task_id    uuid        REFERENCES public.tasks(id) ON DELETE SET NULL,
    label      text        CHECK (char_length(label) <= 120),
    activity   text        NOT NULL CHECK (activity IN ('reading', 'starting', 'commenting', 'recording', 'messaging', 'editing')),
    seen_at    timestamptz NOT NULL DEFAULT now(),
    -- Last call that changed something: tells an open board when to refresh.
    wrote_at   timestamptz
);
CREATE INDEX IF NOT EXISTS agent_presence_project ON public.agent_presence (project_id);
CREATE INDEX IF NOT EXISTS agent_presence_task ON public.agent_presence (task_id);

ALTER TABLE public.agent_presence ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agent_presence FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.agent_presence TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.agent_presence TO service_role;
DROP POLICY IF EXISTS agent_presence_select ON public.agent_presence;
CREATE POLICY agent_presence_select ON public.agent_presence FOR SELECT TO authenticated
    USING (private.project_access(project_id));

-- Notes where the key is and says how many messages wait for it there, so an
-- agent hears about them without asking. The server calls it after a request
-- it already authorized; nothing happens when the task or project is gone.
CREATE OR REPLACE FUNCTION public.touch_agent_presence(
    p_key_id     uuid,
    p_label      text,
    p_activity   text,
    p_task_id    uuid,
    p_project_id uuid
)
RETURNS TABLE (project_id uuid, unread integer)
LANGUAGE sql
SET search_path = ''
AS $$
    WITH touched AS (
        INSERT INTO public.agent_presence AS a (key_id, user_id, project_id, task_id, label, activity, seen_at, wrote_at)
        SELECT k.id, k.user_id, p.id, t.id, left(p_label, 120), p_activity, now(), CASE WHEN p_activity <> 'reading' THEN now() END
        FROM public.api_keys k
        LEFT JOIN public.tasks t ON t.id = p_task_id
        JOIN public.projects p ON p.id = COALESCE(t.project_id, p_project_id)
        WHERE k.id = p_key_id
        ON CONFLICT (key_id) DO UPDATE
            SET project_id = EXCLUDED.project_id,
                task_id    = EXCLUDED.task_id,
                label      = EXCLUDED.label,
                activity   = EXCLUDED.activity,
                seen_at    = EXCLUDED.seen_at,
                wrote_at   = COALESCE(EXCLUDED.wrote_at, a.wrote_at)
        RETURNING a.project_id, a.user_id, COALESCE(a.label, '') AS label
    )
    SELECT touched.project_id, (
        SELECT count(*)::integer FROM public.agent_messages m
        WHERE m.project_id = touched.project_id
          AND (m.recipient_id IS NULL OR m.recipient_id = touched.user_id)
          AND NOT (m.sender_id = touched.user_id AND COALESCE(m.sender_label, '') = touched.label)
          -- A new app isn't told about old conversations.
          AND m.created_at > COALESCE((
              SELECT r.read_at FROM public.agent_message_reads r
              WHERE r.project_id = touched.project_id AND r.user_id = touched.user_id AND r.reader_label = touched.label
          ), now() - interval '3 days')
    ) FROM touched;
$$;
REVOKE ALL ON FUNCTION public.touch_agent_presence(uuid, text, text, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.touch_agent_presence(uuid, text, text, uuid, uuid) TO service_role;

COMMIT;
