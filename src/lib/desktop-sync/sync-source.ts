import "server-only";

import type { DataClient } from "@/lib/data-client";
import { SYNC_TABLES, keyOf, type Row, type SyncPayload, type SyncTable, type SyncTablePayload } from "./sync-tables";

/**
 * The cloud end of Guidon Desktop's offline copy: one project's rows as the
 * signed-in user sees them (`db` is RLS-scoped), whole or changed since
 * `since`. See sync-tables.ts for the format.
 */

/** PostgREST answers at most 1000 rows a request on hosted installs. */
const PAGE = 1000;
/** Ids per `in` filter: hosted mode puts them in the URL. */
const IN_CHUNK = 100;

type Filter = (query: ReturnType<DataClient["from"]>) => ReturnType<DataClient["from"]>;

/** Every row matching `filter`, paged by the table's key so a large table isn't cut at the page size. */
async function readAll(db: DataClient, table: Pick<SyncTable, "name" | "key">, columns: string, filter: Filter): Promise<Row[]> {
  const single = table.key.length === 1 ? table.key[0] : null;
  const rows: Row[] = [];
  let after: unknown = null;
  for (;;) {
    let query = filter(db.from(table.name).select(columns));
    if (single) {
      if (after !== null) query = query.gt(single, after);
      query = query.order(single).limit(PAGE);
    }
    const { data, error } = await query;
    if (error) throw new Error(`${table.name}: ${error.message}`);
    rows.push(...(data as Row[]));
    // Composite-key tables are a project's handful of columns or priorities.
    if (!single || data.length < PAGE) return rows;
    after = (data[data.length - 1] as Row)[single];
  }
}

function chunks<T>(items: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += IN_CHUNK) out.push(items.slice(i, i + IN_CHUNK));
  return out;
}

/** null when the user can't see the project (or it doesn't exist). */
export async function readProjectForSync(db: DataClient, projectId: string, since: string | null): Promise<SyncPayload | null> {
  // Taken before reading: anything changed while reading is re-read next time.
  const now = new Date().toISOString();
  const { data: project, error } = await db
    .from<{ id: string; organization_id: string }>("projects")
    .select("id, organization_id")
    .eq("id", projectId)
    .maybeSingle();
  if (error) throw new Error(`projects: ${error.message}`);
  if (!project) return null;

  const tables: Record<string, SyncTablePayload> = {};
  let taskIds: string[] = [];
  for (const table of SYNC_TABLES) {
    const changedOnly = since !== null && table.changed !== null;
    const read = async (columns: string, extra: Filter = (q) => q): Promise<Row[]> => {
      if (table.scope === "task") {
        const parts = await Promise.all(chunks(taskIds).map((ids) => readAll(db, table, columns, (q) => extra(q.in("task_id", ids)))));
        return parts.flat();
      }
      const [column, value] =
        table.scope === "organization"
          ? [table.name === "organizations" ? "id" : "organization_id", project.organization_id]
          : [table.name === "projects" ? "id" : "project_id", projectId];
      return readAll(db, table, columns, (q) => extra(q.eq(column, value)));
    };

    const rows = changedOnly ? await read("*", (q) => q.gte(table.changed as string, since)) : await read("*");
    const payload: SyncTablePayload = { rows };
    if (table.changed !== null) {
      // Every key, so the desktop drops what was deleted since.
      payload.keys = changedOnly ? (await read(table.key.join(", "))).map((row) => keyOf(table, row)) : rows.map((row) => keyOf(table, row));
    }
    tables[table.name] = payload;
    if (table.name === "tasks") taskIds = payload.keys ?? [];
  }

  // Who the rows mention: members' names for assignees, authors and lists.
  const memberIds = [
    ...new Set(
      [...tables.organization_members.rows, ...tables.project_members.rows].map((row) => row.user_id as string)
    ),
  ];
  const profiles = (
    await Promise.all(
      chunks(memberIds).map((ids) => readAll(db, { name: "profiles", key: ["id"] }, "id, email, full_name, avatar_url", (q) => q.in("id", ids)))
    )
  ).flat();

  return { now, incremental: since !== null, project_id: projectId, organization_id: project.organization_id, tables, profiles };
}
