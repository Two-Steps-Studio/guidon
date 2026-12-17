// Guidon Desktop's offline copy (src/lib/desktop-sync): a cloud project's rows
// written into a desktop database with the real schema, triggers and RLS.
// Two PGlite databases: "cloud" makes the rows the way the app does, the
// payload is read from it the way /api/v1/sync/projects reads it, and
// "desktop" applies it.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { test } from "node:test";
import { applySyncPayload, forgetSyncedProject, keepNewProjects } from "../../src/lib/desktop-sync/apply.ts";
import { SYNC_TABLES, SYNC_TABLE_NAMES, keyOf, payloadError, tablesFor } from "../../src/lib/desktop-sync/sync-tables.ts";
import { FILE_TABLES, mutationsError, sameValue } from "../../src/lib/desktop-sync/push-core.ts";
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
    const parentKeys = {};
    for (const table of SYNC_TABLES) {
      const where = {
        organization: table.name === "organizations" ? "id = $1" : "organization_id = $1",
        project: table.name === "projects" ? "id = $1" : "project_id = $1",
        task: "task_id = ANY($1::uuid[])",
        board: "board_id = ANY($1::uuid[])",
      }[table.scope];
      const param = table.scope === "organization" ? ORG : table.scope === "project" ? PROJECT : parentKeys[table.scope === "task" ? "tasks" : "whiteboards"];
      const all = (await cloud.query(`SELECT to_jsonb(t) AS row FROM public.${table.name} t WHERE ${where}`, [param])).rows.map((r) => r.row);
      const changedOnly = since && table.changed;
      const rows = changedOnly ? all.filter((row) => Date.parse(row[table.changed]) >= Date.parse(since)) : all;
      tables[table.name] = table.changed ? { rows, keys: all.map((row) => keyOf(table, row)) } : { rows };
      parentKeys[table.name] = tables[table.name].keys;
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

/** Stored files the cloud was asked to remove (files-target.ts removeStoredFile). */
const removed = [];
const removeStored = async (table, path) => void removed.push(`${table}:${path}`);

/** One push the way desktop.ts does it: outbox -> cloud -> outbox. */
async function push(user = OWNER) {
  const batch = await readOutbox(local, PROJECT, 100);
  const mutations = batch.mutations.filter(Boolean);
  assert.equal(mutationsError(mutations), null);
  const results = await applyMutations(cloudClient(user), user, PROJECT, mutations, removeStored);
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
  const again = await applyMutations(cloudClient(OWNER), OWNER, PROJECT, [{ table: "tasks", id: taskC, op: "insert", at: new Date().toISOString(), fields: { id: taskC, project_id: PROJECT, title: "Written on a train" } }], removeStored);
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
  const [refused] = await applyMutations(cloudClient(stranger), stranger, PROJECT, [{ table: "tasks", id: taskA, op: "update", at: new Date().toISOString(), fields: { title: "Hijacked" }, base: { title: "Boss fight, offline" } }], removeStored);
  // RLS hides the task from a stranger, so to them it doesn't exist.
  assert.notEqual(refused.status, "ok");
  assert.equal((await rows(cloud, "SELECT title FROM public.tasks WHERE id=$1", [taskA]))[0].title, "Boss fight, offline");
  assert.equal((await rows(desktop, "SELECT count(*)::int AS n FROM guidon_desktop.outbox"))[0].n, 0);
  assert.deepEqual((await rows(desktop, "SELECT kind FROM guidon_desktop.sync_issues ORDER BY id")).map((r) => r.kind), ["conflict", "deleted"]);
});

