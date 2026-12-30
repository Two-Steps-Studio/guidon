# Guidon database migrations

```bash
npm run migrate:status   # what is applied, what is pending - changes nothing
npm run migrate          # apply everything pending
```

Requires `DATABASE_URL` (Supabase: Project Settings → Database → Connection
string, **not** the REST URL). The runner records every applied file in
`guidon_migrations` with a checksum, so a migration edited after it ran is a
hard error rather than a silent skip.

Files can still be pasted into the Supabase SQL editor by hand - each one is
transactional and safe to re-run - but then the registry will not know about
them. Prefer the runner.

| File | What it does | Required for |
|---|---|---|
| `000_baseline_schema.sql` | Creates all 16 tables. Reproduces the schema **as it was before 002**, so the whole chain applies normally on a fresh database. | Any fresh install |
| `001_initial_schema.sql` | RLS policies, helper functions, triggers, foreign keys, indexes, grants. Assumes the tables already exist. | Everything |
| `002_task_status_and_project_slug.sql` | Normalises `tasks.status` to `backlog / todo / in_progress / review / done` (remapping `testing → review`, `completed → done`), pins `tasks.priority`, adds `projects.slug` unique per organization. | The Work board's Backlog and Review columns |
| `003_profile_visibility.sql` | Lets a user read the profiles of people they share an organization or project with. Drops a dead `anon` insert policy and revokes `anon` table grants. | Member lists, assignee names, comment authors |
| `004_project_slug_autofill.sql` | **Required after 002.** Adds a `BEFORE INSERT` trigger that derives `projects.slug` from the project name. | Creating projects at all |
| `005_project_creator_and_drift.sql` | Fixes `projects.created_by` being silently NULL, backfills it from the owner membership, and adds the live-only `set_organization_creator` to the repo. | Correct project attribution |
| `006_fix_service_role_detection.sql` | **Required after 005.** 005 detected the service role with `current_user`, which is the function owner inside `SECURITY DEFINER` and never matches. Replaces it with a JWT-claim check. | Server-side project creation |
| `007_allow_parent_delete.sql` | The last-owner guards fired on `ON DELETE CASCADE`, making projects and organizations impossible to delete. Skips the guard when the parent row is already gone, and clears two smoke-test projects. | Deleting projects/organizations at all |
| `008_technology_game_engine.sql` | Adds `game_engine` to the `technologies.category` vocabulary. | Unity/Unreal in the Technology tab |
| `009_creator_visibility.sql` | **Fixes organization and project creation.** See below. | Creating organizations or projects at all |
| `010_task_subtasks.sql` | Adds `tasks.parent_task_id` (self-referencing FK, `ON DELETE CASCADE`, indexed) so a task can have subtasks. No RLS change - subtasks are plain `tasks` rows covered by the existing four policies. | Subtask checklist in `TaskDetailDialog` and the `3/5` counter on task cards |
| `011_context_relations_project_id.sql` | Adds `context_relations.project_id`, backfilled and set by a `BEFORE INSERT` trigger from `source_type`/`source_id` (never client input). Rewrites the three RLS policies to use it. Deletes relations whose source no longer resolves to any project - they were already permanently invisible under the old SELECT policy, see the file's own comment block. | `src/lib/context/project-relations.ts` querying relations by project directly instead of collecting every entity id in the project first |
| `012_context_relations_cleanup_triggers.sql` | Adds an `AFTER DELETE` trigger on each of the six `context_relations`-referenceable tables (`tasks`, `roadmap_phases`, `context_decisions`, `project_files`, `context_sources`, `project_memory`) that deletes any relation row pointing at the deleted entity as source or target, plus a one-time backfill removing orphans that already accumulated. One shared `SECURITY DEFINER` function, parameterised per table via `TG_ARGV[0]` - 011 explicitly deferred this cleanup as "a separate topic"; this closes it. | Deleting a task/decision/file/source/memory/phase no longer leaves a permanently-orphaned (RLS-masked but physically present) row behind in `context_relations` |
| `013_task_attempts.sql` | New table `task_attempts` (TODO.md §22 "Previous Attempts") - `task_id`, `problem`, `approach`, `outcome` (`failed`/`partial`/`succeeded`), `result`, `failure_reason`, `files_changed`, `related_pr_url`, `agent`, `created_by`, `created_at`. No `UPDATE` policy - an attempt is a log entry, not an editable document; a wrong one gets deleted and re-added. Insert requires owner/admin/developer on the task's project (not tester - this is implementation work); delete requires owner/admin. Not wired into `context_relations`/`ContextEntityType` - a separate, larger integration decision, out of scope for the core record/display/export loop. | The "Previous Attempts" section in `TaskDetailDialog` and in `agent-context.ts`'s exported package |
| `032_missing_fk_indexes.sql` | Same pattern as 027's `idx_api_keys_user`: indexes 9 FK columns (`context_decisions.made_by`, `context_sources.author`, `invitations.invited_by`, `project_files.uploaded_by`, `project_memory.created_by`/`verified_by`, `roadmap_phases.created_by`, `subscriptions.plan_id`, `tasks.created_by`) that were missing a covering index despite `ON DELETE SET NULL`/`NO ACTION` against `profiles`/`plans`. | Deleting a user account or a plan without a full sequential scan of every table that references it - `tasks.created_by` in particular, since `tasks` is the largest, most-queried table in the app |
| `034_enterprise_plan.sql` | Adds a 5th plan, `enterprise`: same unlimited projects/tasks/features as `business` (015), but with `storage_limit_bytes = NULL` (business stays capped at 200GB) as the one real differentiator, and no fixed price - drops `plans.price_cents`'s `NOT NULL` so `price_cents IS NULL` means "contact us" instead of a euro amount. | The 5th pricing card on the landing page and the plans table on `/organizations/[id]/billing`; the admin plan-editor dropdown |
| `035_discord_integration.sql` | New table `discord_integrations` (one row per project, `project_id` as PK): `webhook_url_encrypted` for outbound task-event notifications (written by the web app's project settings page, owner/admin only) and `guild_id`/`guild_name`/`linked_api_key_encrypted`/`linked_by` for the Discord bot. Guild linking is done by the web app: `/guidon-link` in Discord hands out a signed, 10-minute link to `/discord/link`, where the signed-in user picks a project and a Server Action (`linkDiscordGuildToProject`, `src/lib/data/discord-integration.ts`) writes the link as that user, under RLS (owner/admin of the project); moving or disconnecting a server clears these columns the same way and keeps the webhook. `discord-bot/` (a trusted first-party service with its own direct DB connection, same trust level as `scripts/migrate.mjs`, bypassing RLS) only reads the link and writes the webhook for `/guidon-webhook`. Same encrypted-secret pattern as `github_connections`/`organization_ai_settings` (021/024/025) - direct `SELECT` of the encrypted columns is revoked, exposed only through `public.get_discord_webhook_url(project_id)` (`SECURITY DEFINER`, defined directly in `public` from the start - 030 found and fixed this exact private-vs-public mistake for the other two, so this one skips it). | Discord task-event notifications; the Discord bot's `/task-*`/`/guidon-link` commands |
| `036_bot_action_labels.sql` | Adds `api_keys.bot_label`, `task_comments.actor_label`, `activity_logs.actor_label` (all nullable `text`, no new RLS). `linkDiscordGuildToProject` (`src/lib/data/discord-integration.ts`) sets `bot_label = 'Discord bot'` on the key it mints; `authenticateApiKey()` surfaces it as `ApiKeyIdentity.botLabel`; the comment route and `task-transitions.ts` stamp it onto `actor_label` so bot-originated comments/status-changes display as "Discord bot" instead of the human who confirmed the link on `/discord/link` - `author_id`/`user_id` themselves are untouched (still the real RLS/audit identity). | Discord bot comments/status changes showing as "Discord bot" instead of a specific person's name |
| `037_performance_indexes.sql` | Composite indexes for the task board, project memory, context relations (`project_id, source_id, target_id`) and task attempts. | Faster project boards and task lists |
| `038_fix_task_status_check.sql` | Idempotently recreates `tasks_status_check` with the full vocabulary (`backlog/todo/in_progress/ai_working/review/done`), after mapping legacy `testing`/`completed`. Some databases (production) had a constraint that rejected `ai_working` despite 016, so `start_task` and the Unity plugin's AI column failed with a CHECK violation. | `start_task` / status `ai_working` via the API, MCP and Unity plugin |
| `039_human_client_keys.sql` | Adds `api_keys.human_client` (default false). Keys issued to a human-operated client (the Unity plugin, via `/auth/plugin-login`) skip the API's AI-agent gates (`can_change_status`, `allow_ai_auto_complete`, `can_complete_tasks`, `can_create_comments`) - dragging a task to Done in Unity used to return 403 on projects that had not allowed AI to complete tasks. Only the server (`service_role`) can set it: `INSERT` on `api_keys` is now column-restricted for `authenticated`, so a member cannot mint an agent key that bypasses the admins' AI consent. Backfills existing `Unity Plugin` keys. | Unity plugin moving tasks between columns on any project |
| `040_task_sort_order_float.sql` | `tasks.sort_order` `integer` → `double precision`. Midpoint insertion (web `sortOrderForPosition`, Unity `GuidonSortOrder`) yields fractions; the web app rounds and renumbers server-side, but the Unity plugin sent the raw fraction to `PATCH /api/v1/tasks/{id}` and the integer column rejected it (400 `invalid input syntax for type integer`), so dragging a card between two others failed. | Dragging tasks between cards in the Unity plugin |
| `041_task_attachments.sql` | New table `task_attachments` (`task_id` FK `ON DELETE CASCADE`, no `project_id` column - derived via `task_id`). Wires up the already-existing but previously unused `uploadTaskAttachment`/`deleteTaskAttachment` storage helpers (`src/lib/storage/storage.ts`) and `STORAGE_BUCKETS.ATTACHMENTS`. RLS select/insert mirror `task_comments` exactly; delete is broader (uploader OR project owner/admin, not author-only). | Attaching files to a task from the task detail dialog |
| `042_github_task_events.sql` | New table `github_task_events` (`task_id` FK `ON DELETE CASCADE`, `event_key`, PK on both): the idempotency record for the GitHub App webhook (`src/app/api/github/webhook/route.ts`), which turns commits and pull requests that reference a task (`guidon#1a2b3c4d`) into a task comment + status change. GitHub delivers webhooks at least once, so each (task, event) - e.g. `commit:<sha>`, `pr:12:closed` - is inserted with `ON CONFLICT DO NOTHING RETURNING` and only acted on the first time. RLS mirrors `task_comments` (001): any project member may read, owner/admin/developer may insert - the webhook writes as the person who connected the repository (`github_connections.connected_by`), so if they lose that role the integration stops writing instead of bypassing RLS. | GitHub commit/PR -> task comment and status |
| `043_stripe_webhook_events.sql` | New table `stripe_webhook_events` (`event_id` PK, Stripe's own event id): the idempotency record for the Stripe webhook (`src/app/api/stripe/webhook/route.ts`), which syncs `subscriptions` (015) with real Checkout/Customer Portal activity. Same `ON CONFLICT DO NOTHING RETURNING` shape as `github_task_events` (042) - Stripe also delivers "at least once". No policies for `authenticated` at all (`service_role` only), same reasoning as `subscriptions` itself: this webhook never acts as a signed-in user. | Self-serve plan upgrades/downgrades/cancellations actually taking effect exactly once per Stripe event |
| `044_feedback.sql` | New table `feedback` (`user_id` FK `ON DELETE SET NULL`, `message`, optional `page_url`): backs the "Send feedback" entry in the profile menu (`src/app/feedback/actions.ts`). RLS mirrors `activity_logs_insert` (001) - any signed-in user can insert a row as themselves and read back only their own; the admin inbox (`/admin/feedback`) reads every organization's feedback through `service_role`, same as `/admin/logs`, since that is a cross-tenant read RLS is designed to prevent for anyone else. | The "Send feedback" link in the profile menu; the admin feedback inbox |
| `045_notifications.sql` | New table `notifications` (`user_id` FK `ON DELETE CASCADE`, optional `project_id` FK `ON DELETE CASCADE`, `type` CHECK'd to a known set, `title`/`body`/`link`, `read_at`): in-app notifications, first trigger is task assignment (`updateTask` in `projects/[id]/work/actions.ts`). Unlike every other own-row-insert table in this file, `authenticated` gets no INSERT policy and no `GRANT INSERT` at all - the recipient is essentially always a *different* user than whoever triggered the notification, so "insert your own row" doesn't apply; every insert goes through `withServiceRole()`/`createServiceClient()` from an already-permission-checked Server Action, same as `stripe_webhook_events` (043). SELECT/UPDATE/DELETE are own-row only. | The notification bell in the app header (`src/components/layout/notifications-bell.tsx`); task assignment |
| `046_project_ai_enabled.sql` | New column `projects.ai_enabled` (`boolean NOT NULL DEFAULT true`, so existing projects are unchanged): one switch for every AI feature on a project. Off hides the "AI Working" column (unless tasks are still in it), the AI Permissions settings section, the board's AI Task Assistant and Memory's "Generate Insight"; the AI chat/insight Server Actions refuse; in `/api/v1`, agent keys (not `human_client`, 039) can't change task status or comment - human clients (Discord, Unity plugin) keep working. Re-issues 029's column-scoped `GRANT UPDATE` on `projects` with `ai_enabled` appended, same reason as 029 (the self-elevation fix from 023). | Create-project dialog; project Settings → General |
| `047_find_user_by_email.sql` | `public.find_user_id_by_email(org_id, email)` - `SECURITY DEFINER` lookup returning only a profile id, and only to an owner/admin of that organization. Adding someone to an organization used to `SELECT id FROM profiles WHERE email = ...` as the caller, but `profiles` RLS (003) only shows people who already share a workspace with the caller - never the person being added - so every add failed with "User with this email not found." (and a project's member picker, which only lists org members, had nobody to offer). Profiles stay invisible across workspaces; `organization_members` RLS still gates the INSERT. | Organization → Members → Add Member |
| `048_project_references.sql` | New table `project_references`: the project moodboard (Knowledge → Moodboard) - reference images/concept art with `caption`, `tags text[]`, `source_url`; files live in the files bucket under `projects/<id>/references/`. Images only (`CHECK mime_type LIKE 'image/%'`). RLS mirrors `task_attachments` (041): anyone with project access reads, owner/admin/developer/tester insert their own, the uploader or owner/admin delete. UPDATE is limited by a column-scoped GRANT to `caption, tags, source_url` (same technique as `projects` in 023/029) so an edit can't move a row to another project or point it at someone else's file. Sizes count toward the organization's storage limit (`getOrganizationStorageUsage`). | `/projects/<id>/references` |
| `049_plan_member_limit.sql` | New column `plans.member_limit_per_project` (`NULL` = unlimited, same convention as `task_limit_per_project`): Free 5, Pro 15, Team 50, Business/Enterprise unlimited. Enforced in Guidon Cloud only, by `addMember` (`src/app/projects/[id]/members/actions.ts`) via `getOrgPlanLimits`; members already over a lowered limit are kept, only adding more is blocked. | Adding people to a project on Guidon Cloud; the members-per-project line in pricing and on `/organizations/[id]/billing` |
| `050_organization_webhooks.sql` | New table `organization_webhooks`: outgoing webhooks per organization (`url`, `description`, `events` CHECK'd to `task.created`/`task.status_changed`/`task.completed`, `enabled`, `last_delivery_at`/`last_status`/`last_error`). RLS: owner/admin of the organization for all four operations, `created_by = auth.uid()` on insert. `secret_encrypted` (HMAC signing secret, `encryptSecret`) is excluded from the column-scoped `GRANT SELECT`, so no user session can read it; delivery (`src/lib/webhooks/dispatch.ts`) reads it as `service_role`, since the member who triggers an event usually can't see these rows. `last_*` are written only by `service_role` (not in the `GRANT UPDATE` column list). Payload/signature format: `docs/webhooks.md`. | Organization → Settings → Webhooks; task events reaching external services |
| `051_plan_member_limit.sql` | New nullable `plans.member_limit` - organization seats (distinct from 049's per-project cap): how many `organization_members` rows (owner included) an organization on that plan may have. Free 8, Pro 20, Team 50, Business 200, Enterprise NULL (unlimited). Enforced in the app like the other plan limits, Guidon Cloud only (`addMember` in `src/app/organizations/[id]/members/actions.ts` via `getOrgPlanLimits().memberLimit` / `isMemberLimitReached`); self-hosted has no plans. A downgrade removes nobody, it only blocks new members. Readable through 015's table-level `GRANT SELECT`; written only by service_role. | `/organizations/<id>/members`, `/organizations/<id>/billing`, landing pricing |
| `052_backfill_subscriptions.sql` | One-off backfill: a Free `subscriptions` row for every organization that has none. 015's `on_organization_created_subscription` trigger only covers organizations created after it, so older ones had no row - plan limits fell back to Free, but the admin panel's plan change failed with "This organization has no subscription row to update." Idempotent. `updateOrganizationPlan` now also creates a missing row itself (`upsertRow`). | `/admin/organizations` plan change; Billing |
| `053_project_label_presets.sql` | New `project_label_presets` (id, project_id, name, color, sort_order): a project's dictionary of task labels. `tasks.tags` stays the only place a task keeps its labels (plain strings, as the API/plugins/board filter expect) - a preset only adds a colour and a one-tap pick in the task dialog; free-typed labels stay allowed and deleting a preset doesn't touch tasks. Names unique per project case-insensitively (`lower(name)` index), 1-40 chars, no surrounding spaces; colour `#rrggbb`. RLS: SELECT for anyone with project access, INSERT/UPDATE/DELETE owner/admin (like 020); `project_id` excluded from the UPDATE grant. | `/projects/<id>/settings` (Labels), task board cards and task dialog |
| `054_project_bound_api_keys.sql` | `api_keys.project_id` (nullable FK, cascade) and `api_keys.allowed_origins` (text[]). A key with `project_id` works only for that project: `guardApiRequest` (`src/lib/api/route-guard.ts`) refuses it unless the route passes its own `projectId` and it matches - today only the reports route opts in, so every other route (and `/api/mcp`) is closed to such keys by default. `allowed_origins`, when set, must contain the request's `Origin` (`src/lib/api/key-origins.ts`, `npm run test:reports`). `api_keys_insert` now also requires owner/admin/developer in the bound project; INSERT grant gains both columns, UPDATE stays `revoked_at` only. Existing keys have NULLs and behave as before. Used by the web bug-report widget's keys. | `/projects/<id>/settings` (Bug report widget); all `/api/v1` routes |
| `055_project_modules.sql` | `projects.disabled_modules text[] NOT NULL DEFAULT '{}'`: project sections hidden from navigation (sidebar, command palette, overview cards). Stores the DISABLED ones so existing projects and future modules show by default. A display setting, not access control: pages and data stay reachable by link. CHECK limits values to `PROJECT_MODULES` (`src/lib/work/project-modules.ts`; `test:db` section 44 compares them) - overview, members, activity and settings can't be hidden (the task board couldn't either until 058). Added to the column-level UPDATE grant on `projects` (owner/admin via `projects_update`). Set from project settings (Modules) or a template when creating a project. | `/projects/<id>/settings` (Modules), project sidebar/overview, create-project dialog (Template) |
| `057_discord_user_links.sql` | `discord_user_links` (PK `discord_user_id`, `user_id`, `discord_username`, `api_key_id`, `api_key_encrypted`): a Discord account signed in to a Guidon account with `/guidon-login`, so the bot's `/task-*` commands act as that person instead of with the server-wide key from `/guidon-link`. RLS: own rows only (`user_id = auth.uid()`) for select/insert/update/delete, so a Discord account signed in to someone else can't be taken over (the insert hits the primary key - `/guidon-logout` first). `api_key_encrypted` has no SELECT grant for `authenticated` (as in 035); discord-bot/ reads it with service access. 056 is Slack (separate branch) - the two are independent. | `/discord/login`, discord-bot `/guidon-login`, `/guidon-logout`, `/task-*` |
| `058_project_modules_work.sql` | Widens `projects_disabled_modules_check` with `work`: the task board can be hidden like any other module (055), for projects used only as a knowledge base, decision log or moodboard. Still a display setting - tasks stay in the API/MCP, plugins, the Discord bot and My tasks, and the board works by link. Overview, members, activity and settings remain always visible. | `/projects/<id>/settings` (Modules), project sidebar/overview |
| `059_ai_accounts.sql` | `ai_accounts` (PK `user_id` -> profiles, `organization_id`, `created_by`, `description`, `disabled_at`): which profiles are AI accounts (member bots) and in which organization. An AI account is a real user (auth.users + profiles) with no password and an `.invalid` e-mail, so it only acts through API/MCP keys, can be added to projects with a role, assigned tasks, and signs its own comments and activity. Written **only by the server with the service role**, and only for a user it just created - `authenticated` has SELECT only (`ai_accounts_select`: members of the organization), because letting an admin mark an arbitrary profile as an AI account would let them mint a key acting as a real person. Disabled (`disabled_at`, keys revoked, memberships removed), never deleted: deleting the user would cascade away its comments and attempts. `profiles_select_ai_accounts` keeps such a profile visible to the organization's members after it has no membership left, so history keeps its name. | `/organizations/<id>/ai-accounts` |
| `060_custom_columns_priorities.sql` | Custom board columns and priorities per project. `tasks.status`/`tasks.priority` lose their fixed CHECK lists (now `^[a-z][a-z0-9_]{0,39}$`); trigger `validate_task_workflow` requires a built-in value or one the project defines - a `project_board_columns` row (now also `is_done`, `color`; a status outside the built-in six is a custom column) or a `project_task_priorities` row (new: `key`, `label`, `color`, `rank`, `hidden`; select = project access, write = owner/admin). New `tasks.is_done`, kept by the trigger (`done` or a column with `is_done`) and re-synced when a column's `is_done` changes, so "finished" is one condition everywhere. A custom column/priority still in use can't be deleted (unless the whole project is). Built-in keys keep their meaning for the API/AI (start, complete, new task). **Also fixes `validate_task` (001)**: its `created_by = auth.uid()` check ran on UPDATE too, so only a task's creator could edit or move it (and the `current_user <> 'service_role'` escape never matched inside SECURITY DEFINER) - now checked on INSERT only, UPDATE may not change `created_by`, service role via `private.is_service_role()`. | `/projects/<id>/settings` (Board columns, Priorities), the board, task dialogs, `/api/v1`, MCP |
| `061_finished_task_cleanup.sql` | "Delete finished tasks after N days". New `tasks.done_at`, kept only by trigger `workflow_set_task_done_at` (set when `is_done` turns true, cleared when it turns false, otherwise copied from the old row - a client can't backdate it; named to fire after `validate_task_workflow`, which computes `is_done`); existing finished tasks get `updated_at`. New `projects.done_cleanup_days` (NULL = off, 1-3650, added to the column UPDATE grant). `public.purge_finished_tasks(project_id)` (SECURITY DEFINER, needs `private.project_access`) deletes up to 500 top-level tasks finished longer ago than the setting - subtasks go with them, a finished subtask of an open task stays - and returns the count; the app calls it when the board opens and when the setting is saved. | `/projects/<id>/settings` (Finished tasks), the board |
| `062_promo_codes.sql` | Guidon promo codes: a paid plan for free for N days. New `promo_codes` (code upper-case, plan, `duration_days`, optional `max_redemptions`/`expires_at`, `active`) and `promo_redemptions` (one per code per organization) - no RLS policies, service role only. New `subscriptions.promo_plan_id`/`promo_until`, kept apart from `plan_id` so Stripe webhooks don't overwrite them; deliberately no FK to `plans` (a second FK would make every `plans (*)` PostgREST embed ambiguous). `public.redeem_promo_code(code, org, user)` (service role only) checks and grants in one transaction with the code row locked: error codes `not_found`/`inactive`/`expired`/`used_up`/`already_redeemed`/`has_better_plan`, the same plan's code again adds the days. The app uses the better of paid and promo plan while `promo_until` is in the future (`src/lib/limits.ts`). Discounts are Stripe's own promotion codes (checkout has `allow_promotion_codes`). | `/admin/promo-codes`, `/organizations/<id>/billing` |
| `063_recurring_tasks.sql` | Recurring tasks. New `tasks.recurrence_rule` (`weekly`/`monthly`/`every_n_days`) + `recurrence_interval` (1-365), set together or both NULL, top-level tasks only (CHECK). New `tasks.recurred_from` (FK to the previous occurrence, ON DELETE SET NULL) with a partial UNIQUE index - the app (`src/lib/work/recurrence.ts`) creates the next occurrence when a repeating task is finished, from the board's actions and from `emitTaskEvent`'s `completed` for every other path; the unique index makes it exactly once. No cron. | Task dialog (Repeat), the board |
| `064_no_public_projects.sql` | **Security.** `private.project_access` no longer lets every signed-in user into a project with `visibility = 'public'` (and through it its tasks, comments, files - every policy asks `project_access`); the app never offers 'public', so existing ones become 'private'. Access is now: project member, org member on an 'organization' project, or (009) its creator. `projects_select` is recreated and any other SELECT/ALL policy on `projects` (e.g. one added by hand in the Supabase dashboard) is dropped, since RLS ORs policies together. | every project list and page |
| `065_pinned_projects.sql` | `profiles.pinned_project_ids` (uuid[], at most 3 - CHECK): projects a person pinned to the top of `/projects` and the dashboard, in pinning order. Written by the profile's owner (`profiles_update_own`, new column UPDATE grant); ids of projects that are gone or no longer visible are just not shown. | `/projects`, `/dashboard` |
| `066_enforce_rls_everywhere.sql` | **Security.** Enables row level security on every table in `public` that has it off. Policies only apply to a table with RLS on; a table where it was switched off (Supabase dashboard "Disable RLS", a table recreated by hand, a partly applied 001) is readable by anyone with the SELECT grant - `authenticated` has it on every app table. Projects visible with empty boards is exactly "`projects` without RLS, `tasks` with it". Owner and `service_role` bypass RLS, so the app's server side is unaffected; a table with no policies just becomes unreachable through the API, as intended. Idempotent, independent of the rest. | every table |
| `067_project_visibility_setting.sql` | Project visibility becomes a setting (project settings -> "Who can see this project"): `private` = project members only, `organization` = every member of its organization (read-only without a project role). New projects default to `organization`; existing ones keep theirs. The organization's owner and admins now see every project in it (`project_access` + `private.org_role`), writes still need a project role. `visibility` is added to the column UPDATE grant; the CHECK allows only the two values ('public' gone since 064). | `/projects/<id>/settings`, every project list |
| `068_mobile_auth_codes.sql` | Mobile app sign-in: `mobile_auth_codes` (sha256 of a one-time code, user, PKCE `code_challenge`, 5-minute expiry, `used_at`), service role only. `/auth/mobile-login` issues a code for the signed-in browser session and sends it to `guidon://auth`; `POST /api/v1/auth/mobile/token` trades it plus the PKCE verifier for an API key named "Mobile App" (`src/lib/auth/mobile-login.ts`). A code works once - a wrong verifier burns it. | `/auth/mobile-login`, `/api/v1/auth/mobile/token` |
| `069_project_team_visible_with_project.sql` | `project_members_select` now lets anyone with access to the project (`private.project_access` - members, org members on an 'organization' project, org owner/admins) see its team, not only the project's own members. Writes unchanged. Used by the organization members tree. | `/organizations/<id>/members`, project Members page |
| `070_project_language.sql` | `projects.language` (ISO 639-1 code, optionally with region; NULL = automatic), set in project settings by owner/admin (added to the column UPDATE grant). The AI writes in it for the project: assistant chat, memory insights, learning from finished tasks (`src/lib/project-language.ts`). | `/projects/<id>/settings`, AI features |
| `071_billing_intervals_trial_grace.sql` | New `plan_prices` (`stripe_price_id` PK, `plan_id`, `billing_interval` week/month/year, `amount_cents`, `active`; at most one active price per plan and period, readable by every signed-in user like `plans`, written by service_role only), backfilled with each plan's `stripe_price_id` as its monthly price. New `subscriptions.billing_interval`, `trial_used_at` (the trial is once per organization; organizations that already had a Stripe subscription are marked as having used it) and `past_due_since` (start of the grace period). The webhook maps a price to a plan through `plan_prices` first (inactive ones too), then `plans.stripe_price_id`. Rules in `src/lib/billing/billing-core.ts`: 14-day trial without a card, 7-day grace after a failed payment, then Free's limits (`getOrgPlanLimits`) until it's paid. | `/organizations/<id>/billing` (period switcher, trial notice, unpaid banner), organization page banner, Stripe webhook |
| `072_api_idempotency_keys.sql` | New `api_idempotency_keys` (PK `scope` = sha256 of the Authorization header + `idempotency_key`; `request_hash`, stored `status_code`/`response_body`/`response_type`, `created_at`) - service_role only, no policies. `src/lib/api/api-route.ts` stores the first response of a POST/PATCH/DELETE carrying `Idempotency-Key` for 24 hours and replays it on a retry; the same key with a different request is a 422, one still running a 409. New `public.list_project_tasks_page(project, limit, after_id, after_at)` (SECURITY INVOKER, RLS applies): keyset pagination of a project's tasks by `(created_at, id)` at full timestamp precision, for `GET /api/v1/projects/{id}/tasks?limit=&cursor=`. | Agents retrying writes without duplicates; paging through large task lists via API/MCP |
| `073_oauth.sql` | Guidon as an OAuth 2.1 authorization server for MCP clients (Claude, ChatGPT, Cursor, VS Code). New service_role-only tables: `oauth_clients` (public clients from Dynamic Client Registration `dcr` or a Client ID Metadata Document `cimd`), `oauth_grants` (one person's consent for one client: scopes, resource, `revoked_at`), `oauth_codes` (5-minute one-time codes bound to redirect URI + PKCE S256 challenge), `oauth_refresh_tokens` (90 days, rotated; reuse revokes the grant). `api_keys.oauth_grant_id` (ON DELETE CASCADE) and `api_keys.expires_at`: an access token is an ordinary API key that lasts an hour, so scopes, RLS and limits apply unchanged; `authenticateApiKey` refuses expired keys. Neither new column is insertable or updatable by `authenticated` (039's column grants). Logic: `src/lib/oauth/`; endpoints `/oauth/{authorize,token,register,revoke}`, metadata at `/.well-known/oauth-authorization-server` and `/.well-known/oauth-protected-resource/api/mcp`. | Connecting Guidon in Claude/ChatGPT with just its URL; Profile → Connected apps |
| `074_pinned_tasks.sql` | `profiles.pinned_task_ids` (uuid[], at most 10, `GRANT UPDATE` like 065's pinned projects): tasks a person pins to the sidebar, in pinning order. Tasks they can no longer see (RLS) or that were deleted are skipped by the app (`src/lib/data/pinned-tasks.ts`), not removed. | Sidebar "Pinned" on every page; Pin in the task dialog |
| `075_api_jobs_sandbox.sql` | New service-only `api_jobs` (`user_id`, `kind` task_import, `status` queued/running/succeeded/failed, `total`/`done`, `result` jsonb, `error`): async API work answered with 202 + Location and polled at `GET /api/v1/jobs/{id}` (`src/lib/api/jobs.ts`). New `organizations.is_sandbox`: the per-person test organization `POST /api/v1/sandbox` creates and resets (`src/lib/api/sandbox.ts`) - otherwise an ordinary organization. | `POST /api/v1/projects/{id}/tasks/import`, `/api/v1/jobs/{id}`, `/api/v1/sandbox` |
| `076_lock_identity_columns.sql` | `authenticated` loses table-wide UPDATE on `profiles` and `task_comments`: only `profiles.(full_name, avatar_url, locale, pinned_project_ids, pinned_task_ids)` and `task_comments.content` stay writable. Before, anyone could set their own `profiles.email` through PostgREST (and the admin panel trusted it) or move their comment to another task / give it an agent label. | Profile, language, pins, comments - unchanged |
| `077_storage_path_in_project.sql` | Trigger `private.check_storage_path_in_project()` on `task_attachments`, `project_files`, `project_references`: a new or changed `storage_path` must start with `projects/<the row's own project_id>/` and contain no `..` (NULL allowed). Before, a member could insert a row pointing at another project's object and have the app sign or delete it with the service role. Existing rows are not checked. | Uploads unchanged - the app already writes these paths |
| `078_oauth_client_assertions.sql` | Service-role-only replay records for signed OAuth client assertions (`private_key_jwt`), shared across replicas. Apply before deploying signed CIMD client support. | ChatGPT and other MCP clients authenticating with signed JWTs |
| `079_custom_modules.sql` | `projects.custom_modules` (jsonb array, at most 20 entries and 100 kB) and `custom_modules_revision` for the content modules a project adds (pages of text, links, checklists); appended to the column UPDATE grant on `projects`, so the existing `projects_update` RLS keeps writes to owner/admin. The app validates the shape (`customModulesSchema`) and skips entries it can't read. | Project content modules (extensions/content) |
| `080_module_packages.sql` | Adds project-scoped declarative package manifests and bounded record documents, explicit grants, RLS, immutable project/module identity and serialized installation cap. Existing content modules are unchanged. | Data modules: five declarative views and revision-safe record writes |
| `081_module_catalog.sql` | Read-only published catalog releases, organization-scoped visibility, private drafts, first-party release example and demo records. Only the service role can publish; clients get SELECT under RLS. | Marketplace, module details/demo and catalog search |
| `082_module_lifecycle.sql` | Retained uninstall state, bounded default-view settings and the invariant that uninstalled packages cannot be enabled. Preserves all records and adds no DELETE grant. | Module management, restore, version changes and retained exports |
| `083_module_drafts.sql` | Personal module drafts with revision guards, bounded history and user/project RLS. | Persistent AI builder drafts, undo/redo and conflict protection |
| `084_feedback_rating.sql` | Nullable `feedback.rating` smallint constrained to 1-5. Existing rows and old writers keep NULL; new UI requires an explicit score and the server validates it. RLS/grants are unchanged. Apply before deploying the new writer/admin reader. Roll back application code while leaving this additive column in place; do not drop submitted ratings. | Feedback dialog and admin inbox |
| `085_agent_claims.sql` | Optional human-approved agent registration: service-role-only `agent_registrations` and `agent_claim_events` (secret-free audit), atomic `decide_agent_claim` / `issue_agent_claim_token` functions. See the section below and `docs/agent-claims.md`. | `/oauth/agent/identity`, `/oauth/claim`, agent token grants (needs `AGENT_AUTH_PRIVATE_KEY`) |
| `086_task_edit_revision.sql` | `tasks.revision` integer, advanced by a trigger on every update; the task edit UI saves conditionally on it and refuses ("task version is unavailable") without it. See the section below. | Editing tasks in the web app (dialog, calendar) |
| `087_module_limit_installed_only.sql` | The 20-module cap (080) now counts installed packages only and is also checked when an archived module is reinstalled (`UPDATE installed = true`). Before, every module ever installed counted, so a project that had used 20 could never install another. Adds an index on `agent_registrations.client_id`. | Installing modules after uninstalling others |
| `088_module_category.sql` | `project_module_packages.settings` may also hold `category` (text, 1-40 characters, no surrounding spaces) next to `defaultView`; other keys are still rejected. Content modules keep theirs in `projects.custom_modules` (validated by the app). | Sidebar groups per module category; Category field in module settings |
| `089_webhook_deliveries.sql` | New `organization_webhook_deliveries` (one row per event per webhook: payload ≤16 KB, `status` pending/succeeded/failed, `attempts`, `next_attempt_at`, last HTTP status/error). Owners/admins of the organization can read; only the service role writes. Finished rows are pruned after 30 days by the app. | Webhook retries (1m, 5m, 30m, 2h, 12h; 6 attempts) with the same delivery id; delivery history and manual Retry in organization settings; `/api/cron/webhooks` (`CRON_SECRET`) |
| `090_context_events.sql` | New append-only `context_events` (Context Engine event log): `source` (guidon/github/agent), `entity_type`/`entity_id`, `event_type`, `actor_id`, `occurred_at`/`received_at`, `organization_id`/`project_id` derived from the row, `dedupe_key` unique per organization, `payload` of references only (ids, changed field names, statuses - never titles or content), `seq` cursor, `tx_id`. Filled by `SECURITY DEFINER` triggers on `tasks`, `task_comments`, `context_decisions`, `context_sources`, `project_files`, `task_attempts` and `github_task_events` in the same transaction as the change; board reorders (`sort_order` only) are not events; deletions cascading from a deleted task/project are skipped. `public.list_context_events(project, after_seq, limit)` (SECURITY INVOKER) returns only events of transactions older than the oldest running one, so a cursor reader never skips a late commit. Read: `private.project_access` (as `activity_logs_select`); write: triggers and service role only. Backfills a `*.created` event for every existing task, comment, decision, source and attempt (same dedupe keys, safe to repeat). | `GET /api/v1/projects/<id>/events` (`project:read`), MCP `list_events` |
| `091_invitation_links.sql` | Puts `invitations` (001, unused until now) to work: `token` renamed `token_hash` (SHA-256 hex only, CHECK on the shape; earlier pending rows cancelled), one pending invitation per address per organization/project (`invitations_one_pending_per_email`), new `invitations_manager_select` (org/project owner or admin). `public.invitation_preview(token)` and `public.accept_invitation(token)` are `SECURITY DEFINER` for signed-in users: the token proves the link was received; accepting requires a pending, unexpired invitation whose email equals the caller's `auth.users.email`, adds the membership (`ON CONFLICT DO NOTHING`) and marks it accepted, once. Result codes: accepted, already_member, not_found, expired, used, email_mismatch. | **Add Member** for an address without an account sends an invitation (Resend, link also shown to the inviter); pending invitations and Cancel on `/organizations/<id>/members`; `/invite/<token>` |
| `092_content_modules_as_packages.sql` | Content modules (079, `projects.custom_modules`) become `project_module_packages` (080) under the same id (`<id>-page` if taken): manifest with one `page` view (engine 1.1), an entity per block (`notes-<n>`/`checklist-<n>`/`links-<n>`), texts/items/checked state as records, category in `settings`. Shapes the app never wrote are skipped with a NOTICE; the 20-package cap trigger is disabled for the conversion only; re-running skips converted modules. `custom_modules` is left as a rollback copy and no longer read. Same conversion as `convertContentModule` (`src/lib/work/module-legacy.ts`). | One kind of module: pages and data in Project → Modules, each with its own sidebar tab; `/extensions/content/<id>` redirects |
| `093_module_registry.sql` | Module registry: `module_listings` (first publisher owns the id; org owner/admin may add versions), `module_catalog_entries` gains `visibility` (private/organization/public), `status` (pending_review/published/rejected/withdrawn, `published` kept equal), submitter/reviewer/note, `license` (SPDX list), `digest` (SHA-256 of `manifest::text`, set on insert) and `signature`/`signing_key_id`. Versions are immutable from submission and published ones can't be deleted (trigger, service role included); withdrawn stays withdrawn. CHECK: no one reviews their own public version. New read policy: author always, otherwise published + visibility. `module_registry_events` (append-only log, read by listing owners/org admins), `module_reports` (one open report per person and version, reporter reads own). `project_module_packages.catalog_version` (trigger checks a matching registry version) feeds `public.module_install_counts()`. Functions: `submit_module_version`, `withdraw_module_version`, `report_module_version` (authenticated), `review_module_version` (service role only). `notifications.type` gains `module_review`. | Publish page, Admin → Module review, report form on module details, My modules → Published by you, signature status and install gating |
| `094_module_automations.sql` | `module_automation_runs`: one row per automation x record x event x package revision (`dedupe_key` unique), status pending/succeeded/failed, attempts, next_attempt_at, last_error, per-action `results`; FK to the package. Read: project owners/admins (`module_automation_runs_select`); write: service role only. Webhook event `module.automation` added to `organization_webhooks.events` and `organization_webhook_deliveries.event_type`; `notifications.type` gains `module_automation`. | Module automations (engine 1.2): Configuration -> Automations log with Retry; `/api/cron/webhooks` also retries runs; module REST/MCP routes |
| `095_task_page_keyset.sql` | `list_project_tasks_page` (072) rewritten in PL/pgSQL: the cursor's task is read once and each case (no cursor / cursor task exists / cursor task deleted) runs its own `(created_at, id) < (...)` query on `idx_tasks_project_created_at`. 072's single `OR` predicate made the planner filter every earlier row through RLS: ~640 ms per deep page at 3,000 tasks instead of ~25 ms. Same pages, order, limit clamp and SECURITY INVOKER (`test:db` section 77 compares every page with 072's version). Independent of 093/094 - `migrate.mjs` applies pending files by name. | `GET /api/v1/projects/<id>/tasks` and MCP task listing on large projects |
| `096_funnel_analytics.sql` | The sign-up funnel without cookies or personal data: `funnel_cta_counts` (day, button name, count - no identifier; written only through `record_funnel_cta`, service_role, from `/api/funnel/cta`), `subscriptions.checkout_started_at` (first checkout of an organization) and `admin_funnel_cohorts(weeks)` (service_role only): weekly sign-up cohorts and how many reached project / task / integration / checkout / paying, counts only, `.example.test` accounts left out. `test:db` section 78. | `/admin/funnel`; the landing page's sign-up buttons |
| `097_task_links.sql` | Smart Linking: `task_links` (task, kind commit/pull_request/branch, `repository` owner/name, `external_ref`, title, github.com-only URL, `pr_state`, `status` confirmed/suggested/rejected, `provenance` explicit_reference/manual/suggestion, `confidence`, `evidence`, `decided_by`/`decided_at`, timestamps). A suggestion can't have confidence 1 and only suggestions are `suggested`; one row per task and target; `project_id` always from the task and target/provenance immutable (trigger). RLS: members read, owner/admin/developer insert and review, owner/admin delete. Every create/confirm/reject/PR-state change is a `task.link_*` context event (090). Written by the GitHub webhook as the connecting user (`applyLinks`, `src/lib/github/link-core.ts`); a rejection survives later events. `test:db` section 81. Independent of 093-096. | Task dialog → Linked code; `GET/PATCH /api/v1/tasks/{id}/links`; MCP `list_task_links`/`review_task_link`; linked PRs in `get_task_context` |
| `098_retract_learned_memory.sql` | Living memory: `private.retract_learned_memory()` on `tasks` - when a finished task is reopened (`is_done` true -> false, `AFTER UPDATE ... WHEN`, so status-driven changes count) or deleted (`BEFORE DELETE`, ahead of 012's relation cleanup), the unverified `ai_insight` entries learned from it (`memory -based_on-> task`, `metadata.origin = task_learning`) are deleted; accepted (verified) ones and hand-made relations stay. Skipped when the whole project is being deleted. `test:db` section 82. | Insights waiting for review disappear with their evidence; finishing the task again learns again; agent context shows `Evidence: task <id>` for learned memory |
| `099_hide_ai_preference.sql` | `profiles.hide_ai boolean NOT NULL DEFAULT false`, with `GRANT UPDATE (hide_ai)` added to 076's column list. A person's own switch (Profile) that hides AI buttons and widgets in every project for them only; it changes no permissions - connected agents keep working. `test:db` section 83. | Someone who doesn't want AI sees none of it; the project-wide switch stays `projects.ai_enabled` (046) |
| `100_task_claims.sql` | New `task_claims` (one row per task: `holder_key_id` → `api_keys`, `holder_user_id`, `holder_label`, `claimed_at`, `expires_at`). Read: `private.project_access`; no direct writes for `authenticated`. `public.claim_task(task, key, label, lease_seconds)` (`SECURITY DEFINER`; caller must be owner/admin/developer of the task's project and own the unrevoked key) claims or renews atomically with `INSERT ... ON CONFLICT DO UPDATE ... WHERE same key OR lease expired`: of two concurrent claims exactly one wins, an expired lease is taken over, the same key renews. Lease clamped to 60 s - 24 h (default 2 h). Trigger `release_task_claim_on_status` on `tasks` deletes the claim when the status changes to anything but `ai_working`. | `start_task` for agent keys (`src/lib/api/task-transitions.ts`): a second agent gets 409 while another key's lease runs |
| `101_api_key_expiry.sql` | `GRANT INSERT (expires_at) ON public.api_keys TO authenticated`: a personal key can be created with an expiry (`authenticateApiKey` already refuses expired keys, 073). `human_client` and `oauth_grant_id` stay server-only (039, 073). | Profile → API keys: "Expires" (30 days / 90 days / 1 year / never) |
| `102_agent_approval_requests.sql` | `agent_approval_requests` (project, task `ON DELETE SET NULL`, action `complete_task`/`delete_task`, reason, snapshot of title/status, requester + API key + app name, status `pending`/`approved`/`rejected`/`expired`/`failed`, decider, comment, `expires_at` 7 days). SELECT for project members only; writes only through `public.request_agent_approval` (owner/admin/developer, own unrevoked key; one pending request per task and action - asking again returns it with `created=false`), `public.decide_agent_approval` (owner/admin, row locked, pending and unexpired only - the status changes before anything runs) and `public.mark_agent_approval_failed` (the decider records that the approved action failed). `notifications.type` gains `agent_approval`. `test:db` section 87. | Agents can ask for an action their AI permissions don't allow; owners/admins approve or reject it in the project's Approvals inbox and the action runs as them |
| `103_agent_briefs.sql` | `agent_briefs` (project, `version` unique per project, Markdown `content` up to 20 000 characters, `approved_by`, `approved_at`): the approved versions of a project's agent brief. SELECT for project members; written only by `public.save_agent_brief` (owner/admin, next version number under a lock on the project row). Rows are never updated - a version can be reproduced from its number. `test:db` section 88. | Agents read a short brief people approved (purpose, stack, conventions, constraints, allowed actions) via `GET /api/v1/projects/{id}/brief` and the `get_agent_brief` MCP tool |
| `105_whiteboards.sql` | Whiteboard module: `whiteboards` (project, name) and `whiteboard_elements` (board, type, position, size, `content` jsonb). Its single member-only policy per table is replaced by 107. | The project's whiteboard |
| `106_whiteboard_edges.sql` | `whiteboard_edges` (project, `board_id` as text holding the board's id, source/target elements `ON DELETE CASCADE`, label, type). Policies replaced by 107. | Arrows between whiteboard notes |
| `107_whiteboard_access.sql` | Grants for the three whiteboard tables (105/106 had none, so self-hosted Postgres refused every query). Policies like the rest of the schema: read with `private.project_access`; write notes, arrows and boards as owner/admin/developer; delete a board as owner/admin. An arrow's ends must be elements of its own board, in its own project. `test:db` section 90. | Viewers and testers only look at the board; an arrow can't point into another project |
| `108_platform_admin_schema.sql` | Adds platform role grants, session records and audit events. Requires a verified user UUID for the explicit initial grant. Revokes inherited Data API grants and enables RLS. The service role may read grants, manage session timestamps and append audit events. | Foundation for later admin authorization. Applying the migration grants no user access. Verify with `tests/platform-admin-schema.sql` on a disposable database. |
| `109_platform_admin_auth_session.sql` | Service-role-only checks for a live Supabase Auth session and a matching admin session. A check can update activity only while both sessions and the grant are active and the admin session is within its lifetime. | Admin SSO/MFA with server-side idle expiry and revocation. Direct Postgres returns false when `auth.sessions` is absent. |
| `110_platform_admin_pii_reveal.sql` | Service-role-only profile disclosure with an atomic audit insert and a shared limit of 10 requests per administrator in a rolling minute. | Apply before enabling the admin profile reveal action. |
| `111_platform_admin_directory.sql` | Adds indexed directory lookups and a service-role-only search function that returns masked profile rows. | Apply before deploying the admin directory. |
| `112_platform_admin_diagnostics.sql` | Stores actor-bound, 15-minute support previews with server-only access. | Apply before enabling account diagnostics. |
| `113_platform_stripe_invoices.sql` | Stores one Stripe snapshot per invoice, including its latest payment failure and optional card last four. The service-only upsert protects newer state against late writes. | Apply before subscribing the webhook to invoice events. |
| `114_platform_stripe_payment_history.sql` | Stores redacted Stripe invoice payment history and updates it in the same transaction as the invoice snapshot. | Required for invoice payments and historical import. |
| `115_platform_admin_usage_snapshots.sql` | Stores nightly counts of unique accounts with logged activity over 1, 7 and 30 completed UTC days. | Apply before enabling `/api/cron/admin-usage`. Use the existing `CRON_SECRET` bearer authentication. |

## The compatibility layer runs before all of this

`src/db/bootstrap/000_auth_compat.sql` is not a migration and is not listed
above. It recreates what Supabase provides for free - the `auth` schema,
`auth.users`, `auth.uid()`, and the `anon` / `authenticated` / `service_role`
roles - so that the 70 RLS policies work unchanged on a plain PostgreSQL.

It has to come first, because `000` declares a foreign key to `auth.users` and
`001` grants to `authenticated` 97 times.

The runner applies it only when `auth.uid()` is missing from the database. On
Supabase it exists, so the file is never even read and a managed install cannot
be altered by this path.

Verify the whole chain against a real PostgreSQL, without Docker or a server:

```bash
npm run test:db
```

## Why 009 exists

Creating an organization or a project failed with:

```
new row violates row-level security policy for table "organizations"
```

PostgreSQL applies the `SELECT` policy to the row returned by `RETURNING`, and
`.select()` in supabase-js *is* `RETURNING`. The order is:

1. `BEFORE` trigger sets `created_by`
2. row is inserted
3. `WITH CHECK` of the INSERT policy - passes
4. `USING` of the SELECT policy, for RETURNING - **rejects**
5. `AFTER` trigger creates the owner membership

At step 4 the membership does not exist yet, so `is_org_member()` is false. The
row was written correctly and then rolled back on the way out, which is why the
table looked fine afterwards and the bug was easy to misattribute.

Only `organizations` and `projects` are affected - their SELECT policy asks
about their own `id`. Child tables ask about `project_id` of a parent that is
already visible, and were verified to be unaffected.

009 lets the creator see what they just created. The trade-off is deliberate
and documented in the file: the clause does not expire, so someone later removed
from an organization keeps read access to that one row.

## Drift

`000` closed the "no baseline" gap, but one lesson stands: the live database
once contained `private.set_organization_creator()` which appeared in no
migration file at all. 005 brought it into the repo. Re-run this after any
manual change made directly in the SQL editor:

```sql
SELECT p.proname, pg_get_functiondef(p.oid)
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'private' ORDER BY p.proname;
```

### `current_user` is not the caller

Inside a `SECURITY DEFINER` function `current_user` is the **function owner**,
so `current_user = 'service_role'` is never true. 001 uses that comparison three
times; there it is dead code rather than a bug, because each use is ANDed with
`auth.uid() IS NOT NULL`, which is already false for a service-role request.
Use `private.is_service_role()` (006) for any new check that needs to branch on
the caller's role.

### Trigger timing matters here

`on_organization_created` and `on_project_created` are **AFTER INSERT**
triggers. Assigning `NEW.<column>` inside them does nothing to the stored row.
Both `handle_new_organization()` and `handle_new_project()` contain such an
assignment, which is why ownership columns need `BEFORE` triggers (004, 005) or
a column `DEFAULT` to actually persist.

## Note on 002 and 004

002 added `projects.slug` as `NOT NULL` **with no default**, which breaks every
existing project-creation path. 004 fixes that with a trigger and must be run
alongside it. The application also computes a slug itself
(`uniqueSlug` in `src/lib/slug.ts`), so creation works either way - but run 004
so that scripts and SQL-editor inserts cannot hit the same wall.

The application tolerates both the old and the new task status vocabulary at
read time (`normalizeTaskStatus` in `src/lib/work/task-board.ts`), so the Work
board renders correctly before and after 002.

## Optional agent registration (085)

Migration `085_agent_claims.sql` adds optional human-approved agent registration:
service-only RLS tables, atomic consent/issuance functions and a secret-free
audit log. Apply it before configuring `AGENT_AUTH_PRIVATE_KEY`; otherwise this
profile stays disabled. See [agent-claims.md](../../../docs/agent-claims.md) for
staging verification, configuration, expiry and revocation behavior.

## Task edit revisions (086)

`086_task_edit_revision.sql` adds an integer task revision and a trigger that
advances it on every update. Apply it before deploying the full task edit UI
that uses conditional saves. Older partial-update clients remain compatible;
the new UI fails closed if the revision is unavailable. Keep the additive
column/trigger when rolling back application code. See
[task-editing-onboarding-2026-10-25.md](../../../docs/release/task-editing-onboarding-2026-10-25.md)
for verification and the remaining onboarding gates.

## Note on 003

Until this is applied, every query that joins `profiles` returns null for other
users. The UI degrades to "Unknown member" rather than dropping the row, but
member names will not appear.


## Search quality counters (104)

`104_search_quality_counters.sql` adds global daily counts of command-palette
search outcomes and result selections. Rows contain only UTC day, fixed event
name and count. Only `service_role` can access the table or increment RPC;
`/api/search-metrics` first checks the signed-in session and canonical `APP_URL`
origin. `/admin/search` requires the existing instance-admin allowlist.

Apply with the usual migration runner before enabling counters. Until then,
search still works, telemetry fails quietly and the admin page reports that
counters are unavailable. No migration is applied to hosted databases by tests.
The RPC prunes dates older than 56 days on the next accepted event.

## Plan features match the app (119)

`119_plan_features_match_app.sql` only updates rows in `public.plans`. AI
(API, MCP) and GitHub are on every plan, as the app never gated them; team
roles exist in every organization; advanced analytics and organization audit
logs are switched off until they are built. Paid plans differ by limits and
support. Apply with the usual runner; until then the pricing page keeps
listing the old flags.

## Safe task import undo (120)

`120_safe_task_import_undo.sql` adds a service-only operation for undoing a
verified import. It checks project membership, locks the candidate tasks, and
preserves tasks with edits or dependent work. Apply before releasing the app
that calls it. If the function is missing, the new undo reports an error and
leaves tasks intact.

## Memory review queue (121)

`121_memory_needs_review.sql` adds `project_memory.needs_review`: set by the
server when an app (API, MCP, built-in assistant) creates or changes an entry,
cleared when a person accepts it from the Memory page's review queue. Existing
unverified AI insights start in the queue. Apply it **before** deploying the
code that writes the column - API/MCP memory writes fail until it exists.

## Free cloud storage (122)

`122_free_cloud_storage.sql` sets the Free plan's file storage to 50 MB per
organization (was 500 MB): Guidon Cloud is free-only and keeps its storage
costs near zero, while self-hosted installs have no limits. Existing files are
kept; only new uploads past the limit are refused. Paid plan rows stay for
organizations set up manually in the admin panel.

## Project report (123)

`123_project_report.sql` adds `project_report(project_id, weeks)`, a
`SECURITY INVOKER` function that returns the project overview's report as
JSON: open, overdue and unassigned task counts, tasks finished per week
(Monday-based UTC weeks, 1-26, default 8) and workload per person (open,
overdue, finished in 30 days). Top-level tasks only, like the overview's
counters. RLS decides what the caller sees; there are no new tables or
policies. The page leaves the report out until the function exists.


## One stored file, one row (124)

`124_storage_path_no_alias.sql` adds a `SECURITY DEFINER` trigger on
`task_attachments`, `project_files` and `project_references`: a new row can't
use a `storage_path` that another row in any of the three already has. 077
kept paths inside the row's project, but two rows could still point at the
same object, so a tester could add an attachment or reference aliasing
another member's file and delete their own row - the app then removed the
other file with the service role. Uploads always create a new path, so normal
writes are unaffected; existing rows are left as they are. Adds an index on
`storage_path` in each table for the check. No new policies or grants.

## Prevent duplicate Stripe Checkout sessions (125)

`125_stripe_checkout_claims.sql` adds an expiring, service-role-only claim per
organization. The billing action reserves a claim before creating a Checkout
Session and supplies a random Stripe idempotency key. It binds the claim to the
session, then releases it only when the matching subscription is established
or the session expires. This serializes concurrent checkout attempts and
prevents retries from creating duplicate active subscriptions. Apply this
migration before deploying the billing action and subscribe the existing Stripe
webhook endpoint to `checkout.session.expired`.

## Guidon Desktop sign-in (126)

`126_desktop_login.sql` adds `mobile_auth_codes.client` (`mobile` by default,
or `desktop`). Guidon Desktop's local server signs in to a cloud or self-hosted
Guidon through `/auth/desktop-login`, which issues the same one-time PKCE code
as the mobile app's page but marks it `desktop`. Trading it at
`POST /api/v1/auth/mobile/token` gives a "Guidon Desktop" key, which has the
human-client scopes the desktop needs to sync a project. Only the mobile app's
key may delete the account. No new grants; the table stays service-role only.


## Whiteboard rows keep `updated_at` current (127)

`127_whiteboard_updated_at.sql` adds the usual `BEFORE UPDATE` trigger
(`private.update_updated_at_column()`) to `whiteboards`, `whiteboard_elements`
and `whiteboard_edges`, which had none, so a moved or edited note kept its
first `updated_at`. Guidon Desktop's project copy (`lib/desktop-sync`) reads
changed rows by `updated_at`. No new policies or grants.

## Live agents and their messages (128)

`128_live_agents.sql` is for several people's agents working on one project at
once. `agent_presence` holds one `UNLOGGED` row per API key saying which task
(or project) its latest call touched; `apiRoute` writes it through
`public.touch_agent_presence()` (service role only), project members read it
and see the agent as a cursor on the task. `agent_messages` are messages to
everyone's agents or to one member (`recipient_id`): members read them, owners
to testers write them as themselves, the sender or an owner/admin deletes them.
`agent_message_reads` says how far each app has read, by the app's name rather
than its key (OAuth keys change every hour); everyone sees it, each person
writes their own. `touch_agent_presence()` also returns how many messages wait.

## Agents asking to set things up (129)

`129_agent_setup_requests.sql`: an agent asks its own person to create or
change a project or an organization. The request belongs to that person
(`user_id`), not to a project: only they read and decide it (own-row RLS). A
decision takes a pending, unexpired row (`status`), then writes `result`
once; the payload can't be changed after it was sent. The app runs an
approved request as the person - same RLS and plan limits as the dialogs.

## One plan for a whole project (130)

`130_organize_project_plan.sql`: lets a setup request (129) carry
`organize_project`, a plan of up to 100 changes across the project (payload up
to 256 KB instead of 16 KB), and grants `UPDATE (name, category)` on
`project_files` back to `authenticated` - 017 had revoked it as unused; the
`project_files_update` policy keeps it to owners and admins.

## Two-step sign-in (131)

`131_two_factor.sql`: `two_factor` (server only) holds the hash of a person's
recovery code and, self-hosted, their authenticator secret, encrypted. On
Supabase the factor itself is Supabase Auth's; `require_second_factor()` runs
before every Data API request (`pgrst.db_pre_request` on `authenticator`) and
refuses a session whose person has two-step sign-in on but hasn't entered the
code. `test:db` section 96.

`132_restore_project_update_grants.sql`: grants `authenticated` UPDATE on every
editable `projects` column again. Older migrations revoke first and grant a
shorter list, so one of them run again by hand left settings that couldn't be
saved. `test:db` section 97.
