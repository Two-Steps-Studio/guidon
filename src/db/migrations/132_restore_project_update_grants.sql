-- Saving a project setting (e.g. "Finished tasks") failed with "permission
-- denied for table projects" on a database where an older migration was run
-- again by hand: 046, 055, 061 and 067 each REVOKE UPDATE on projects and
-- grant only the columns known at their time. This gives back the full list
-- (070 + 079). It only grants, so running it again is always safe.
-- New columns from now on: GRANT UPDATE (column), never REVOKE first.
BEGIN;

GRANT UPDATE (name, description, status, color, allow_ai_auto_complete, avatar_url, project_type, methodology, ai_enabled, disabled_modules, done_cleanup_days, visibility, language, custom_modules, custom_modules_revision)
    ON public.projects
    TO authenticated;

COMMIT;