await test("an edit made while a push is on its way stays queued, from what was sent", async () => {
  await as(desktop, OWNER, () => desktop.query("UPDATE public.tasks SET title='First' WHERE id=$1", [taskA]));
  const batch = await readOutbox(local, PROJECT, 100);
  const results = await applyMutations(cloudClient(OWNER), OWNER, PROJECT, batch.mutations.filter(Boolean), removeStored);
  await as(desktop, OWNER, () => desktop.query("UPDATE public.tasks SET title='Second' WHERE id=$1", [taskA]));
  await desktop.exec("BEGIN");
  await settleOutbox(local, PROJECT, batch, results);
  await desktop.exec("COMMIT");
  assert.deepEqual(await rows(desktop, "SELECT op, base->>'title' AS base FROM guidon_desktop.outbox"), [{ op: "update", base: "First" }]);
  await push();
  assert.equal((await rows(cloud, "SELECT title FROM public.tasks WHERE id=$1", [taskA]))[0].title, "Second");
});

// The other modules: knowledge, decisions, memory, roadmap, stack, whiteboard and the links between them.
const [sourceK, decisionK, memoryK, phaseK, techK, boardK] = [
  "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1", "a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2", "a3a3a3a3-a3a3-4a3a-8a3a-a3a3a3a3a3a3",
  "a4a4a4a4-a4a4-4a4a-8a4a-a4a4a4a4a4a4", "a5a5a5a5-a5a5-4a5a-8a5a-a5a5a5a5a5a5", "a6a6a6a6-a6a6-4a6a-8a6a-a6a6a6a6a6a6",
];
const [noteA, noteB, edgeK, noteC, decisionL, relationL] = [
  "b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1", "b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2", "b3b3b3b3-b3b3-4b3b-8b3b-b3b3b3b3b3b3",
  "b4b4b4b4-b4b4-4b4b-8b4b-b4b4b4b4b4b4", "b5b5b5b5-b5b5-4b5b-8b5b-b5b5b5b5b5b5", "b6b6b6b6-b6b6-4b6b-8b6b-b6b6b6b6b6b6",
];
const MODULE_TABLES = ["context_sources", "context_decisions", "project_memory", "roadmap_phases", "technologies", "whiteboards", "whiteboard_elements", "whiteboard_edges", "context_relations"];
const counts = async (db) => Object.fromEntries(await Promise.all(MODULE_TABLES.map(async (t) => [t, (await rows(db, `SELECT count(*)::int AS n FROM public.${t}`))[0].n])));

await test("the other modules travel too, and a moved whiteboard note is caught by an incremental pull", async () => {
  await as(cloud, OWNER, async () => {
    await cloud.query("INSERT INTO public.context_sources(id,project_id,source_type,title,content,author) VALUES ($1,$2,'document','Combat doc','Parry window 6 frames',$3)", [sourceK, PROJECT, OWNER]);
    await cloud.query("INSERT INTO public.context_decisions(id,project_id,title,made_by) VALUES ($1,$2,'Use Godot 4',$3)", [decisionK, PROJECT, OWNER]);
    await cloud.query("INSERT INTO public.project_memory(id,project_id,content,memory_type,source_id,created_by) VALUES ($1,$2,'Players skip the tutorial','fact',$3,$4)", [memoryK, PROJECT, sourceK, OWNER]);
    await cloud.query("INSERT INTO public.roadmap_phases(id,project_id,name,created_by) VALUES ($1,$2,'Vertical slice',$3)", [phaseK, PROJECT, OWNER]);
    await cloud.query("INSERT INTO public.technologies(id,project_id,name) VALUES ($1,$2,'Godot')", [techK, PROJECT]);
    await cloud.query("INSERT INTO public.whiteboards(id,project_id,name) VALUES ($1,$2,'Ideas')", [boardK, PROJECT]);
    await cloud.query("INSERT INTO public.whiteboard_elements(id,board_id,type) VALUES ($1,$3,'sticky'),($2,$3,'sticky')", [noteA, noteB, boardK]);
    await cloud.query("INSERT INTO public.whiteboard_edges(id,project_id,board_id,source_id,target_id) VALUES ($1,$2,$3,$4,$5)", [edgeK, PROJECT, boardK, noteA, noteB]);
    await cloud.query("INSERT INTO public.context_relations(source_type,source_id,target_type,target_id,relation_type,created_by) VALUES ('task',$1,'decision',$2,'decided_by',$3)", [taskA, decisionK, OWNER]);
  });
  await apply(await payloadFor());
  assert.deepEqual(await counts(desktop), await counts(cloud));
  assert.equal((await rows(desktop, "SELECT count(*)::int AS n FROM guidon_desktop.outbox"))[0].n, 0, "a pull records nothing");

  const before = (await rows(cloud, "SELECT now()::text AS now"))[0].now;
  await as(cloud, OWNER, () => cloud.query("UPDATE public.whiteboard_elements SET x=420 WHERE id=$1", [noteA]));
  const payload = await payloadFor(before);
  assert.deepEqual(payload.tables.whiteboard_elements.rows.map((row) => row.id), [noteA], "migration 127 bumps updated_at");
  await apply(payload);
  assert.equal((await rows(desktop, "SELECT x FROM public.whiteboard_elements WHERE id=$1", [noteA]))[0].x, 420);

  const foreign = structuredClone(payload);
  foreign.tables.whiteboard_elements.rows[0].board_id = "88888888-8888-4888-8888-888888888888";
  assert.match(payloadError(foreign, PROJECT), /board outside the project/);
});

