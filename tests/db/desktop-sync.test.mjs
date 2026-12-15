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
import { mutationsError, sameValue } from "../../src/lib/desktop-sync/push-core.ts";
import { pendingKeys, readOutbox, settleOutbox } from "../../src/lib/desktop-sync/outbox.ts";
import { applyMutations } from "../../src/lib/desktop-sync/push-target.ts";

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

const local = (text, params) => desktop.query(text, params);
async function apply(payload) {
  assert.equal(payloadError(payload, PROJECT), null);
  const pending = await pendingKeys(local, PROJECT);
  await desktop.exec("BEGIN; SET LOCAL session_replication_role = replica");
  await applySyncPayload(local, payload, pending);
  await desktop.exec("COMMIT");
}

// The slice of the data client push-target.ts uses, run on the cloud as `user` under RLS.
function cloudClient(user) {
  const from = (table) => {
    const q = { op: "select", filters: [], values: null, single: false };
    const builder = {
      select: () => builder,
      insert: (values) => Object.assign(q, { op: "insert", values }) && builder,
      update: (values) => Object.assign(q, { op: "update", values }) && builder,
      delete: () => Object.assign(q, { op: "delete" }) && builder,
      eq: (column, value) => q.filters.push([column, value]) && builder,
      maybeSingle: () => Object.assign(q, { single: true }) && builder,
      then: (resolve, reject) => run(table, q).then(resolve, reject),
    };
    return builder;
  };
  async function run(table, q) {
    const params = [];
    const where = q.filters.map(([column, value]) => `${column}::text = $${params.push(String(value))}`).join(" AND ") || "true";
    const cols = q.values ? Object.keys(q.values) : [];
    const record = () => `jsonb_populate_record(NULL::public.${table}, $${params.push(JSON.stringify(q.values))}::jsonb)`;
    const sqlText = {
      select: () => `SELECT to_jsonb(t) AS row FROM public.${table} t WHERE ${where}`,
      insert: () => `INSERT INTO public.${table} (${cols}) SELECT ${cols} FROM ${record()} RETURNING to_jsonb(${table}) AS row`,
      update: () => `UPDATE public.${table} SET (${cols}) = (SELECT ${cols} FROM ${record()}) WHERE ${where} RETURNING to_jsonb(${table}) AS row`,
      delete: () => `DELETE FROM public.${table} WHERE ${where} RETURNING to_jsonb(${table}) AS row`,
    }[q.op]();
    try {
      const found = await as(cloud, user, () => rows(cloud, sqlText, params));
      const data = found.map((r) => r.row);
      return { data: q.single ? (data[0] ?? null) : data, error: null };
    } catch (error) {
      return { data: q.single ? null : [], error: { message: error.message } };
    }
  }
  return { from };
}

