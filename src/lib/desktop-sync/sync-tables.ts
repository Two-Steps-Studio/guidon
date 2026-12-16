// Only type imports: loaded by tests/desktop-sync/sync.test.mjs with Node's type stripping.

/**
 * Guidon Desktop's offline copy of a cloud project (docs/desktop-offline.md):
 * which tables travel, how a project's rows are found in each, and the pure
 * checks and SQL both ends share. The cloud end is
 * /api/v1/sync/projects/[projectId] (sync-source.ts), the desktop end is
 * pull.ts.
 *
 * No change log is needed on the cloud: a table with a `changed` column sends
 * only rows changed since the last pull (with an overlap, so a transaction
 * that committed late is still caught), plus every id so the desktop can drop
 * what was deleted. The small tables are sent whole every time.
 */

export type SyncScope =
  /** The project's organization: `organization_id` (organizations: `id`). */
  | "organization"
  /** `project_id` (projects: `id`). */
  | "project"
  /** `task_id` of one of the project's tasks. */
  | "task"
  /** `board_id` of one of the project's whiteboards. */
  | "board";

/** The child scopes: the column naming the parent, and the parent's table (synced before them). */
export const PARENT_SCOPES = {
  task: { column: "task_id", table: "tasks" },
  board: { column: "board_id", table: "whiteboards" },
} as const;

export interface SyncTable {
  name: string;
  /** Primary key columns, the ON CONFLICT target. */
  key: readonly string[];
  scope: SyncScope;
  /** Column a row's last change is read from; null: the whole table is sent every pull. */
  changed: "updated_at" | "created_at" | null;
}

/**
 * Applied in this order (parents first), deleted from in reverse. Profiles
 * are not here: they belong to no project and are sent for the members only
 * (`profiles` in the payload), never deleted.
 */
export const SYNC_TABLES: readonly SyncTable[] = [
  { name: "organizations", key: ["id"], scope: "organization", changed: null },
  { name: "organization_members", key: ["id"], scope: "organization", changed: null },
  { name: "projects", key: ["id"], scope: "project", changed: null },
  { name: "project_members", key: ["id"], scope: "project", changed: null },
  { name: "project_board_columns", key: ["project_id", "status"], scope: "project", changed: null },
  { name: "project_task_priorities", key: ["project_id", "key"], scope: "project", changed: null },
  { name: "project_label_presets", key: ["id"], scope: "project", changed: null },
  { name: "tasks", key: ["id"], scope: "project", changed: "updated_at" },
  { name: "task_comments", key: ["id"], scope: "task", changed: "updated_at" },
  { name: "task_attempts", key: ["id"], scope: "task", changed: "created_at" },
  // No updated_at: small, sent whole.
  { name: "technologies", key: ["id"], scope: "project", changed: null },
  { name: "context_sources", key: ["id"], scope: "project", changed: "updated_at" },
  { name: "context_decisions", key: ["id"], scope: "project", changed: "updated_at" },
  { name: "project_memory", key: ["id"], scope: "project", changed: "updated_at" },
  { name: "roadmap_phases", key: ["id"], scope: "project", changed: "updated_at" },
  { name: "whiteboards", key: ["id"], scope: "project", changed: "updated_at" },
  { name: "whiteboard_elements", key: ["id"], scope: "board", changed: "updated_at" },
  { name: "whiteboard_edges", key: ["id"], scope: "project", changed: "updated_at" },
  // Files' rows; their bytes are fetched separately (desktop.ts fetchFiles). Only a reference's caption and tags change, with no updated_at.
  { name: "task_attachments", key: ["id"], scope: "task", changed: "created_at" },
  { name: "project_files", key: ["id"], scope: "project", changed: null },
  { name: "project_references", key: ["id"], scope: "project", changed: null },
  // Links between any of the above: last, and never edited, only made and removed.
  { name: "context_relations", key: ["id"], scope: "project", changed: "created_at" },
];

/**
 * What a request that names no tables gets: the tables Guidon Desktop up to
 * 1.0.6 knows (it refuses a payload with any other). Newer desktops send
 * `?tables=` with every name in SYNC_TABLES.
 */
