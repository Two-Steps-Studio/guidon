import "server-only";

import type { DataClient } from "@/lib/data-client";
import { FILE_TABLES, PUSH_TABLES, planUpdate, stampedFields, type Mutation, type PushResult } from "./push-core";
import { PARENT_SCOPES, SYNC_TABLES, type Row } from "./sync-tables";

/**
 * The cloud end of a Guidon Desktop push (push-core.ts): each mutation is
 * written as the signed-in person (`db` is RLS-scoped), only inside
 * `projectId`. One mutation failing doesn't stop the others; each gets its
 * own result.
 *
 * shortcut: rows are written directly, not through the web app's actions, so
 * a desktop edit leaves no activity entry, notification or webhook. Route
 * them through the task actions when someone misses those for offline edits.
 */
/** Removes a deleted file row's stored file (files-target.ts's removeStoredFile; tests pass their own). */
export type RemoveStored = (table: string, storagePath: string) => Promise<void>;

export async function applyMutations(
  db: DataClient,
  userId: string,
  projectId: string,
  mutations: Mutation[],
  removeStored: RemoveStored
): Promise<PushResult[]> {
  const results: PushResult[] = [];
  for (const mutation of mutations) {
    try {
      results.push(await applyOne(db, userId, projectId, mutation, removeStored));
    } catch (error) {
      results.push(rejected(mutation, error instanceof Error ? error.message : "failed"));
    }
  }
  return results;
}

function rejected(m: Mutation, message: string): PushResult {
  return { table: m.table, id: m.id, status: "rejected", message };
}

const SCOPES = new Map(SYNC_TABLES.map((table) => [table.name, table.scope]));

/** Whether the row is in the project, as this person sees it: its own project_id, or its task's or board's. */
async function inProject(db: DataClient, projectId: string, table: string, row: Row): Promise<boolean> {
  const scope = SCOPES.get(table);
  if (scope === "project") return row.project_id === projectId;
  if (scope !== "task" && scope !== "board") return false;
  const parent = PARENT_SCOPES[scope];
  const id = row[parent.column];
  if (typeof id !== "string") return false;
  const { data } = await db.from(parent.table).select("id").eq("id", id).eq("project_id", projectId).maybeSingle();
  return Boolean(data);
}

/** Rows with their own project_id are also matched by it, so a write can only land where the check above looked. */
function scoped<Q extends { eq(column: string, value: unknown): Q }>(query: Q, table: string, projectId: string): Q {
  return SCOPES.get(table) === "project" ? query.eq("project_id", projectId) : query;
}

async function applyOne(db: DataClient, userId: string, projectId: string, m: Mutation, removeStored: RemoveStored): Promise<PushResult> {
  const { data: cloud, error: readError } = await db.from(m.table).select("*").eq("id", m.id).maybeSingle();
  if (readError) return rejected(m, readError.message);
  if (cloud && !(await inProject(db, projectId, m.table, cloud))) return rejected(m, "The row belongs to another project.");

  if (m.op === "delete") {
    if (!cloud) return { table: m.table, id: m.id, status: "ok" };
    const file = m.table in FILE_TABLES;
    const { data, error } = await scoped(db.from(m.table).delete().eq("id", m.id), m.table, projectId).select(file ? "id, storage_path" : "id");
    if (error) return rejected(m, error.message);
    if (!data.length) return rejected(m, "You can't delete this.");
    // The path comes from the deleted row only, as in the web app's delete actions.
    const path = (data[0] as Row).storage_path;
    if (file && typeof path === "string") await removeStored(m.table, path);
    return { table: m.table, id: m.id, status: "ok" };
  }

  const fields = m.fields ?? {};
  if (m.op === "insert" && !cloud) {
    if (!(await inProject(db, projectId, m.table, fields))) return rejected(m, "The row belongs to another project.");
    const row = stampedFields(m.table, "insert", fields, userId);
    if (typeof row === "string") return rejected(m, row);
    const { error } = await db.from(m.table).insert(row).select("id");
    return error ? rejected(m, error.message) : { table: m.table, id: m.id, status: "ok" };
  }
  if (!cloud) return { table: m.table, id: m.id, status: "deleted" };

  // An insert whose answer was lost arrives again: it's this computer's row, so its values stand.
  const { write, conflicts } =
    m.op === "insert"
      ? { write: Object.fromEntries(PUSH_TABLES[m.table].update.filter((f) => f in fields).map((f) => [f, fields[f]])), conflicts: [] }
      : planUpdate(m, cloud as Row);
  if (Object.keys(write).length) {
    const row = stampedFields(m.table, "update", write, userId);
    if (typeof row === "string") return rejected(m, row);
    const { data, error } = await scoped(db.from(m.table).update(row).eq("id", m.id), m.table, projectId).select("id");
    if (error) return rejected(m, error.message);
    if (!data.length) return rejected(m, "You can't edit this.");
  }
  return { table: m.table, id: m.id, status: "ok", ...(conflicts.length ? { conflicts } : {}) };
}