/** One push the way desktop.ts does it: outbox -> cloud -> outbox. */
async function push(user = OWNER) {
  const batch = await readOutbox(local, PROJECT, 100);
  const mutations = batch.mutations.filter(Boolean);
  assert.equal(mutationsError(mutations), null);
  const results = await applyMutations(cloudClient(user), user, PROJECT, mutations);
  await desktop.exec("BEGIN");
  await settleOutbox(local, PROJECT, batch, results);
  await desktop.exec("COMMIT");
  return results;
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
const [taskC, commentC] = ["cccccccc-cccc-4ccc-8ccc-cccccccccccc", "dddddddd-dddd-4ddd-8ddd-dddddddddddd"];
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

await test("local edits to a kept project wait in the outbox; pulled rows don't", async () => {
  await desktop.query("INSERT INTO guidon_desktop.synced_projects (project_id) VALUES ($1) ON CONFLICT DO NOTHING", [PROJECT]);
  await apply(await payloadFor());
  assert.equal((await rows(desktop, "SELECT count(*)::int AS n FROM guidon_desktop.outbox"))[0].n, 0, "a pull records nothing");
  await as(desktop, OWNER, async () => {
    await desktop.query("UPDATE public.tasks SET title='Boss fight, offline' WHERE id=$1", [taskA]);
    await desktop.query("UPDATE public.tasks SET priority='high' WHERE id=$1", [taskA]);
    await desktop.query("INSERT INTO public.tasks(id,project_id,title,created_by) VALUES ($1,$2,'Written on a train',$3)", [taskC, PROJECT, OWNER]);
    await desktop.query("INSERT INTO public.task_comments(id,task_id,author_id,content) VALUES ($1,$2,$3,'Done offline')", [commentC, taskC, OWNER]);
  });
  const outbox = await rows(desktop, "SELECT table_name, row_id::text, op, base->>'title' AS base_title FROM guidon_desktop.outbox ORDER BY table_name, op");
  assert.deepEqual(outbox, [
    { table_name: "task_comments", row_id: commentC, op: "insert", base_title: null },
    { table_name: "tasks", row_id: taskC, op: "insert", base_title: null },
    { table_name: "tasks", row_id: taskA, op: "update", base_title: "Boss fight (2 phases)" },
  ]);
});

await test("a pull in between leaves the waiting edits alone", async () => {
  await apply(await payloadFor());
  assert.deepEqual((await rows(desktop, "SELECT title FROM public.tasks ORDER BY title")).map((r) => r.title), ["Boss fight, offline", "Written on a train"]);
});

await test("a push writes them to the cloud as the person, then the outbox is empty", async () => {
  const results = await push();
  assert.deepEqual(results.map((r) => r.status), ["ok", "ok", "ok"]);
  assert.deepEqual(await rows(cloud, "SELECT title, priority FROM public.tasks WHERE id=$1", [taskA]), [{ title: "Boss fight, offline", priority: "high" }]);
  assert.equal((await rows(cloud, "SELECT content FROM public.task_comments WHERE id=$1", [commentC]))[0].content, "Done offline");
  assert.equal((await rows(desktop, "SELECT count(*)::int AS n FROM guidon_desktop.outbox"))[0].n, 0);
  // Sending the same insert again (a lost answer) changes nothing and fails nothing.
  const again = await applyMutations(cloudClient(OWNER), OWNER, PROJECT, [{ table: "tasks", id: taskC, op: "insert", at: new Date().toISOString(), fields: { id: taskC, project_id: PROJECT, title: "Written on a train" } }]);
  assert.equal(again[0].status, "ok");
});

await test("a field changed on both sides keeps the later edit, and the desktop lists it", async () => {
  await as(desktop, OWNER, () => desktop.query("UPDATE public.tasks SET description='desktop notes', progress_percent=40 WHERE id=$1", [taskA]));
  await as(cloud, OWNER, () => cloud.query("UPDATE public.tasks SET description='cloud notes' WHERE id=$1", [taskA]));
  const [result] = await push();
  assert.deepEqual(result.conflicts, [{ field: "description", kept: "cloud", desktop: "desktop notes", cloud: "cloud notes" }]);
  assert.deepEqual(await rows(cloud, "SELECT description, progress_percent FROM public.tasks WHERE id=$1", [taskA]), [{ description: "cloud notes", progress_percent: 40 }]);
  const [issue] = await rows(desktop, "SELECT kind, message, local->>'description' AS local FROM guidon_desktop.sync_issues");
  assert.equal(issue.kind, "conflict");
  assert.match(issue.message, /description/);
  assert.equal(issue.local, "desktop notes", "this computer's value is kept for the person to see");
});

await test("an edit to a row deleted in the cloud, and a refused write, are listed and leave the outbox", async () => {
  await as(cloud, OWNER, () => cloud.query("DELETE FROM public.tasks WHERE id=$1", [taskC]));
  await as(desktop, OWNER, () => desktop.query("UPDATE public.tasks SET title='Train, edited' WHERE id=$1", [taskC]));
  assert.deepEqual((await push()).map((r) => r.status), ["deleted"]);
  const stranger = "66666666-6666-4666-8666-666666666666";
  const [refused] = await applyMutations(cloudClient(stranger), stranger, PROJECT, [{ table: "tasks", id: taskA, op: "update", at: new Date().toISOString(), fields: { title: "Hijacked" }, base: { title: "Boss fight, offline" } }]);
  // RLS hides the task from a stranger, so to them it doesn't exist.
  assert.notEqual(refused.status, "ok");
  assert.equal((await rows(cloud, "SELECT title FROM public.tasks WHERE id=$1", [taskA]))[0].title, "Boss fight, offline");
  assert.equal((await rows(desktop, "SELECT count(*)::int AS n FROM guidon_desktop.outbox"))[0].n, 0);
  assert.deepEqual((await rows(desktop, "SELECT kind FROM guidon_desktop.sync_issues ORDER BY id")).map((r) => r.kind), ["conflict", "deleted"]);
});

await test("an edit made while a push is on its way stays queued, from what was sent", async () => {
  await as(desktop, OWNER, () => desktop.query("UPDATE public.tasks SET title='First' WHERE id=$1", [taskA]));
  const batch = await readOutbox(local, PROJECT, 100);
  const results = await applyMutations(cloudClient(OWNER), OWNER, PROJECT, batch.mutations.filter(Boolean));
  await as(desktop, OWNER, () => desktop.query("UPDATE public.tasks SET title='Second' WHERE id=$1", [taskA]));
  await desktop.exec("BEGIN");
  await settleOutbox(local, PROJECT, batch, results);
  await desktop.exec("COMMIT");
  assert.deepEqual(await rows(desktop, "SELECT op, base->>'title' AS base FROM guidon_desktop.outbox"), [{ op: "update", base: "First" }]);
  await push();
  assert.equal((await rows(cloud, "SELECT title FROM public.tasks WHERE id=$1", [taskA]))[0].title, "Second");
});

test("pushed mutations are checked: known tables and columns only", () => {
  const at = new Date().toISOString();
  assert.match(mutationsError([{ table: "profiles", id: taskA, op: "update", at, fields: {} }]), /unknown table/);
  assert.match(mutationsError([{ table: "tasks", id: taskA, op: "update", at, fields: { project_id: PROJECT }, base: {} }]), /project_id can't be sent/);
  assert.match(mutationsError([{ table: "tasks", id: taskA, op: "insert", at, fields: { id: taskC } }]), /id differs/);
  assert.match(mutationsError(Array(101).fill({})), /At most/);
  assert.ok(sameValue("2026-12-15T20:00:00+00:00", "2026-12-15T20:00:00.000Z") && !sameValue("a", "b") && sameValue(3, "3"));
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
