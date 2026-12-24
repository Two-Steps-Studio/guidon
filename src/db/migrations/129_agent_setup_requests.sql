-- Agents asking their own person to create or set up a project or an
-- organization. Unlike agent_approval_requests (102) there is no project to
-- belong to yet, so a request belongs to the person whose key asked: only
-- they see it and only they decide. Nothing exists until they approve; the
-- change then runs as them, with their own rights and plan limits.
BEGIN;

CREATE TABLE IF NOT EXISTS public.agent_setup_requests (
    id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         uuid        NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    -- Kept while the request lives, so a deleted project takes its waiting requests along.
    project_id      uuid        REFERENCES public.projects(id) ON DELETE CASCADE,
    organization_id uuid        REFERENCES public.organizations(id) ON DELETE CASCADE,
    action          text        NOT NULL CHECK (action IN ('create_organization', 'create_project', 'update_organization', 'update_project')),
    payload         jsonb       NOT NULL CHECK (jsonb_typeof(payload) = 'object' AND pg_column_size(payload) <= 16384),
    reason          text        CHECK (char_length(reason) <= 2000),
    app_name        text        CHECK (char_length(app_name) <= 120),
    status          text        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'failed')),
    -- What came out of it: the new ids, or why it failed. The agent reads this.
    result          jsonb,
    decided_at      timestamptz,
    created_at      timestamptz NOT NULL DEFAULT now(),
    expires_at      timestamptz NOT NULL DEFAULT now() + interval '7 days'
);
CREATE INDEX IF NOT EXISTS agent_setup_requests_user ON public.agent_setup_requests (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS agent_setup_requests_project ON public.agent_setup_requests (project_id);
CREATE INDEX IF NOT EXISTS agent_setup_requests_organization ON public.agent_setup_requests (organization_id);

ALTER TABLE public.agent_setup_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agent_setup_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.agent_setup_requests TO authenticated;
GRANT INSERT (project_id, organization_id, action, payload, reason, app_name) ON public.agent_setup_requests TO authenticated;
-- Never the payload: what was approved is exactly what was shown.
GRANT UPDATE (status, result, decided_at) ON public.agent_setup_requests TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.agent_setup_requests TO service_role;

DROP POLICY IF EXISTS agent_setup_requests_select ON public.agent_setup_requests;
CREATE POLICY agent_setup_requests_select ON public.agent_setup_requests FOR SELECT TO authenticated
    USING (user_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS agent_setup_requests_insert ON public.agent_setup_requests;
CREATE POLICY agent_setup_requests_insert ON public.agent_setup_requests FOR INSERT TO authenticated
    WITH CHECK (user_id = (SELECT auth.uid()));
-- A rejected, failed or finished request stays that way.
DROP POLICY IF EXISTS agent_setup_requests_update ON public.agent_setup_requests;
CREATE POLICY agent_setup_requests_update ON public.agent_setup_requests FOR UPDATE TO authenticated
    USING (user_id = (SELECT auth.uid()) AND ((status = 'pending' AND expires_at > now()) OR (status = 'approved' AND result IS NULL)))
    WITH CHECK (user_id = (SELECT auth.uid()) AND status <> 'pending');

COMMIT;
