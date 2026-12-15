# Guidon Desktop offline (local-first with cloud sync)

Status: phase 1 (local runtime) built; phases 2-4 to come.

Goal: Guidon Desktop works fully without a connection for everything that can work
offline, still works against the cloud when online, and pushes changes made offline
to the cloud once the connection is back.

## What the prototype proved

The riskiest assumption was "the whole app can run on an embedded database". It can:

- `@electric-sql/pglite` 0.6.3 (Postgres compiled to WASM, in-process, no server)
  with the `pgcrypto` contrib extension applies **all** migrations
  (`scripts/migrate.mjs`, bootstrap `000_auth_compat.sql` included) unchanged.
- `@electric-sql/pglite-socket` serves it over the Postgres wire protocol, so the
  unchanged app connects through `DATABASE_URL` like any self-hosted install.
- With `npm run start` on top: `/api/health` is ok, sign-up (local auth), onboarding,
  project creation and task creation all work, and the task is still there after
  the database process restarts.

Findings to carry into the real build:

- pglite-socket defaults to `maxConnections: 1`; the app opens more than one
  connection (several bundles each hold a pool), and the extra one is cut with
  "Connection terminated unexpectedly". Use `maxConnections: 20`.
- PGlite has one backend. pglite-socket keeps a transaction's queries on the
  connection that opened it (`isInTransaction()` + handler id), so `withUser`'s
  `SET LOCAL ROLE` / `set_config(..., true)` stay isolated. Anything that sets
  **session-level** state (non-`LOCAL` `SET`) would leak between connections:
  never add that.
- An empty data directory is ~61 MB (the base cluster). The Next standalone build
  is ~111 MB before compression.

## Architecture

### 1. Local runtime (desktop)

Tauri (`desktop/src-tauri/src/local.rs`) starts a sidecar: a bundled Node binary
(`guidon-node`) running a small launcher (`desktop/local-server/launch.mjs`) that

1. opens PGlite in the app data directory (`local/db`) and serves it on a free
   localhost port,
2. runs `scripts/migrate.mjs` against it (fast no-op when current),
3. starts `.next/standalone/server.js` on `127.0.0.1:47803` (another free port if
   that one is taken) with `DATABASE_URL` pointing at it, local storage
   (`local/storage`), local auth, a per-install `AUTH_SECRET` (`local/auth-secret`,
   created on first run, next to the data it protects) and `GUIDON_DESKTOP_LOCAL=1`,
4. prints `GUIDON_LOCAL_READY <url>` once `/api/health` answers, and closes the
   database and exits when its stdin closes (Desktop quitting or crashing).

A fresh install is ready in about 4 seconds. The webview loads that URL. With
`GUIDON_DESKTOP_LOCAL` set, `src/proxy.ts` refuses any request whose `Host` isn't
`APP_URL`'s, so a web page that rebinds its domain to 127.0.0.1 gets nothing.

Settings has "Run Guidon on this computer" (only in builds that carry the server);
switching restarts the app. Off by default until sync exists, so an existing user
doesn't suddenly see an empty Guidon. `desktop/local-server/bundle.mjs` assembles the
server, and the release workflow merges `tauri.local-server.conf.json` to ship it.

### 2. Identity

- **Local only:** first launch creates a local account, works forever offline.
- **Linked to the cloud:** the user signs in once while online through the existing
  mobile PKCE flow (`src/lib/auth/mobile-login-core.ts`). The local profile is
  created with the **same user id** as the cloud account, so every synced row's
  `created_by`/assignee ids mean the same thing on both sides and RLS policies
  apply unchanged locally.
- A local-only account can be linked later: its projects are uploaded as new
  cloud projects on the first sync.

### 3. Sync

The cloud is the source of truth. The local database is a replica of the projects
the user chose to keep offline. Every primary key is already a client-generatable
UUID and task references (`guidon#xxxx`) are id prefixes, so rows created offline
need no renumbering.

**Pull (cloud -> desktop).** A new migration adds `sync_changes`
(`id bigserial`, `project_id`, `table_name`, `row_id`, `op`, `changed_at`), fed by
`AFTER` triggers on the synced tables. `GET /api/v1/sync/changes?project_id=&since=`
returns the current rows (read through `withUser`, so RLS decides what comes back)
plus tombstones for deletes, with a cursor. The first sync of a project is a
snapshot.

**Push (desktop -> cloud).** Local triggers on the same tables write a local-only
`sync_outbox` (mutation id, table, row id, changed fields, base `revision`,
timestamp). The triggers skip rows written by the puller (guarded by a
transaction-local `guidon.sync_apply` setting). A pusher sends outbox batches to
`POST /api/v1/sync/push` with the mutation id as the `Idempotency-Key`; the server
applies each one through the normal permission checks and RLS, as the signed-in
user. Plan limits, permissions and validation are therefore enforced by the
cloud exactly as for the web app.

**Conflicts.** Field-level: a field changed only on one side wins without a
question. A field changed on both sides since the base `revision`
(`086_task_edit_revision.sql`) takes the later edit, and the overwritten value is
recorded as an app change (`src/lib/work/app-changes-core.ts`) so it is visible
and undoable instead of silently lost. Deletes win over edits. Rejected mutations
(no permission, plan limit, row deleted) are shown in a "Sync issues" list with
the local value kept.

**Versioning.** Push/pull carry a sync protocol version and the schema migration
number. A Desktop older than the cloud schema keeps working offline and asks for
an update before syncing.

### 4. What stays online-only

AI chat and insights, GitHub, webhooks, Discord, billing, invitations and email,
the module marketplace. In the local runtime these show "Needs a connection"
instead of failing; they run against the cloud as before when Desktop is pointed
at it.

## Phases

1. **Local runtime.** Sidecar + launcher + Tauri wiring + installer changes in
   `desktop-release.yml`. Result: Desktop works fully offline as a local-only Guidon.
   Online-only features are gated.
2. **Cloud link + pull.** PKCE sign-in from Desktop, `sync_changes` migration and
   endpoint, snapshot + incremental pull of chosen projects (read-only replica).
3. **Push + conflicts** for tasks, subtasks, comments, labels, columns.
4. **Everything else:** decisions, knowledge, roadmap, memory, whiteboard,
   then file attachments (metadata first, blobs uploaded in the background).

Each phase ships on its own and is useful on its own.

## Costs and risks

- Installer grows by about 85 MB compressed (Node ~120 MB and the server ~160 MB
  uncompressed, of which the module editor's Monaco is 47 MB). Source maps and
  sharp builds for other platforms are already pruned.
- PGlite is single-threaded: fine for one person's projects, not a server. Keep
  heavy queries (search, reports) measured on a large seeded project.
- Two copies of the schema must stay compatible; the sync protocol version is the
  guard. Every new synced table needs its triggers in both directions and a
  `test:db` case.