const FIRST_TABLES = new Set([
  "organizations", "organization_members", "projects", "project_members", "project_board_columns",
  "project_task_priorities", "project_label_presets", "tasks", "task_comments", "task_attempts",
]);

/** The tables a pull asked for (`?tables=`, comma-separated), in SYNC_TABLES order; unknown names are ignored. */
export function tablesFor(requested: string | null): readonly SyncTable[] {
  const names = requested === null ? FIRST_TABLES : new Set(requested.split(","));
  return SYNC_TABLES.filter((table) => names.has(table.name));
}

/** The `tables` a desktop sends: every table it can apply. */
export const SYNC_TABLE_NAMES = SYNC_TABLES.map((table) => table.name).join(",");

/**
 * The sync endpoint's 404 body when the project is gone or no longer shared.
 * Only this drops the desktop's copy: a plain 404 (a server without the
 * endpoint, a proxy) must not.
 */
export const PROJECT_GONE = "Project not found.";

/** A late-committing transaction's rows carry its start time; re-read this far back. */
export const SYNC_OVERLAP_MS = 10 * 60 * 1000;
/** A full copy now and then heals anything an incremental pull could miss. */
export const FULL_SYNC_EVERY_MS = 24 * 60 * 60 * 1000;

export type Row = Record<string, unknown>;

export interface SyncTablePayload {
  rows: Row[];
  /** Every key in the project (tables with `changed` only), joined with ':' for composite keys. */
  keys?: string[];
}

