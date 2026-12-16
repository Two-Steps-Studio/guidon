// Only relative imports: tests/db/desktop-sync.test.mjs loads this with Node's type stripping.
import type { Row } from "./sync-tables";
import { normalizeTags, normalizeUrl } from "../work/reference-fields";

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
  /** Who made a row is whoever sends it, never what the desktop says: RLS doesn't check it. */
  author?: string;
  /** A column naming who set a flag (`verified_by` for `verified`): the sender when the flag is set, else cleared. */
  stamps?: Readonly<Record<string, string>>;
  /** The same clean-up the web app's action does, or an error message. */
  clean?: (fields: Row) => Row | string;
}

const TASK_FIELDS = [
  "title", "description", "status", "priority", "tags", "due_date", "progress_percent", "assignee_id",
  "estimated_hours", "actual_hours", "sort_order", "parent_task_id", "recurrence_rule", "recurrence_interval",
] as const;
const ATTEMPT_FIELDS = ["problem", "approach", "outcome", "result", "failure_reason", "files_changed", "related_pr_url", "agent"] as const;
const TECHNOLOGY_FIELDS = ["name", "icon_slug", "version", "category", "description", "sort_order"] as const;
const SOURCE_FIELDS = ["source_type", "source_id", "title", "content", "url"] as const;
const DECISION_FIELDS = ["title", "description", "decision_type", "status", "made_at", "alternatives", "impact", "source_type", "source_id"] as const;
const MEMORY_FIELDS = ["content", "memory_type", "source_id", "verified", "verified_at", "confidence", "needs_review"] as const;
const PHASE_FIELDS = ["name", "description", "start_date", "planned_end_date", "actual_end_date", "status", "completion_percentage", "sort_order"] as const;
const ELEMENT_FIELDS = ["type", "x", "y", "width", "height", "content", "parent_id"] as const;
const EDGE_FIELDS = ["source_id", "target_id", "label", "type"] as const;

/**
 * Parents first: a comment's task, a memory's source, a note's board reach
 * the cloud before them; links between rows go last.
 */
export const PUSH_TABLES: Readonly<Record<string, PushTable>> = {
  tasks: { insert: ["id", "project_id", "recurred_from", ...TASK_FIELDS], update: TASK_FIELDS, author: "created_by" },
  task_comments: { insert: ["id", "task_id", "content"], update: ["content"], author: "author_id" },
  task_attempts: { insert: ["id", "task_id", ...ATTEMPT_FIELDS], update: ATTEMPT_FIELDS, author: "created_by" },
  technologies: { insert: ["id", "project_id", ...TECHNOLOGY_FIELDS], update: TECHNOLOGY_FIELDS },
  context_sources: { insert: ["id", "project_id", ...SOURCE_FIELDS], update: SOURCE_FIELDS, author: "author" },
  // made_by is who recorded the decision (decisions/actions.ts).
  context_decisions: { insert: ["id", "project_id", ...DECISION_FIELDS], update: DECISION_FIELDS, author: "made_by" },
  project_memory: {
    insert: ["id", "project_id", ...MEMORY_FIELDS],
    update: MEMORY_FIELDS,
    author: "created_by",
    stamps: { verified_by: "verified" },
  },
  roadmap_phases: { insert: ["id", "project_id", ...PHASE_FIELDS], update: PHASE_FIELDS, author: "created_by" },
  whiteboards: { insert: ["id", "project_id", "name"], update: ["name"] },
  whiteboard_elements: { insert: ["id", "board_id", ...ELEMENT_FIELDS], update: ELEMENT_FIELDS },
  whiteboard_edges: { insert: ["id", "project_id", "board_id", ...EDGE_FIELDS], update: EDGE_FIELDS },
  // Files are made through /files (FILE_TABLES), never by an insert here.
  task_attachments: { insert: [], update: [] },
  project_files: { insert: [], update: [] },
  project_references: { insert: [], update: ["caption", "tags", "source_url"], clean: cleanReference },
  // project_id is set by the cloud from the source row (migration 011).
  context_relations: {
    insert: ["id", "project_id", "source_type", "source_id", "target_type", "target_id", "relation_type", "metadata"],
    update: [],
    author: "created_by",
  },
};

/** A reference edit as references/actions.ts's updateReference takes it. */
function cleanReference(fields: Row): Row | string {
  const out: Row = { ...fields };
  if ("caption" in fields) out.caption = typeof fields.caption === "string" ? fields.caption.trim() || null : null;
  if ("tags" in fields) {
    if (!Array.isArray(fields.tags) || fields.tags.some((tag) => typeof tag !== "string")) return "Tags must be a list of words.";
    out.tags = normalizeTags(fields.tags as string[]);
  }
  if ("source_url" in fields) {
    const raw = typeof fields.source_url === "string" ? fields.source_url : "";
    out.source_url = normalizeUrl(raw);
    if (raw.trim() && !out.source_url) return "The source link must be an http(s) URL.";
  }
  return out;
}

/**
 * Rows that point at a stored file. A new one travels with its bytes to
 * /api/v1/sync/projects/<id>/files, where the cloud stores the file the way
 * its own upload does (checks, compression, plan limit) and picks the path;
 * edits and deletes go through /push like any row. `fields` are what the
 * desktop may say about a new one besides its name.
 */
export const FILE_TABLES: Readonly<Record<string, { bucket: "guidon-attachments" | "guidon-files"; fields: readonly string[] }>> = {
  task_attachments: { bucket: "guidon-attachments", fields: ["task_id"] },
  project_files: { bucket: "guidon-files", fields: [] },
  project_references: { bucket: "guidon-files", fields: ["caption", "tags", "source_url"] },
};

/**
 * What the cloud writes for `fields`: cleaned up as the web app's action
 * would, with the author on insert and stamps for the flags written. A
 * string is why it can't be written.
 */
export function stampedFields(table: string, op: "insert" | "update", fields: Row, userId: string): Row | string {
  const spec = PUSH_TABLES[table];
  const cleaned = spec.clean ? spec.clean(fields) : fields;
  if (typeof cleaned === "string") return cleaned;
  const out: Row = { ...cleaned };
  if (op === "insert" && spec.author) out[spec.author] = userId;
  for (const [column, flag] of Object.entries(spec.stamps ?? {})) {
    if (flag in fields) out[column] = fields[flag] ? userId : null;
  }
  return out;
}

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
    // The author is accepted (desktops up to 1.0.6 send it) and then replaced by the sender.
    const allowed: readonly (string | undefined)[] = m.op === "insert" ? [...table.insert, table.author] : table.update;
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
