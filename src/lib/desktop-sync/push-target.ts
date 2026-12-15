import "server-only";

import type { DataClient } from "@/lib/data-client";
import { PUSH_TABLES, planUpdate, type Mutation, type PushResult } from "./push-core";
import type { Row } from "./sync-tables";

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
export async function applyMutations(db: DataClient, userId: string, projectId: string, mutations: Mutation[]): Promise<PushResult[]> {
  const results: PushResult[] = [];
  for (const mutation of mutations) {
    try {
      results.push(await applyOne(db, userId, projectId, mutation));
    } catch (error) {
      results.push(rejected(mutation, error instanceof Error ? error.message : "failed"));
    }
  }
  return results;
}

function rejected(m: Mutation, message: string): PushResult {
  return { table: m.table, id: m.id, status: "rejected", message };
}

/** Whether a task-scoped row's task is in the project, as this person sees it. */
async function taskInProject(db: DataClient, projectId: string, taskId: unknown): Promise<boolean> {
  if (typeof taskId !== "string") return false;
  const { data } = await db.from("tasks").select("id").eq("id", taskId).eq("project_id", projectId).maybeSingle();
  return Boolean(data);
}

async function inProject(db: DataClient, projectId: string, table: string, row: Row): Promise<boolean> {
  return table === "tasks" ? row.project_id === projectId : taskInProject(db, projectId, row.task_id);
}

/** Tasks are also matched by project, so a write can only land where the check above looked. */
function scoped<Q extends { eq(column: string, value: unknown): Q }>(query: Q, table: string, projectId: string): Q {
  return table === "tasks" ? query.eq("project_id", projectId) : query;
}

/** Who made a row is whoever sends it: tasks' RLS doesn't check `created_by`, so it is never taken from the desktop. */
const AUTHOR_COLUMN: Record<string, string> = { tasks: "created_by", task_comments: "author_id", task_attempts: "created_by" };

async function applyOne(db: DataClient, userId: string, projectId: string, m: Mutation): Promise<PushResult> {
  const { data: cloud, error: readError } = await db.from(m.table).select("*").eq("id", m.id).maybeSingle();
  if (readError) return rejected(m, readError.message);
  if (cloud && !(await inProject(db, projectId, m.table, cloud))) return rejected(m, "The row belongs to another project.");

  if (m.op === "delete") {
    if (!cloud) return { table: m.table, id: m.id, status: "ok" };
    const { data, error } = await scoped(db.from(m.table).delete().eq("id", m.id), m.table, projectId).select("id");
    if (error) return rejected(m, error.message);
    return data.length ? { table: m.table, id: m.id, status: "ok" } : rejected(m, "You can't delete this.");
  }

  const fields = m.fields ?? {};
  if (m.op === "insert" && !cloud) {
    if (!(await inProject(db, projectId, m.table, fields))) return rejected(m, "The row belongs to another project.");
    const { error } = await db.from(m.table).insert({ ...fields, [AUTHOR_COLUMN[m.table]]: userId }).select("id");
    return error ? rejected(m, error.message) : { table: m.table, id: m.id, status: "ok" };
  }
  if (!cloud) return { table: m.table, id: m.id, status: "deleted" };

  // An insert whose answer was lost arrives again: it's this computer's row, so its values stand.
  const { write, conflicts } =
    m.op === "insert"
      ? { write: Object.fromEntries(PUSH_TABLES[m.table].update.filter((f) => f in fields).map((f) => [f, fields[f]])), conflicts: [] }
      : planUpdate(m, cloud as Row);
  if (Object.keys(write).length) {
    const { data, error } = await scoped(db.from(m.table).update(write).eq("id", m.id), m.table, projectId).select("id");
    if (error) return rejected(m, error.message);
    if (!data.length) return rejected(m, "You can't edit this.");
  }
  return { table: m.table, id: m.id, status: "ok", ...(conflicts.length ? { conflicts } : {}) };
}
