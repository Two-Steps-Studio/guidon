# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

## Commands

```bash
npm install
cp .env.example .env.local   # fill in NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, AUTH_SECRET
npm run dev                  # dev server on :5803 (webpack, not Turbopack - see next.config.ts for why)
npm run build                # production build
npm run start                # start the production server (after build)
npm run lint                 # ESLint (flat config, eslint.config.mjs)
npx tsc --noEmit              # type-check without emitting

npm run migrate               # apply pending DB migrations (requires DATABASE_URL)
npm run migrate:status        # list applied/pending migrations, changes nothing
node scripts/migrate.mjs --dry-run   # show what would run, changes nothing

npm run test:db               # migration chain + RLS-compatibility layer + data-client SQL against PGlite (real Postgres, no Docker/Supabase)
npm run test:desktop-sync      # Guidon Desktop copying cloud projects: cloud payload under RLS, full/incremental apply, deletes, refused payloads, forgetting a project (src/lib/desktop-sync/), two PGlite databases
npm run test:ai                # AI provider factory's env-resolution logic + "learn from finished tasks" parsing (src/lib/ai/task-learning-core.ts) + "Sign in with ChatGPT" on Guidon Desktop against a fake OpenAI (src/lib/ai/chatgpt/), no live API key needed
npm run test:auth              # local-auth compatibility tests + self-hosted OAuth/OIDC sign-in (src/lib/auth/oauth-local-core.ts) + two-step sign-in codes and recovery code (src/lib/auth/totp-core.ts) + mobile app PKCE sign-in (src/lib/auth/mobile-login-core.ts) + Guidon as an OAuth 2.1 server for MCP clients: redirect URIs, DCR/metadata documents, scopes, resource, metadata, auth.md (src/lib/oauth/oauth-core.ts) + account deletion plan and confirmation (src/lib/account/account-deletion-core.ts)
npm run test:limits            # plan/limits logic tests
npm run test:reports           # in-game report validation (src/lib/api/game-report.ts)
npm run test:github            # GitHub commit/PR -> task rules (src/lib/github/task-refs.ts)
npm run test:webhooks          # organization webhook URL rules, private-address block list, signature (src/lib/webhooks/security.ts), delivery retry schedule (src/lib/webhooks/retry.ts); Web Bot Auth request signing + key directory (src/lib/web-bot-auth.ts)
npm run test:agent-web         # real 404s for unknown paths, Accept: text/markdown negotiation, llms.txt (src/lib/agent-web.ts); discovery documents, MCP manifest, A2A docs agent (src/lib/{agent-discovery,a2a-core}.ts)
npm run test:labels            # label starter sets complete in every locale, project templates consistent (src/lib/work/{label-presets,project-modules}.ts), every Server Action error passed through tr() translated in every locale (src/i18n/server-errors/)
npm run test:import            # task import from CSV/JSON/Trello exports: parsing, dates, status/priority/assignee matching (src/lib/work/task-import.ts)
npm run test:recurrence        # recurring tasks: next due dates (weekly/monthly/every N days, month ends, late completion), checklist reset (src/lib/work/recurrence-core.ts)
npm run test:api               # what every /api/v1 response shares: error codes/hints, RateLimit headers, Idempotency-Key rules, list cursors; POST /api/v1/batch parsing and routing (src/lib/api/{api-route-core,batch-core}.ts)
npm run test:billing           # billing rules: weekly/monthly/yearly intervals, once-per-organization trial, grace period after a failed payment (src/lib/billing/billing-core.ts); Stripe webhook flow: duplicates, out-of-order delivery, retry after a failure, no plan without payment, signatures offline (src/lib/billing/stripe-webhook-core.ts)
npm run test:context           # Context Engine package for agents: token budget over the whole document, ranking/relevance, freshness, secret redaction, untrusted-text neutralization and instruction flagging (src/lib/context/context-pack-core.ts, docs/context-api.md)
npm run test:search            # task search ranking: diacritics, task ids/guidon#refs, typos, ordering, 30 realistic queries over 1200 tasks with the wanted one in the top 5 (src/lib/search/task-search-core.ts)
npm run test:cleanup            # project cleanup review for AI: which titles count as duplicates and which twin is kept, stale/overdue/unassigned lists (src/lib/work/task-cleanup-core.ts)
npm run test:whiteboard          # where the whiteboard writes tasks: headings, columns, later tasks, moved headings (src/lib/work/board-task-layout-core.ts)
npm run test:download           # which Guidon Desktop installers /download offers from the GitHub releases (src/lib/desktop/desktop-release-core.ts)
npm run test:markdown           # task descriptions as markdown: raw HTML and script URLs never become markup, external links open safely, lists/checklists/code blocks (src/components/files/markdown-preview.tsx)
npm run test:app-changes       # what an app (API key/MCP/GitHub) changed on a task and undoing it: diffs, stored rows, undo that never overwrites a later edit (src/lib/work/app-changes-core.ts); agents asking for approval: request bodies, expiry, inbox order (src/lib/work/agent-approvals-core.ts); agents asking to create/set up projects and organizations (src/lib/work/setup-requests-core.ts); the morning review's cards (src/lib/work/morning-review-core.ts); tidying a whole project: plan parsing, what would really change, inventory (src/lib/work/organize-core.ts)
npm run test:s3                # S3 request signing (src/lib/storage/s3-sigv4.ts) against AWS's published SigV4 examples, offline
npm run test:csp               # Content-Security-Policy: pages allow scripts only by per-request nonce (src/proxy.ts) or the module sandbox hash, never 'unsafe-inline'; the hash stays in step with the sandbox frame (src/lib/csp.ts); drawing rate of the decorative backgrounds (src/lib/ambient-frame.ts)

cd desktop/src-tauri && cargo test --lib   # Guidon Desktop (Tauri): plugin installer paths/zip-slip, tasks URL; CI: .github/workflows/desktop-ci.yml
```

