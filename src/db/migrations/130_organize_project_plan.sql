-- One plan for tidying a whole project (MCP organize_project): an agent's
-- setup request (129) that carries up to 100 changes, so it needs its own
-- action and more room. Files get back the UPDATE that 017 took away while
-- nothing used it - only the name and category, only for owners and admins
-- (project_files_update, 001).
BEGIN;

ALTER TABLE public.agent_setup_requests
    DROP CONSTRAINT IF EXISTS agent_setup_requests_action_check,
    DROP CONSTRAINT IF EXISTS agent_setup_requests_payload_check;
ALTER TABLE public.agent_setup_requests
    ADD CONSTRAINT agent_setup_requests_action_check
        CHECK (action IN ('create_organization', 'create_project', 'update_organization', 'update_project', 'organize_project')),
    ADD CONSTRAINT agent_setup_requests_payload_check
        CHECK (jsonb_typeof(payload) = 'object' AND pg_column_size(payload) <= CASE WHEN action = 'organize_project' THEN 262144 ELSE 16384 END);

GRANT UPDATE (name, category) ON public.project_files TO authenticated;

COMMIT;
