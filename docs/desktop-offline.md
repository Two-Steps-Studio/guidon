# Guidon Desktop offline (local-first with cloud sync)

Status: phases 1-3 built (local runtime, cloud link + pull, push + conflicts);
phase 4 built (decisions, knowledge, memory, roadmap, technology, whiteboard,
task attachments, project files and moodboard images).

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

**Going offline and back by itself** (`desktop/src-tauri/src/connectivity.rs`).
In builds that carry the server it always starts in the background, while the
windows show the server from Settings. Desktop asks that server for its static
`/favicon.ico` (CDN-served on Guidon Cloud, so no server work) every 10 seconds; after two misses the main and Tasks windows move to the same
page on the local copy, and after two answers the local copy sends what changed
offline (`POST /api/desktop/sync`, local server only) and the windows move back.
Started without a connection, the window opens on the local copy directly. Once
per install, while online and not yet linked, Desktop offers to set this up:
one confirmation in the person's cloud account links the local copy, and from
then on **every** cloud project is kept (`keepNewProjects`), except ones the
person removes on `/desktop/cloud` (`guidon_desktop.skipped_projects`). The app
menu's "Work Offline..." opens the same page later. Settings has "Always use
the copy on this computer" to stay on it even online; switching restarts the app. `desktop/local-server/bundle.mjs` assembles the
server, and the release workflow merges `tauri.local-server.conf.json` to ship it.

### 2. Identity

- **Local only:** first launch creates a local account, works forever offline.
- **Linked to the cloud** (built): "Connect to Guidon Cloud" on `/desktop/cloud`,
  or "Sign in with your Guidon Cloud account" on the local login page, runs the
  mobile PKCE flow extended for Desktop: the local server (`src/app/auth/cloud`)
  sends the window to the cloud's `/auth/desktop-login`, which hands a one-time
  code back to `http://127.0.0.1:<port>/auth/cloud/callback` only
  (`desktopCallback`). The code becomes a human key named "Guidon Desktop"
  (migration 126 records which app asked). OAuth tokens are not used: they are
  agent-tier, and `agentGate` would refuse them on human-only routes.
- The local account takes the **same user id** as the cloud account, so copied
  rows (assignee, author, membership) mean the same person and RLS applies
  unchanged. A local account made before linking keeps its projects: the cloud
  identity joins its organizations and projects with the same roles.
- The linked person has no local password, so the local server's session lasts a
  year instead of 30 days (`session-cookie.ts`); online, the cloud sign-in works
  again at any time. shortcut: a local password for the linked account would
  remove the yearly expiry; add it if anyone stays offline that long.

### 3. Sync

The cloud is the source of truth. The local database is a replica of the projects
the user chose to keep offline. Every primary key is already a client-generatable
UUID and task references (`guidon#xxxx`) are id prefixes, so rows created offline
need no renumbering.

**Pull (cloud -> desktop)** (built; migration 127 gives whiteboard rows a current `updated_at`).
`GET /api/v1/sync/projects/<id>?since=` (`src/lib/desktop-sync/sync-source.ts`)
reads one project through the caller's RLS: tables with an `updated_at` or
`created_at` send rows changed since `since` plus every key (so deletes show up
as missing keys); small tables (project, members, columns, priorities, labels)
are sent whole. The desktop asks with its last `now` minus 10 minutes of overlap
and takes a full copy once a day. It validates the payload
(`src/lib/desktop-sync/sync-tables.ts`) and applies it in one transaction with
`session_replication_role = replica` (`apply.ts`), which skips local triggers
and foreign keys, and will keep pulled writes out of the push outbox. A 404
means the project is gone or no longer shared: the local copy is removed. The
local server pulls every 5 minutes (`desktop.ts`, started from
`instrumentation.ts`); its bookkeeping lives in the desktop-only schema
`guidon_desktop` (`src/db/desktop`, run by `launch.mjs` after the migrations).
Covered: organizations, their members, projects, project members, board
columns, priorities, label presets, tasks and subtasks, comments, attempts,
knowledge sources, decisions, memory, roadmap phases, technologies, whiteboards
with their notes and arrows, the context links between all of these, and the
rows of task attachments, project files and moodboard images.

**Files.** After each pull the desktop fetches the bytes of up to 20 kept files
it doesn't have yet (`GET /api/v1/sync/projects/<id>/files?table=&id=`,
`guidon_desktop.fetched_files`) into its own storage, at the cloud's path. A
file made on the desktop is sent with its bytes (`POST .../files`,
`files-target.ts`): the cloud stores it the way its own upload does (extension
and size checks, attachment compression, the plan's storage limit) and picks
the path itself, then inserts the row under the desktop's id; the next pull
brings the cloud's copy. Deleting a file row on the desktop deletes the cloud's
row and its stored file. shortcut: files the cloud deleted, and the desktop's
own copy of a file it sent, stay in the desktop's storage (also after the
project is removed from this computer); clean them up when disk use matters.

**Push (desktop -> cloud)** (built). Local triggers on every pushed table
(`PUSH_TABLES` in `push-core.ts`) (`src/db/desktop/002_outbox.sql`) record each edit to a kept project in
`guidon_desktop.outbox`: one entry per row, with the row as the cloud last had
it (`base`). Pulled writes skip the triggers (replica mode). Before each pull
the local server sends the outbox to
`POST /api/v1/sync/projects/<id>/push` (`push-core.ts`, `outbox.ts`), and the
cloud writes each change as the signed-in person (`push-target.ts`), so RLS and
the tables' checks decide. Who made a row (`created_by`, `made_by`, `author`)
and who verified a memory are always the sender, never what the desktop says.
Module rows need the key's `project:write` scope, as in the modules' API. A pull never overwrites or drops a row whose edit is
still waiting. shortcut: pushed edits are written directly, not through the
task actions, so they leave no activity entry, notification or webhook.

**Conflicts** (built). Field-level: a field the cloud still has at the
desktop's base value takes the desktop's value. A field changed on both sides
takes the later edit (the outbox's change time against the cloud row's
`updated_at`). A row deleted on either side stays deleted. When the person's
own edit lost, or the cloud refused it, `/desktop/cloud` lists it under "Sync
notes" with the row as this computer had it.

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
2. **Cloud link + pull** (built). PKCE sign-in from Desktop, sync endpoint,
   full + incremental pull of the projects chosen on `/desktop/cloud`.
3. **Push + conflicts** (built) for tasks, subtasks (with their labels), comments
   and attempts. Board columns, priorities and label sets stay as the cloud has
   them.
4. **Everything else** (built): decisions, knowledge, roadmap, memory,
   technology, whiteboard, context links, then files (rows with the rest,
   bytes fetched a few per pull, new files sent with their bytes).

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