export interface SyncPayload {
  /** The cloud's clock when it started reading - the next pull's `since`. */
  now: string;
  /** Whether rows were limited to those changed since `since`. */
  incremental: boolean;
  project_id: string;
  organization_id: string;
  tables: Record<string, SyncTablePayload>;
  profiles: Row[];
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Column names as Guidon's schema spells them; anything else is refused, never quoted into SQL. */
const IDENTIFIER_RE = /^[a-z_][a-z0-9_]{0,62}$/;

export function keyOf(table: Pick<SyncTable, "key">, row: Row): string {
  return table.key.map((column) => String(row[column])).join(":");
}

/** The `since` a pull sends: the previous answer's `now` minus the overlap, or none for a full copy. */
export function sinceFor(lastNow: string | null, lastFull: string | null, now = Date.now()): string | null {
  if (!lastNow || !lastFull || now - Date.parse(lastFull) >= FULL_SYNC_EVERY_MS) return null;
  const since = Date.parse(lastNow) - SYNC_OVERLAP_MS;
  return Number.isFinite(since) ? new Date(since).toISOString() : null;
}

/**
 * The cloud's answer, checked before anything reaches the database: the
 * expected project, known tables only, rows that are objects with their key
 * and scope column for this project, safe column names. Returns an error
 * message or null.
 */
export function payloadError(value: unknown, projectId: string): string | null {
  if (!value || typeof value !== "object") return "not an object";
  const payload = value as Partial<SyncPayload>;
  if (payload.project_id !== projectId) return "a different project";
  if (typeof payload.organization_id !== "string" || !UUID_RE.test(payload.organization_id)) return "no organization";
  if (typeof payload.now !== "string" || !Number.isFinite(Date.parse(payload.now))) return "no time";
  if (!payload.tables || typeof payload.tables !== "object") return "no tables";
  if (!Array.isArray(payload.profiles)) return "no profiles";

  const known = new Map(SYNC_TABLES.map((table) => [table.name, table]));
  const idsOf = (name: string) => {
    const data = payload.tables?.[name];
    return new Set<unknown>([...(data?.keys ?? []), ...(data?.rows ?? []).map((row) => row?.id)]);
  };
  const parentIds = { task: idsOf("tasks"), board: idsOf("whiteboards") };
  for (const [name, data] of Object.entries(payload.tables)) {
    const table = known.get(name);
    if (!table) return `unknown table ${name}`;
    if (!data || !Array.isArray(data.rows)) return `${name}: no rows`;
    if (data.keys !== undefined && (!Array.isArray(data.keys) || data.keys.some((key) => typeof key !== "string"))) {
      return `${name}: bad keys`;
    }
    for (const row of data.rows) {
      const error = rowError(table, row, payload as SyncPayload, parentIds);
      if (error) return `${name}: ${error}`;
    }
  }
  for (const row of payload.profiles) {
    if (!row || typeof row !== "object" || typeof row.id !== "string" || !UUID_RE.test(row.id)) return "profiles: bad row";
    if (Object.keys(row).some((column) => !IDENTIFIER_RE.test(column))) return "profiles: bad column";
  }
  return null;
}

function rowError(table: SyncTable, row: unknown, payload: SyncPayload, parentIds: Record<keyof typeof PARENT_SCOPES, Set<unknown>>): string | null {
  if (!row || typeof row !== "object" || Array.isArray(row)) return "bad row";
  const record = row as Row;
  if (Object.keys(record).some((column) => !IDENTIFIER_RE.test(column))) return "bad column";
  if (table.key.some((column) => record[column] === undefined || record[column] === null)) return "row without its key";
  // A row must belong where it is applied: the desktop deletes by the same scope.
  if (table.scope === "organization") {
    const org = table.name === "organizations" ? record.id : record.organization_id;
    if (org !== payload.organization_id) return "row of another organization";
  } else if (table.scope === "project") {
    const project = table.name === "projects" ? record.id : record.project_id;
    if (project !== payload.project_id) return "row of another project";
  } else if (!parentIds[table.scope].has(record[PARENT_SCOPES[table.scope].column])) {
    return `row of a ${table.scope} outside the project`;
  }
  return null;
}

const quote = (identifier: string) => {
  if (!IDENTIFIER_RE.test(identifier)) throw new Error(`Refusing column name ${identifier}`);
  return `"${identifier}"`;
};

/**
 * Upsert of `rows` into `table`, limited to the columns this database has
 * (an older or newer cloud may send others). One parameter: the rows as JSON.
 */
export function upsertSql(table: Pick<SyncTable, "name" | "key">, rows: Row[], localColumns: readonly string[]): string | null {
  const local = new Set(localColumns);
  const sent = new Set(rows.flatMap((row) => Object.keys(row)));
  const columns = [...local].filter((column) => sent.has(column));
  if (columns.length === 0 || table.key.some((column) => !columns.includes(column))) return null;
  const list = columns.map(quote).join(", ");
  const updates = columns.filter((column) => !table.key.includes(column));
  const conflict = updates.length
    ? `DO UPDATE SET ${updates.map((column) => `${quote(column)} = EXCLUDED.${quote(column)}`).join(", ")}`
    : "DO NOTHING";
  return `INSERT INTO public.${quote(table.name)} (${list})
SELECT ${list} FROM jsonb_populate_recordset(NULL::public.${quote(table.name)}, $1::jsonb)
ON CONFLICT (${table.key.map(quote).join(", ")}) ${conflict}`;
}

/**
 * Deletes the project's rows of `table` whose key isn't in $3 (text[]).
 * $1 is the project id, $2 its organization id. Only tables the payload
 * fully describes reach this: the small ones, or a changed-since table with
 * its `keys`.
 */
export function deleteMissingSql(table: SyncTable): string {
  const key = table.key.length === 1 ? `${quote(table.key[0])}::text` : `concat_ws(':', ${table.key.map(quote).join(", ")})`;
  const scope =
    table.scope === "organization"
      ? table.name === "organizations" ? `"id" = $2` : `"organization_id" = $2`
      : table.scope === "project"
        ? table.name === "projects" ? `"id" = $1` : `"project_id" = $1`
        : `${quote(PARENT_SCOPES[table.scope].column)} IN (SELECT "id" FROM public.${quote(PARENT_SCOPES[table.scope].table)} WHERE "project_id" = $1)`;
  // $1/$2 are referenced in every statement so the parameter list is the same.
  return `DELETE FROM public.${quote(table.name)} WHERE ${scope} AND $1::uuid IS NOT NULL AND $2::uuid IS NOT NULL AND NOT (${key} = ANY($3::text[]))`;
}