await test("module edits made offline reach the cloud, with the sender as author and verifier", async () => {
  await as(desktop, OWNER, async () => {
    // A forged author: the cloud must not take it.
    await desktop.query("INSERT INTO public.context_decisions(id,project_id,title,made_by) VALUES ($1,$2,'Ship on Steam first',$3)", [decisionL, PROJECT, MATE]);
    await desktop.query("UPDATE public.project_memory SET verified=true, verified_by=$2, verified_at=now() WHERE id=$1", [memoryK, MATE]);
    await desktop.query("UPDATE public.roadmap_phases SET status='in_progress' WHERE id=$1", [phaseK]);
    await desktop.query("UPDATE public.whiteboard_elements SET y=99 WHERE id=$1", [noteB]);
    await desktop.query("INSERT INTO public.whiteboard_elements(id,board_id,type) VALUES ($1,$2,'sticky')", [noteC, boardK]);
    await desktop.query("DELETE FROM public.whiteboard_edges WHERE id=$1", [edgeK]);
    await desktop.query("INSERT INTO public.context_relations(id,source_type,source_id,target_type,target_id,relation_type,created_by) VALUES ($1,'task',$2,'decision',$3,'decided_by',$4)", [relationL, taskA, decisionL, OWNER]);
  });
  const results = await push();
  assert.deepEqual(results.map((r) => `${r.table}:${r.status}`), [
    "context_decisions:ok", "project_memory:ok", "roadmap_phases:ok", "whiteboard_elements:ok", "whiteboard_elements:ok", "whiteboard_edges:ok", "context_relations:ok",
  ]);
  assert.equal((await rows(cloud, "SELECT made_by FROM public.context_decisions WHERE id=$1", [decisionL]))[0].made_by, OWNER);
  assert.deepEqual(await rows(cloud, "SELECT verified, verified_by FROM public.project_memory WHERE id=$1", [memoryK]), [{ verified: true, verified_by: OWNER }]);
  assert.equal((await rows(cloud, "SELECT status FROM public.roadmap_phases WHERE id=$1", [phaseK]))[0].status, "in_progress");
  assert.deepEqual(await rows(cloud, "SELECT id, y FROM public.whiteboard_elements WHERE id = ANY($1::uuid[]) ORDER BY id", [[noteB, noteC]]), [{ id: noteB, y: 99 }, { id: noteC, y: 0 }]);
  assert.equal((await rows(cloud, "SELECT count(*)::int AS n FROM public.whiteboard_edges WHERE id=$1", [edgeK]))[0].n, 0);
  assert.deepEqual(await rows(cloud, "SELECT project_id, created_by FROM public.context_relations WHERE id=$1", [relationL]), [{ project_id: PROJECT, created_by: OWNER }]);
  assert.equal((await rows(desktop, "SELECT count(*)::int AS n FROM guidon_desktop.outbox"))[0].n, 0);
});