Guidon Desktop releases are built by `.github/workflows/desktop-release.yml` from a `desktop-v<version>` tag - see `desktop/RELEASING.md`.

`test:db`/`test:ai`/`test:auth`/`test:limits`/`test:reports`/`test:github`/`test:webhooks`/`test:agent-web`/`test:labels`/`test:import`/`test:recurrence`/`test:billing`/`test:api`/`test:context`/`test:search`/`test:app-changes` are plain Node scripts (`tests/db/compat.test.mjs`, etc.), not a test framework - there is no `--grep`/name filter; each run always executes the whole file. `test:db` is the primary regression safety net for anything schema- or RLS-adjacent (migrations, RLS policies, any Server Action that reads/writes through `withUser`) - run it after touching `src/db/migrations/**` or any permission-checking code, and expect the pass count printed at the end (currently 968) to stay the same or grow, never shrink.

There is no component/unit test runner (no Jest/Vitest/RTL) - UI changes are verified via `tsc` + `lint` + `build` plus a manual/browser pass, not automated tests.

## Code quality skills (owner's rule: use them for any code)

- **Writing or changing code:** work in `ponytail` mode (`.claude/skills/ponytail/SKILL.md`): the smallest change that fully solves the task. For `.ts`/`.tsx`, also follow `.claude/skills/typescript-best-practices/SKILL.md`.
- **Before a commit you push:**
  - Review your own diff against `.claude/skills/thermo-nuclear-code-quality-review/SKILL.md` (structure, files over 1000 lines, ad-hoc branches, wrong layer).
  - Also review it against `.claude/skills/ponytail-review/SKILL.md` (correctness, security, load, tests).
  - Fix what they find before pushing.
- **Other pstack skills** (`.claude/skills/`, `principle-*`, `blast-radius`, `interrogate`, `tdd`, ...) are invoked by the user with `/name`. Agents may read and apply a SKILL.md directly when it fits the task.
- **Sources and licenses:** `.claude/skills/THIRD_PARTY.md`.

## Architecture

### Dual-mode data layer - the one thing that touches almost every Server Action

