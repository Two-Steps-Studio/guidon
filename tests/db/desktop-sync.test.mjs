// Guidon Desktop's offline copy (src/lib/desktop-sync): a cloud project's rows
// written into a desktop database with the real schema, triggers and RLS.
// Two PGlite databases: "cloud" makes the rows the way the app does, the
// payload is read from it the way /api/v1/sync/projects reads it, and
// "desktop" applies it.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { test } from "node:test";
import { applySyncPayload, forgetSyncedProject } from "../../src/lib/desktop-sync/apply.ts";
import { SYNC_TABLES, keyOf, payloadError } from "../../src/lib/desktop-sync/sync-tables.ts";

const sql = async (path) => (await readFile(new URL(path, import.meta.url), "utf8")).replace(/CREATE EXTENSION IF NOT EXISTS pgcrypto;/g, "SELECT 1;");
async function migrated() {
  const db = new PGlite();
  await db.exec(await sql("../../src/db/bootstrap/000_auth_compat.sql"));
  for (const file of (await readdir(new URL("../../src/db/migrations/", import.meta.url))).filter((name) => /^\d{3}_.*\.sql$/.test(name)).sort()) {
    await db.exec(await sql(`../../src/db/migrations/${file}`));
  }
  return db;
}
const cloud = await migrated();
const desktop = await migrated();
for (const file of (await readdir(new URL("../../src/db/desktop/", import.meta.url))).sort()) {
  await desktop.exec(await sql(`../../src/db/desktop/${file}`));
  // Every file must be safe to run again on each start.
  await desktop.exec(await sql(`../../src/db/desktop/${file}`));
}

const OWNER = "33333333-3333-4333-8333-333333333333";
const MATE = "44444444-4444-4444-8444-444444444444";
const ORG = "11111111-1111-4111-8111-111111111111";
const PROJECT = "55555555-5555-4555-8555-555555555555";