await test("a note on another project's board is refused", async () => {
  const otherProject = "c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1";
  const otherBoard = "c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c2c2";
  await as(cloud, OWNER, async () => {
    await cloud.query("INSERT INTO public.projects(id,organization_id,name) VALUES ($1,$2,'Other')", [otherProject, ORG]);
    await cloud.query("INSERT INTO public.whiteboards(id,project_id) VALUES ($1,$2)", [otherBoard, otherProject]);
  });
  const id = "c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3";
  const [result] = await applyMutations(cloudClient(OWNER), OWNER, PROJECT, [{ table: "whiteboard_elements", id, op: "insert", at: new Date().toISOString(), fields: { id, board_id: otherBoard, type: "sticky" } }], removeStored);
  assert.equal(result.status, "rejected");
  assert.equal((await rows(cloud, "SELECT count(*)::int AS n FROM public.whiteboard_elements WHERE id=$1", [id]))[0].n, 0);
});

// Files: their rows travel like the rest; bytes go through /files (not testable here: they need storage).
const [attachmentF, fileF, referenceF] = ["d1d1d1d1-d1d1-4d1d-8d1d-d1d1d1d1d1d1", "d2d2d2d2-d2d2-4d2d-8d2d-d2d2d2d2d2d2", "d3d3d3d3-d3d3-4d3d-8d3d-d3d3d3d3d3d3"];
const referencePath = `projects/${PROJECT}/references/${OWNER}/1.png`;

await test("file rows are pulled; deleting one here removes the cloud's row and its stored file", async () => {
  await as(cloud, OWNER, async () => {
    await cloud.query("INSERT INTO public.task_attachments(id,task_id,name,storage_path,uploaded_by) VALUES ($1,$2,'boss.png',$3,$4)", [attachmentF, taskA, `projects/${PROJECT}/tasks/${taskA}/${OWNER}/1.png`, OWNER]);
    await cloud.query("INSERT INTO public.project_files(id,project_id,name,storage_path,uploaded_by) VALUES ($1,$2,'gdd.pdf',$3,$4)", [fileF, PROJECT, `projects/${PROJECT}/document/${OWNER}/1.pdf`, OWNER]);
    await cloud.query("INSERT INTO public.project_references(id,project_id,name,storage_path,mime_type,uploaded_by) VALUES ($1,$2,'mood.png',$3,'image/png',$4)", [referenceF, PROJECT, referencePath, OWNER]);
  });
  await apply(await payloadFor());
  for (const table of Object.keys(FILE_TABLES)) {
    assert.equal((await rows(desktop, `SELECT count(*)::int AS n FROM public.${table}`))[0].n, 1, table);
  }
  await as(desktop, OWNER, () => desktop.query("DELETE FROM public.project_files WHERE id=$1", [fileF]));
  assert.deepEqual((await push()).map((r) => `${r.table}:${r.status}`), ["project_files:ok"]);
  assert.equal((await rows(cloud, "SELECT count(*)::int AS n FROM public.project_files WHERE id=$1", [fileF]))[0].n, 0);
  assert.deepEqual(removed, [`project_files:projects/${PROJECT}/document/${OWNER}/1.pdf`], "the path comes from the deleted cloud row");
});

