import "server-only";

import type { DataClient } from "@/lib/data-client";
import { getWorkflowOverrides } from "@/lib/data/workflow";
import { ORGANIZE_KINDS, planChange, type Inventory, type ParsedChange, type PlannedChange } from "@/lib/work/organize-core";
import { resolveBoardColumns, resolvePriorities } from "@/lib/work/task-board";

type Row = Record<string, unknown> & { id: string };

const TASK_LIMIT = 2000;
const ITEM_LIMIT = 500;

async function loadWorkflow(db: DataClient, userId: string, projectId: string) {
  const { columns, priorities } = await getWorkflowOverrides(userId, projectId, db);
  return { columns: resolveBoardColumns(columns), priorities: resolvePriorities(priorities) };
}

const columnsOf = (type: string) =>
  [...new Set(["id", ORGANIZE_KINDS[type].title, ...Object.keys(ORGANIZE_KINDS[type].set.shape), ...(type === "task" ? ["is_done"] : [])])];

/** Everything in the project the caller may see (RLS), of the given types. Null when they can't see the project. */
export async function loadInventory(db: DataClient, userId: string, projectId: string, types: readonly string[]): Promise<Inventory | null> {
  const { data: project } = await db.from<Inventory["project"]>("projects").select("name, description").eq("id", projectId).maybeSingle();
  if (!project) return null;
  const [workflow, ...lists] = await Promise.all([
    loadWorkflow(db, userId, projectId),
    ...types.map(async (type) => {
      const task = type === "task";
      const { data, error } = await db
        .from<Row>(ORGANIZE_KINDS[type].table)
        .select([...columnsOf(type), ...(task ? ["parent_task_id", "assignee_id", "updated_at"] : [])].join(", "))
        .eq("project_id", projectId)
        .order(task ? "updated_at" : "created_at", { ascending: false })
        .limit(task ? TASK_LIMIT : ITEM_LIMIT);
      if (error) throw new Error(`Failed to load ${type} items: ${error.message}`);
      return [type, data] as const;
    }),
  ]);
  return { project, ...workflow, items: Object.fromEntries(lists) };
}

/** The named items as they are now, by id. An id from another project is simply missing. */
export async function currentItems(db: DataClient, projectId: string, wanted: readonly { type: string; id: string }[]): Promise<Map<string, Row>> {
  const types = [...new Set(wanted.map((item) => item.type))];
  const lists = await Promise.all(
    types.map(async (type) => {
      const { data, error } = await db
        .from<Row>(ORGANIZE_KINDS[type].table)
        .select(columnsOf(type).join(", "))
        .eq("project_id", projectId)
        .in("id", wanted.flatMap((item) => (item.type === type ? [item.id] : [])));
      if (error) throw new Error(`Failed to load ${type} items: ${error.message}`);
      return data.map((row) => [`${type} ${row.id}`, row] as const);
    })
  );
  return new Map(lists.flat());
}

/** Ties a parsed plan to the project's real items, so the person never approves something that can't happen. */
export async function resolvePlan(
  db: DataClient,
  userId: string,
  projectId: string,
  parsed: ParsedChange[]
): Promise<{ changes: PlannedChange[]; labels: Record<string, string> } | { error: string }> {
  const [{ columns, priorities }, items] = await Promise.all([
    loadWorkflow(db, userId, projectId),
    currentItems(db, projectId, parsed.flatMap((change) => [change, ...(change.op === "duplicate" ? [{ type: "task", id: change.of }] : [])])),
  ]);
  const labels: Record<string, string> = Object.fromEntries([...priorities.map(({ key, label }) => [key, label]), ...columns.map(({ status, label }) => [status, label])]);

  const changes: PlannedChange[] = [];
  for (const [index, change] of parsed.entries()) {
    const wrong = (error: string) => ({ error: `changes[${index}]: ${error}` });
    const row = items.get(`${change.type} ${change.id}`);
    if (!row) return wrong(`no ${change.type} ${change.id} in this project.`);
    const keep = change.op === "duplicate" ? items.get(`task ${change.of}`) : undefined;
    if (change.op === "duplicate" && !keep) return wrong(`no task ${change.of} in this project.`);
    if (change.op === "set" && change.type === "task") {
      const { status, priority } = change.set;
      if (status && !columns.some((column) => column.status === status)) return wrong(`status must be one of: ${columns.map((column) => column.status).join(", ")}.`);
      if (priority && !priorities.some((entry) => entry.key === priority)) return wrong(`priority must be one of: ${priorities.map((entry) => entry.key).join(", ")}.`);
    }
    const planned = planChange(change, row, keep);
    if (planned && "error" in planned) return wrong(planned.error);
    if (planned) changes.push(planned);
  }
  return changes.length ? { changes, labels } : { error: "Nothing to change - everything is already that way." };
}