async function as(db, user, fn) {
  await db.exec("BEGIN");
  try {
    await db.query("SELECT set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user, role: "authenticated" })]);
    await db.exec("SET LOCAL ROLE authenticated");
    const result = await fn();
    await db.exec("COMMIT");
    return result;
  } catch (error) {
    await db.exec("ROLLBACK");
    throw error;
  }
}

// What the cloud's endpoint reads (sync-source.ts), as the owner under RLS.
async function payloadFor(since = null) {
  return as(cloud, OWNER, async () => {
    const now = (await cloud.query("SELECT now()::text AS now")).rows[0].now;
    const tables = {};
    let taskIds = [];
    for (const table of SYNC_TABLES) {
      const where = {
        organization: table.name === "organizations" ? "id = $1" : "organization_id = $1",
        project: table.name === "projects" ? "id = $1" : "project_id = $1",
        task: "task_id = ANY($1::uuid[])",
      }[table.scope];
      const param = table.scope === "organization" ? ORG : table.scope === "project" ? PROJECT : taskIds;
      const all = (await cloud.query(`SELECT to_jsonb(t) AS row FROM public.${table.name} t WHERE ${where}`, [param])).rows.map((r) => r.row);
      const changedOnly = since && table.changed;
      const rows = changedOnly ? all.filter((row) => Date.parse(row[table.changed]) >= Date.parse(since)) : all;
      tables[table.name] = table.changed ? { rows, keys: all.map((row) => keyOf(table, row)) } : { rows };
      if (table.name === "tasks") taskIds = tables.tasks.keys;
    }
    const profiles = (await cloud.query("SELECT id, email, full_name, avatar_url FROM public.profiles WHERE id = ANY($1::uuid[])", [[OWNER, MATE]])).rows;
    return JSON.parse(JSON.stringify({ now, incremental: Boolean(since), project_id: PROJECT, organization_id: ORG, tables, profiles }));
  });
}

async function apply(payload) {
  assert.equal(payloadError(payload, PROJECT), null);
  await desktop.exec("BEGIN; SET LOCAL session_replication_role = replica");
  await applySyncPayload((text, params) => desktop.query(text, params), payload);
  await desktop.exec("COMMIT");
}

const rows = async (db, text, params) => (await db.query(text, params)).rows;

// The cloud: two people, an organization, a project with tasks and comments.
await cloud.query("INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES ($1,'owner@example.test','{\"full_name\":\"Owner\"}'),($2,'mate@example.test','{\"full_name\":\"Mate\"}')", [OWNER, MATE]);
await as(cloud, OWNER, async () => {
  await cloud.query("INSERT INTO public.organizations(id,name,slug) VALUES ($1,'Studio','studio')", [ORG]);
  await cloud.query("INSERT INTO public.projects(id,organization_id,name) VALUES ($1,$2,'Game')", [PROJECT, ORG]);
});
await cloud.query("INSERT INTO public.organization_members(organization_id,user_id,role) VALUES ($1,$2,'member')", [ORG, MATE]);
await cloud.query("INSERT INTO public.project_members(project_id,user_id,role) VALUES ($1,$2,'developer')", [PROJECT, MATE]);
const [taskA, taskB] = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"];
await as(cloud, OWNER, async () => {
  await cloud.query("INSERT INTO public.tasks(id,project_id,title,assignee_id) VALUES ($1,$3,'Boss fight',$4),($2,$3,'Menu',NULL)", [taskA, taskB, PROJECT, MATE]);
  await cloud.query("UPDATE public.tasks SET status='in_progress' WHERE id=$1", [taskA]);
  await cloud.query("INSERT INTO public.task_comments(task_id,author_id,content) VALUES ($1,$2,'Needs a second phase'),($3,$2,'Gamepad too')", [taskA, OWNER, taskB]);
});

// The desktop: the linked person exists locally under the cloud's id (auth/cloud/callback).
await desktop.query("INSERT INTO auth.users(id,email) VALUES ($1,'owner@example.test')", [OWNER]);

await test("a full copy lands as the cloud has it, without the desktop's triggers running", async () => {
  await apply(await payloadFor());
  const cloudTasks = await rows(cloud, "SELECT id,title,status,revision,assignee_id FROM public.tasks ORDER BY title");
  assert.deepEqual(await rows(desktop, "SELECT id,title,status,revision,assignee_id FROM public.tasks ORDER BY title"), cloudTasks);
  assert.equal((await rows(desktop, "SELECT count(*)::int AS n FROM public.task_comments"))[0].n, 2);
  // Columns come from the cloud only: the local project trigger that makes defaults didn't add a second set.
  const columns = async (db) => (await rows(db, "SELECT count(*)::int AS n FROM public.project_board_columns WHERE project_id=$1", [PROJECT]))[0].n;
  assert.equal(await columns(desktop), await columns(cloud));
  // The local event log only holds local work: nothing was recorded for applied rows.
  assert.equal((await rows(desktop, "SELECT count(*)::int AS n FROM public.context_events"))[0].n, 0);
  assert.deepEqual((await rows(desktop, "SELECT full_name FROM public.profiles WHERE id=$1", [MATE]))[0], { full_name: "Mate" });
});

await test("the linked person sees the copied project through the desktop's own RLS", async () => {
  const visible = await as(desktop, OWNER, () => rows(desktop, "SELECT title FROM public.tasks WHERE project_id=$1 ORDER BY title", [PROJECT]));
  assert.deepEqual(visible.map((row) => row.title), ["Boss fight", "Menu"]);
  const stranger = "66666666-6666-4666-8666-666666666666";
  const hidden = await as(desktop, stranger, () => rows(desktop, "SELECT title FROM public.tasks WHERE project_id=$1", [PROJECT]));
  assert.equal(hidden.length, 0);
});

await test("an incremental pull brings edits and drops what the cloud deleted", async () => {
  const before = (await rows(cloud, "SELECT now()::text AS now"))[0].now;
  await as(cloud, OWNER, async () => {
    await cloud.query("UPDATE public.tasks SET title='Boss fight (2 phases)' WHERE id=$1", [taskA]);
    await cloud.query("DELETE FROM public.tasks WHERE id=$1", [taskB]);
  });
  await cloud.query("DELETE FROM public.organization_members WHERE user_id=$1", [MATE]);
  const payload = await payloadFor(before);
  assert.equal(payload.tables.tasks.rows.length, 1, "only the changed task travels");
  await apply(payload);
  assert.deepEqual((await rows(desktop, "SELECT title FROM public.tasks")).map((row) => row.title), ["Boss fight (2 phases)"]);
  assert.deepEqual((await rows(desktop, "SELECT content FROM public.task_comments")).map((row) => row.content), ["Needs a second phase"]);
  assert.equal((await rows(desktop, "SELECT count(*)::int AS n FROM public.organization_members WHERE user_id=$1", [MATE]))[0].n, 0);
  const revision = async (db) => (await rows(db, "SELECT revision FROM public.tasks WHERE id=$1", [taskA]))[0].revision;
  assert.equal(await revision(desktop), await revision(cloud));
});

await test("rows that don't belong to the project are refused before they reach the database", async () => {
  const payload = await payloadFor();
  const other = structuredClone(payload);
  other.tables.tasks.rows[0].project_id = "77777777-7777-4777-8777-777777777777";
  assert.match(payloadError(other, PROJECT), /another project/);
  const injected = structuredClone(payload);
  injected.tables.tasks.rows[0]['title" = 1; --'] = "x";
  assert.match(payloadError(injected, PROJECT), /bad column/);
  const foreignComment = structuredClone(payload);
  foreignComment.tables.task_comments.rows[0].task_id = "88888888-8888-4888-8888-888888888888";
  assert.match(payloadError(foreignComment, PROJECT), /outside the project/);
  assert.match(payloadError({ ...payload, tables: { secrets: { rows: [] } } }, PROJECT), /unknown table/);
  assert.match(payloadError(payload, "99999999-9999-4999-8999-999999999999"), /different project/);
});

await test("forgetting a project removes its copy but keeps the organization", async () => {
  await desktop.exec("BEGIN; SET LOCAL session_replication_role = replica");
  await forgetSyncedProject((text, params) => desktop.query(text, params), PROJECT, ORG);
  await desktop.exec("COMMIT");
  for (const table of ["projects", "tasks", "task_comments", "project_board_columns"]) {
    assert.equal((await rows(desktop, `SELECT count(*)::int AS n FROM public.${table}`))[0].n, 0, table);
  }
  assert.equal((await rows(desktop, "SELECT count(*)::int AS n FROM public.organizations WHERE id=$1", [ORG]))[0].n, 1);
});

await cloud.close();
await desktop.close();