await test("a reference's edit is cleaned like the web app's: tags normalized, only web links", async () => {
  await as(desktop, OWNER, () => desktop.query("UPDATE public.project_references SET caption='  Night palette ', tags=ARRAY['Dark',' dark ','UI'] WHERE id=$1", [referenceF]));
  assert.deepEqual((await push()).map((r) => r.status), ["ok"]);
  assert.deepEqual(await rows(cloud, "SELECT caption, tags FROM public.project_references WHERE id=$1", [referenceF]), [{ caption: "Night palette", tags: ["dark", "ui"] }]);
  const at = new Date().toISOString();
  const [refused] = await applyMutations(cloudClient(OWNER), OWNER, PROJECT, [{ table: "project_references", id: referenceF, op: "update", at, fields: { source_url: "javascript:alert(1)" }, base: { source_url: null } }], removeStored);
  assert.equal(refused.status, "rejected");
  assert.equal((await rows(cloud, "SELECT source_url FROM public.project_references WHERE id=$1", [referenceF]))[0].source_url, null);
  // A new file never comes as a row: the cloud stores it and picks its path (/files).
  assert.match(mutationsError([{ table: "task_attachments", id: attachmentF, op: "insert", at, fields: { id: attachmentF, storage_path: referencePath } }]), /can't be sent/);
});

test("a desktop that names no tables gets only those Guidon Desktop 1.0.6 can apply", () => {
  const old = tablesFor(null).map((table) => table.name);
  assert.equal(old.length, 10);
  assert.ok(!old.includes("context_decisions") && old.includes("task_attempts"));
  assert.deepEqual(tablesFor(SYNC_TABLE_NAMES), SYNC_TABLES);
  assert.deepEqual(tablesFor("tasks,secrets").map((table) => table.name), ["tasks"]);
});

test("pushed mutations are checked: known tables and columns only", () => {
  const at = new Date().toISOString();
  assert.match(mutationsError([{ table: "profiles", id: taskA, op: "update", at, fields: {} }]), /unknown table/);
  assert.match(mutationsError([{ table: "tasks", id: taskA, op: "update", at, fields: { project_id: PROJECT }, base: {} }]), /project_id can't be sent/);
  assert.match(mutationsError([{ table: "tasks", id: taskA, op: "insert", at, fields: { id: taskC } }]), /id differs/);
  assert.match(mutationsError([{ table: "project_memory", id: taskA, op: "update", at, fields: { verified_by: OWNER }, base: {} }]), /verified_by can't be sent/);
  // Desktops up to 1.0.6 send the author; it is accepted and replaced.
  assert.equal(mutationsError([{ table: "tasks", id: taskA, op: "insert", at, fields: { id: taskA, created_by: MATE } }]), null);
  assert.match(mutationsError(Array(101).fill({})), /At most/);
  assert.ok(sameValue("2026-12-15T20:00:00+00:00", "2026-12-15T20:00:00.000Z") && !sameValue("a", "b") && sameValue(3, "3"));
});

await test("forgetting a project removes its copy but keeps the organization", async () => {
  await desktop.exec("BEGIN; SET LOCAL session_replication_role = replica");
  await forgetSyncedProject((text, params) => desktop.query(text, params), PROJECT, ORG);
  await desktop.exec("COMMIT");
  for (const table of ["projects", "tasks", "task_comments", "project_board_columns", ...MODULE_TABLES, ...Object.keys(FILE_TABLES)]) {
    assert.equal((await rows(desktop, `SELECT count(*)::int AS n FROM public.${table}`))[0].n, 0, table);
  }
  assert.equal((await rows(desktop, "SELECT count(*)::int AS n FROM public.organizations WHERE id=$1", [ORG]))[0].n, 1);
});

await test("every cloud project is kept except the ones the person stopped keeping", async () => {
  const [a, b, c] = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "cccccccc-cccc-4ccc-8ccc-cccccccccccc"];
  const run = (text, params) => desktop.query(text, params);
  await desktop.query("INSERT INTO guidon_desktop.skipped_projects (project_id) VALUES ($1)", [b]);
  await keepNewProjects(run, [a, b]);
  await keepNewProjects(run, [a, b, c]); // a new project later; a again is a no-op
  const kept = (await rows(desktop, "SELECT project_id FROM guidon_desktop.synced_projects WHERE project_id = ANY($1) ORDER BY 1", [[a, b, c]])).map((row) => row.project_id);
  assert.deepEqual(kept, [a, c]);
});

await cloud.close();
await desktop.close();