Guidon runs against either a self-hosted Postgres or Supabase, decided once per request by `hasDirectDatabase()` (`src/lib/db/pool.ts`, true iff `DATABASE_URL` is set). Nearly every `actions.ts` file under `src/app/**` branches on it:

- **Self-hosted**: `withUser(userId, fn)` (`src/lib/db/session.ts`) runs `fn` inside a transaction with `SET LOCAL ROLE authenticated` + `set_config('request.jwt.claims', ...)` set to the caller's identity, so the same RLS policies that gate Supabase's PostgREST layer apply identically to a raw `pg` query here. Plain SQL, parameterized.
- **Hosted**: `createClient()` (RLS-enforced, cookie-scoped) or, rarely and deliberately, `createServiceClient()` (bypasses RLS - used only where the code comment says why, e.g. secrets access via a `SECURITY DEFINER` RPC).

**Prefer the data client for new code**: `dataClient(userId)` (`src/lib/data-client/`) exposes the supabase-js query-builder subset (`from/select/insert/update/delete/eq/in/is/like/order/limit/single/maybeSingle`) plus `count()`, `rpc`/`rpcRows` for `public` functions, `upsertRow` (update-then-insert - never `ON CONFLICT DO UPDATE`/supabase-js `.upsert()` on a table with encrypted secret columns: `EXCLUDED.<col>` needs a SELECT grant those columns deliberately lack), and `serviceDataClient()` for the rare RLS-bypassing call (withServiceRole / createServiceClient, comment at the call site says why) and runs it in either mode - compiled to one parameterized statement under `withUser` when self-hosted (`sql.ts`, tested against the real schema + RLS in `test:db` section 37), replayed onto the RLS-scoped supabase client otherwise (pass `{ supabase: () => getApiUserClient(userId) }` from API-key routes). One code path per action instead of two hand-synced ones. It deliberately doesn't cover PostgREST embeds (joins) or multi-statement work that must be atomic (each awaited query is its own transaction when self-hosted) - write those per mode as before, with a comment saying why (see `removeMember` in `projects/[id]/members/actions.ts`). Migrated so far: `work/actions` (task create/update/move/subtask/delete), `organizations/[id]/members` and `organizations/[id]/actions` (create project, avatar), `lib/data/notifications` + `app/actions/notifications`, `lib/data/organization-webhooks`, `lib/data/admin` + `admin/organizations/actions` (service client), `lib/data/discord-integration` (all but the transactional guild link), `lib/data/github-connection`, `lib/data/organization-ai-settings`, the plan-limit counts in `lib/limits`, `references`, `work/attachments-actions`, `members` (add/change role), `decisions`, `knowledge`, `roadmap`, `technology`, `context` (relations), `memory`, `work/{comments,relations,attempts}-actions`, `files`, `profile/api-keys-actions`, and the `/api/v1` task/comment/attempts/project-tasks routes (via `apiDataClient` in `src/lib/api/api-data-client.ts`) - use any of them as the reference shape.

Anything still written per mode needs both branches, and both must enforce the same thing. When it's not obvious which mode is active in a given environment, `.env`/`.env.local` presence of `DATABASE_URL` is the tell (this repo's dev setup in some environments has neither DB URL and instead a Supabase project - check before assuming).

### RLS is the actual authorization boundary, not the app-level checks

`src/db/migrations/*.sql` defines 70+ RLS policies - that's the real access-control boundary. The permission helpers in `src/lib/data/{project-access,org-access,admin-access}.ts` (`canWriteProject`, `canManageProject`, etc.) exist for fast/readable rejection and better error messages, but are a second, looser layer on top of RLS, not a replacement for it. Two consequences that matter when reading or writing this code:

- An app-level permission check that looks "too loose" (e.g. missing a same-project cross-check on a foreign id) is often fine *by design* - RLS independently re-derives the real owning row/project via a subquery or trigger-set column and blocks it there. Read the actual RLS policy SQL for the table before concluding an app-level omission is a real bug.
- **A real, recurring bug class in this codebase**: a DELETE/UPDATE scoped only by a row's own `id` (not also by `project_id`), with no rowcount/`RETURNING` check afterward. If RLS silently blocks the write (policy doesn't match) or the `id` belongs to a different project entirely, Postgres returns success with zero rows affected - the action returns `{ error: null }`, the UI treats it as done, and (worse) an activity-log entry gets written for something that never happened. The fix, applied throughout `src/app/**/actions.ts`, is: scope every mutation by `id AND project_id`, and check `result.rows.length`/`.select().length` before treating it as success.

### Task/board vocabulary

`TaskStatus` (`src/types/task.ts`): `backlog | todo | in_progress | ai_working | review | done`. Board columns are project-configurable (migration 020) - `src/lib/work/task-board.ts`'s `BOARD_COLUMNS` is the default set; a resolved `columns` prop threads through the work UI so a hidden/relabeled column stays consistent everywhere it's rendered. Subtasks (migration 010) are plain rows in `tasks` with `parent_task_id` set - they carry the same full `TaskStatus`, not a separate boolean, and go through the same `createSubtask`/`updateTask`/`deleteTask` actions as top-level tasks.

### Storage

`StorageProvider` (`src/lib/storage/provider.ts`) abstracts Supabase Storage, a local-filesystem provider (`src/lib/storage/providers/local.ts`) and any S3-compatible store (`providers/s3.ts`, SigV4 in `s3-sigv4.ts`); local and S3 objects are served through `/api/storage` with HMAC-signed URLs. Inline (non-download) serving is gated by a small, deliberate extension allowlist (`SAFE_INLINE_EXTENSION_TO_MIME` in `src/lib/storage/storage-constants.ts`) - raster images and PDF only. SVG is excluded on purpose (it can carry `<script>`); this is independent of public/private - the signature/RLS governs *authorization*, the extension whitelist governs whether an already-authorized response is safe to render directly rather than force-download.

### AI

`src/lib/ai/` is a pluggable `AIProvider` abstraction (six backends, including `ollama` for self-hosted). It's wired into real features, not just scaffolding: task chat (`src/app/projects/[id]/work/ai-chat-actions.ts`) and project-memory insight generation (`src/app/projects/[id]/memory/generate-insight-button.tsx`, `.../memory/actions.ts`). Rate limiting for both is an in-memory sliding window (`src/lib/ai/rate-limit-window.ts`) shared by `chat-rate-limit.ts`/`insight-rate-limit.ts` - an accepted per-process/non-distributed tradeoff for the current single-container deployment shape, not an oversight.

### Auth & access resolution

Supabase Auth (email/password, optional Google/Discord OAuth). Per-request identity/role resolution lives in `src/lib/data/`: `current-user.ts` → `org-access.ts` (organization role) → `project-access.ts` (project role, derived from org membership + `project_members`). `src/proxy.ts` is Next's middleware (renamed upstream in this Next.js version - see `AGENTS.md`) and gates which routes require a session; machine-consumed routes (`/robots.txt`, `/sitemap.xml`, `/api/health`) must stay in its public-route allowlist or they silently redirect to login and break crawlability.

### Project structure

See `README.md`'s "Project structure" tree for the directory layout - it stays accurate at the file/folder level. Not accurate in that same README: the "self-hosted Postgres isn't used by the running app yet" and "AI abstraction not yet called by any feature" claims are stale - both are actively used as described above (confirmed via `hasDirectDatabase()` call sites across 47 files under `src/app/**`, and the AI call sites listed above).

### Migrations

`src/db/migrations/000_baseline_schema.sql` through the current numbered file, applied in order by `scripts/migrate.mjs`, each recorded with a checksum in `guidon_migrations` (a changed already-applied file is a hard error, never a silent skip). `src/db/migrations/README.md` is the authoritative per-migration reference - check it before assuming a table/column/policy's shape from memory. `src/db/bootstrap/000_auth_compat.sql` recreates `auth.uid()`/`auth.users`/roles on plain PostgreSQL so the same RLS policies work outside Supabase.
