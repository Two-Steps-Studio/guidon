// Only relative imports: tests/db/desktop-sync.test.mjs loads this with Node's type stripping.
import type { Query } from "./apply";
import { PUSH_TABLES, mutationFor, type Mutation, type PushOp, type PushResult } from "./push-core";
import type { Row } from "./sync-tables";

/**
 * The desktop end of a push: the outbox (src/db/desktop/002_outbox.sql) read
 * into mutations, and the cloud's answer written back. `query` is the local
 * server's own connection (the outbox is outside RLS).
 */

export interface OutboxEntry {
  table_name: string;
  row_id: string;
  op: PushOp;
  base: Row | null;
  changed_at: string;
}

export interface OutboxBatch {
  entries: OutboxEntry[];
  /** Same order as `entries`; null where nothing the cloud takes changed. */
  mutations: (Mutation | null)[];
  /** The rows as they are here now, for the issues list. */
  current: (Row | null)[];
}

const TABLE_ORDER = Object.keys(PUSH_TABLES);

/** The project's next entries, parents' tables first, oldest first within a table. */
export async function readOutbox(query: Query, projectId: string, limit: number): Promise<OutboxBatch> {
  const { rows } = await query(
    `SELECT table_name, row_id::text, op, base, changed_at::text FROM guidon_desktop.outbox
      WHERE project_id = $1 ORDER BY array_position($2::text[], table_name), changed_at LIMIT $3`,
    [projectId, TABLE_ORDER, limit]
  );
  const entries = rows as unknown as OutboxEntry[];
  const current: (Row | null)[] = [];
  for (const entry of entries) {
    // table_name only ever holds a PUSH_TABLES name: the capture trigger writes its own table's.
    if (!PUSH_TABLES[entry.table_name]) throw new Error(`outbox: unknown table ${entry.table_name}`);
    const found = await query(`SELECT to_jsonb(t) AS row FROM public.${entry.table_name} t WHERE id = $1`, [entry.row_id]);
    current.push((found.rows[0]?.row as Row | undefined) ?? null);
  }
  return { entries, mutations: entries.map((entry, i) => mutationFor(entry, current[i])), current };
}

/**
 * What the person should hear of, as the issue's message: the cloud's reason
 * for a refusal, or the fields whose edit here lost to a later one in the
 * cloud. An edit here that won needs no note on this computer.
 */
function describe(result: PushResult): string | null {
  if (result.status === "rejected") return result.message;
  if (result.status === "deleted") return "";
  const lost = result.conflicts?.filter((c) => c.kept === "cloud").map((c) => c.field) ?? [];
  return lost.length ? lost.join(", ") : null;
}

/**
 * Write the cloud's answer back: an entry done (sent, refused or overtaken)
 * leaves the outbox unless the row changed again meanwhile, which keeps it
 * as an update from what was just sent. Anything the person should know of
 * goes to the issues list. Entries without a mutation (nothing to send) just
 * leave. Run inside one transaction.
 */
export async function settleOutbox(query: Query, projectId: string, batch: OutboxBatch, results: PushResult[]): Promise<void> {
  const byKey = new Map(results.map((result) => [`${result.table}:${result.id}`, result]));
  for (const [i, entry] of batch.entries.entries()) {
    const mutation = batch.mutations[i];
    const result = mutation ? byKey.get(`${entry.table_name}:${entry.row_id}`) : undefined;
    if (mutation && !result) continue; // not answered: try again next time

    const message = result ? describe(result) : null;
    if (result && message !== null) {
      const kind = result.status === "ok" ? "conflict" : result.status;
      await query(
        `INSERT INTO guidon_desktop.sync_issues (project_id, table_name, row_id, kind, message, local)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [projectId, entry.table_name, entry.row_id, kind, message, JSON.stringify(batch.current[i])]
      );
    }
    const where = "table_name = $1 AND row_id = $2 AND changed_at = $3::timestamptz";
    const { rows } = await query(`DELETE FROM guidon_desktop.outbox WHERE ${where} RETURNING 1`, [entry.table_name, entry.row_id, entry.changed_at]);
    if (rows.length === 0) {
      // Changed again while this was on the way: what was sent is the new base.
      await query(
        `UPDATE guidon_desktop.outbox SET base = $3, op = CASE WHEN op = 'insert' THEN 'update' ELSE op END
          WHERE table_name = $1 AND row_id = $2`,
        [entry.table_name, entry.row_id, JSON.stringify(batch.current[i])]
      );
    }
  }
}

/** Rows with an edit still waiting here, as `table:id`: a pull must not overwrite or drop them. */
export async function pendingKeys(query: Query, projectId: string): Promise<Set<string>> {
  const { rows } = await query("SELECT table_name || ':' || row_id AS key FROM guidon_desktop.outbox WHERE project_id = $1", [projectId]);
  return new Set(rows.map((row) => row.key as string));
}
