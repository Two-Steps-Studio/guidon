// Only relative imports: tests/db/desktop-sync.test.mjs loads this with Node's type stripping.
import { SYNC_TABLES, deleteMissingSql, keyOf, upsertSql, type Row, type SyncPayload } from "./sync-tables";

/**
 * Writes a cloud project's rows (a checked SyncPayload) into Guidon
 * Desktop's local database. `query` must run inside one transaction that has
 * `SET LOCAL session_replication_role = replica`: the rows are already the
 * result of the cloud's triggers and checks, so the local ones (revision
 * bumps, activity events, owner protection, foreign keys between rows that
 * arrive in any order) must not run on them again. The same switch is what
 * keeps these writes out of anything that captures local edits.
 */
export type Query = (sql: string, params?: unknown[]) => Promise<{ rows: Row[] }>;

/** The columns this database has, per table: a cloud on another version may send more or fewer. */
async function localColumns(query: Query, tables: string[]): Promise<Map<string, string[]>> {
  const { rows } = await query(
    `SELECT c.relname AS table, array_agg(a.attname::text ORDER BY a.attnum) AS columns
       FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
      WHERE c.relnamespace = 'public'::regnamespace AND c.relname = ANY($1::text[])
        AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = ''
      GROUP BY c.relname`,
    [tables]
  );
  return new Map(rows.map((row) => [row.table as string, row.columns as string[]]));
}

/**
 * `pending` (`table:id`, outbox.ts) are rows edited here and not yet in the
 * cloud: left as they are, neither overwritten nor dropped as missing.
 */
export async function applySyncPayload(query: Query, payload: SyncPayload, pending: ReadonlySet<string> = new Set()): Promise<void> {
  const columns = await localColumns(query, [...SYNC_TABLES.map((table) => table.name), "profiles"]);
  const params = [payload.project_id, payload.organization_id];
  // Without its organization (a project-only member can't read it), the
  // organization's rows here may belong to other copied projects: keep them.
  const hasOrganization = (payload.tables.organizations?.rows.length ?? 0) > 0;

  // Only what anyone in the project may see of a person, and never their own
  // local preferences (pins, locale) the desktop keeps for itself.
  const profiles = payload.profiles.map(({ id, email, full_name, avatar_url }) => ({ id, email, full_name, avatar_url }));
  const profileSql = profiles.length ? upsertSql({ name: "profiles", key: ["id"] }, profiles, columns.get("profiles") ?? []) : null;
  if (profileSql) await query(profileSql, [JSON.stringify(profiles)]);

  for (const table of SYNC_TABLES) {
    const rows = (payload.tables[table.name]?.rows ?? []).filter((row) => !pending.has(`${table.name}:${keyOf(table, row)}`));
    const sql = rows.length ? upsertSql(table, rows, columns.get(table.name) ?? []) : null;
    if (sql) await query(sql, [JSON.stringify(rows)]);
  }

  // Children before parents, so a task's comments go while the task still
  // says which project they were in.
  for (const table of [...SYNC_TABLES].reverse()) {
    const data = payload.tables[table.name];
    if (!data || (table.scope === "organization" && !hasOrganization)) continue;
    // Small tables come whole; the others list every key. No list, no deletes.
    const keys = table.changed === null ? data.rows.map((row) => keyOf(table, row)) : data.keys;
    const kept = [...pending].filter((key) => key.startsWith(`${table.name}:`)).map((key) => key.slice(table.name.length + 1));
    if (keys) await query(deleteMissingSql(table), [...params, [...keys, ...kept]]);
  }
}

/** The cloud no longer shows the project (deleted, or access removed): drop the copy, keep the organization. */
export async function forgetSyncedProject(query: Query, projectId: string, organizationId: string): Promise<void> {
  for (const table of [...SYNC_TABLES].reverse()) {
    if (table.scope !== "organization") await query(deleteMissingSql(table), [projectId, organizationId, []]);
  }
}

/**
 * Keep the cloud projects in `ids` on this computer, except the ones the
 * person stopped keeping (guidon_desktop.skipped_projects): new projects
 * follow by themselves, a removed one stays removed.
 */
export async function keepNewProjects(query: Query, ids: string[]): Promise<void> {
  await query(
    `INSERT INTO guidon_desktop.synced_projects (project_id)
     SELECT id FROM unnest($1::uuid[]) AS id
     WHERE id NOT IN (SELECT project_id FROM guidon_desktop.skipped_projects)
     ON CONFLICT DO NOTHING`,
    [ids]
  );
}
