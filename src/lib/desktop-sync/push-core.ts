// Only type imports: tests/db/desktop-sync.test.mjs loads this with Node's type stripping.
import type { Row } from "./sync-tables";

/**
 * Guidon Desktop sending local edits of a kept cloud project to the cloud
 * (docs/desktop-offline.md, phase 3). The desktop's outbox
 * (src/db/desktop/002_outbox.sql) holds one entry per changed row; it becomes
 * a Mutation here, the cloud (push-target.ts) applies it as the signed-in
 * person, so RLS, the tables' checks and triggers decide what is allowed.
 *
 * Conflicts are per field: a field only this computer changed is written; a
 * field someone also changed in the cloud since keeps the later edit, and
 * the desktop lists what it lost. A row deleted on either side stays deleted.
 */

export type PushOp = "insert" | "update" | "delete";

export interface PushTable {
  /** Columns a row made on the desktop may carry. */
  insert: readonly string[];
  /** Columns an edit may change. */
  update: readonly string[];
}

const TASK_FIELDS = [
  "title", "description", "status", "priority", "tags", "due_date", "progress_percent", "assignee_id",
  "estimated_hours", "actual_hours", "sort_order", "parent_task_id", "recurrence_rule", "recurrence_interval",
] as const;
const ATTEMPT_FIELDS = ["problem", "approach", "outcome", "result", "failure_reason", "files_changed", "related_pr_url", "agent"] as const;

/** Parents first: a comment's task reaches the cloud before the comment. */
export const PUSH_TABLES: Readonly<Record<string, PushTable>> = {
  tasks: { insert: ["id", "project_id", "created_by", "recurred_from", ...TASK_FIELDS], update: TASK_FIELDS },
  task_comments: { insert: ["id", "task_id", "author_id", "content"], update: ["content"] },
  task_attempts: { insert: ["id", "task_id", "created_by", ...ATTEMPT_FIELDS], update: ATTEMPT_FIELDS },
};

export interface Mutation {
  table: string;
  id: string;
  op: PushOp;
  /** insert: the row; update: the changed fields' new values. */
  fields?: Row;
  /** update: those fields' values before this computer changed them. */
  base?: Row;
  /** When this computer last changed the row (ISO). */
  at: string;
}

export interface Conflict {
  field: string;
  /** Whose value the row has now. */
  kept: "desktop" | "cloud";
  desktop: unknown;
  cloud: unknown;
}

export type PushResult =
  | { table: string; id: string; status: "ok"; conflicts?: Conflict[] }
  /** Changed here, deleted in the cloud: the delete wins. */
  | { table: string; id: string; status: "deleted" }
  | { table: string; id: string; status: "rejected"; message: string };

export const MAX_MUTATIONS = 100;

/** Same value, allowing for the two databases printing a time differently. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a == null || b == null) return a == b;
  if (typeof a === "string" && typeof b === "string") {
    const iso = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/;
    return iso.test(a) && iso.test(b) && Date.parse(a.replace(" ", "T")) === Date.parse(b.replace(" ", "T"));
  }
  if (typeof a === "number" || typeof b === "number") return Number(a) === Number(b);
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * The mutation for one outbox entry, from the row as it is here now (null if
 * deleted). null when nothing the cloud takes changed (only local columns).
 */
export function mutationFor(
  entry: { table_name: string; row_id: string; op: PushOp; base: Row | null; changed_at: string },
  current: Row | null
): Mutation | null {
  const table = PUSH_TABLES[entry.table_name];
  if (!table) return null;
  const at = new Date(entry.changed_at).toISOString();
  const base = { table: entry.table_name, id: entry.row_id, at };
  if (entry.op === "delete" || !current) return entry.op === "insert" ? null : { ...base, op: "delete" };
  if (entry.op === "insert") return { ...base, op: "insert", fields: pick(current, table.insert) };

  const changed = table.update.filter((field) => !sameValue(current[field], entry.base?.[field]));
  if (changed.length === 0) return null;
  return { ...base, op: "update", fields: pick(current, changed), base: pick(entry.base ?? {}, changed) };
}

function pick(row: Row, fields: readonly string[]): Row {
  return Object.fromEntries(fields.filter((field) => field in row).map((field) => [field, row[field]]));
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The request, checked before anything is written: known tables and columns only, sane ids and times. */
export function mutationsError(value: unknown): string | null {
  if (!Array.isArray(value)) return "`mutations` must be a list.";
  if (value.length > MAX_MUTATIONS) return `At most ${MAX_MUTATIONS} mutations a request.`;
  for (const [index, item] of value.entries()) {
    const m = item as Partial<Mutation> | null;
    const at = `mutations[${index}]`;
    const table = m && typeof m.table === "string" ? PUSH_TABLES[m.table] : undefined;
    if (!m || !table) return `${at}: unknown table.`;
    if (typeof m.id !== "string" || !UUID_RE.test(m.id)) return `${at}: bad id.`;
    if (typeof m.at !== "string" || !Number.isFinite(Date.parse(m.at))) return `${at}: bad time.`;
    if (m.op === "delete") continue;
    if (m.op !== "insert" && m.op !== "update") return `${at}: bad op.`;
    const allowed = m.op === "insert" ? table.insert : table.update;
    for (const part of [m.fields, m.op === "update" ? m.base : {}]) {
      if (!part || typeof part !== "object" || Array.isArray(part)) return `${at}: bad fields.`;
      const extra = Object.keys(part).find((field) => !allowed.includes(field));
      if (extra) return `${at}: ${extra} can't be sent.`;
    }
    if (m.op === "insert" && m.fields?.id !== m.id) return `${at}: id differs from the row's.`;
  }
  return null;
}

/**
 * Which of an update's fields to write over the cloud row. A field the
 * cloud still has at the desktop's base value is the desktop's to change; a
 * field changed on both sides goes to whichever edit is later.
 */
export function planUpdate(mutation: Mutation, cloud: Row): { write: Row; conflicts: Conflict[] } {
  const write: Row = {};
  const conflicts: Conflict[] = [];
  const desktopLater = Date.parse(mutation.at) > Date.parse(String(cloud.updated_at ?? cloud.created_at ?? 0));
  for (const [field, value] of Object.entries(mutation.fields ?? {})) {
    if (sameValue(cloud[field], value)) continue;
    if (sameValue(cloud[field], mutation.base?.[field])) {
      write[field] = value;
      continue;
    }
    if (desktopLater) write[field] = value;
    conflicts.push({ field, kept: desktopLater ? "desktop" : "cloud", desktop: value, cloud: cloud[field] });
  }
  return { write, conflicts };
}
