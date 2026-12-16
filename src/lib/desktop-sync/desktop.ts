import "server-only";

import { getPool } from "@/lib/db/pool";
import { applySyncPayload, forgetSyncedProject, keepNewProjects as keepProjects, type Query } from "./apply";
import { PROJECT_GONE, SYNC_TABLE_NAMES, payloadError, sinceFor, type SyncPayload } from "./sync-tables";
import { pendingKeys, readOutbox, settleOutbox } from "./outbox";
import { FILE_TABLES, MAX_MUTATIONS, type Mutation, type PushResult } from "./push-core";
import type { Row } from "./sync-tables";
import { getStorageProvider } from "@/lib/storage/provider";

/**
 * Guidon Desktop's local server keeping cloud projects on the computer
 * (docs/desktop-offline.md). Everything here runs only there:
 * GUIDON_DESKTOP_LOCAL is set by desktop/local-server/launch.mjs, and the
 * bookkeeping tables (src/db/desktop) exist only in its database. Queries go
 * through the server's own connection, which owns that database - the
 * replicated writes need it to switch triggers off.
 */

export function isDesktopLocal(): boolean {
  return process.env.GUIDON_DESKTOP_LOCAL === "1";
}

/** The server projects are copied from: the one Desktop's Settings name (launch.mjs passes it). */
export function cloudServerUrl(): string {
  return (process.env.GUIDON_SYNC_SERVER || "https://useguidon.com").replace(/\/+$/, "");
}

export interface CloudAccount {
  server_url: string;
  user_id: string;
  api_key: string;
  email: string | null;
  name: string | null;
  needs_login: boolean;
}

export interface SyncedProject {
  project_id: string;
  last_now: string | null;
  last_full: string | null;
  /** The tables the last full copy had: a desktop that learned new ones takes a full copy again. */
  full_tables: string | null;
  last_attempt: string | null;
  last_error: string | null;
}

async function query<T>(text: string, params: unknown[] = []): Promise<T[]> {
  return (await getPool().query(text, params)).rows as T[];
}

export async function getCloudAccount(): Promise<CloudAccount | null> {
  return (await query<CloudAccount>("SELECT * FROM guidon_desktop.cloud_account"))[0] ?? null;
}

export async function listSyncedProjects(): Promise<SyncedProject[]> {
  return query<SyncedProject>(
    "SELECT project_id, last_now::text, last_full::text, full_tables, last_attempt::text, last_error FROM guidon_desktop.synced_projects ORDER BY project_id"
  );
}

/**
 * Link this computer to the cloud account the key belongs to. The person is
 * the same one on both sides: their local account takes the cloud's user id,
 * so copied rows (assignee, author, membership) mean them, and RLS here lets
 * them see the copied projects. A local account made before linking, under
 * the same email or as the person signed in now, keeps its projects: the
 * cloud identity joins its organizations and projects with the same roles.
 */
export async function linkCloudAccount(
  account: Omit<CloudAccount, "needs_login">,
  previousUserId: string | null
): Promise<void> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const email = account.email?.toLowerCase() ?? null;
    const { rows: previous } = await client.query<{ id: string }>(
      "SELECT id FROM auth.users WHERE id <> $1 AND (id = $2 OR lower(email) = $3)",
      [account.user_id, previousUserId, email]
    );
    for (const { id } of previous) {
      // The address goes to the cloud identity below; the old account stays
      // (its rows still name it) under an address nobody can receive.
      await client.query("UPDATE auth.users SET email = $2 WHERE id = $1 AND lower(email) = $3", [id, `local-${id}@desktop.invalid`, email]);
    }
    await client.query(
      `INSERT INTO auth.users (id, email, email_confirmed_at, raw_user_meta_data)
       VALUES ($1, $2, now(), jsonb_build_object('full_name', $3::text))
       ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email`,
      [account.user_id, email, account.name]
    );
    for (const { id } of previous) {
      await client.query(
        `INSERT INTO public.organization_members (organization_id, user_id, role)
         SELECT organization_id, $2, role FROM public.organization_members WHERE user_id = $1
         ON CONFLICT DO NOTHING`,
        [id, account.user_id]
      );
      await client.query(
        `INSERT INTO public.project_members (project_id, user_id, role)
         SELECT project_id, $2, role FROM public.project_members WHERE user_id = $1
         ON CONFLICT DO NOTHING`,
        [id, account.user_id]
      );
    }
    await client.query(
      `INSERT INTO guidon_desktop.cloud_account (server_url, user_id, api_key, email, name)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (one) DO UPDATE SET server_url = EXCLUDED.server_url, user_id = EXCLUDED.user_id,
         api_key = EXCLUDED.api_key, email = EXCLUDED.email, name = EXCLUDED.name, linked_at = now(), needs_login = false`,
      [account.server_url, account.user_id, account.api_key, email, account.name]
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function setProjectSynced(projectId: string, synced: boolean): Promise<void> {
  if (synced) {
    await query("DELETE FROM guidon_desktop.skipped_projects WHERE project_id = $1", [projectId]);
    await query("INSERT INTO guidon_desktop.synced_projects (project_id) VALUES ($1) ON CONFLICT DO NOTHING", [projectId]);
    return;
  }
  // Stop keeping it: the local copy goes too, or it would sit there stale.
  await inReplica(async (run) => {
    await run("INSERT INTO guidon_desktop.skipped_projects (project_id) VALUES ($1) ON CONFLICT DO NOTHING", [projectId]);
    const { rows } = await run("SELECT organization_id FROM public.projects WHERE id = $1", [projectId]);
    if (rows[0]) await forgetSyncedProject(run, projectId, rows[0].organization_id as string);
    await run("DELETE FROM guidon_desktop.synced_projects WHERE project_id = $1", [projectId]);
    await run("DELETE FROM guidon_desktop.outbox WHERE project_id = $1", [projectId]);
    await run("DELETE FROM guidon_desktop.sync_issues WHERE project_id = $1", [projectId]);
  });
}

/** One transaction with the local triggers off - see apply.ts for why. */
async function inReplica(fn: (run: Query) => Promise<void>): Promise<void> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica");
    await fn((text, params) => client.query(text, params));
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

const TIMEOUT_MS = 60_000;
const FILE_TIMEOUT_MS = 10 * 60_000;

/** A request to the cloud as the linked person: GET, or POST with a JSON body or a form (files, which also get longer). */
export async function cloudFetch(account: Pick<CloudAccount, "server_url" | "api_key">, path: string, body?: unknown): Promise<Response> {
  const form = body instanceof FormData;
  return fetch(`${account.server_url}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      Authorization: `Bearer ${account.api_key}`,
      Accept: "application/json",
      ...(body === undefined || form ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : form ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(form || path.includes("/files?") ? FILE_TIMEOUT_MS : TIMEOUT_MS),
    cache: "no-store",
  });
}

/** Local edits waiting to be sent, per project. */
export async function pendingCounts(): Promise<Map<string, number>> {
  const rows = await query<{ project_id: string; n: number }>(
    "SELECT project_id::text, count(*)::int AS n FROM guidon_desktop.outbox GROUP BY project_id"
  );
  return new Map(rows.map((row) => [row.project_id, row.n]));
}

export interface SyncIssue {
  id: string;
  project_id: string;
  kind: "rejected" | "conflict" | "deleted";
  message: string;
  title: string | null;
  created_at: string;
}

export async function listSyncIssues(): Promise<SyncIssue[]> {
  return query<SyncIssue>(
    `SELECT id::text, project_id::text, kind, message, COALESCE(local->>'title', local->>'content', local->>'problem') AS title, created_at::text
       FROM guidon_desktop.sync_issues ORDER BY id DESC LIMIT 50`
  );
}

export async function dismissSyncIssues(): Promise<void> {
  await query("DELETE FROM guidon_desktop.sync_issues");
}

/** Send one project's local edits, in batches. Returns an error, or null when the outbox is empty. */
export async function pushProject(account: CloudAccount, projectId: string): Promise<string | null> {
  for (;;) {
    const client = await getPool().connect();
    try {
      const run: Query = (text, params) => client.query(text, params);
      const batch = await readOutbox(run, projectId, MAX_MUTATIONS);
      if (batch.entries.length === 0) return null;
      // A new file goes with its bytes (sendFile), after the rows it hangs off.
      const isFile = (m: Mutation | null) => m?.op === "insert" && m.table in FILE_TABLES;
      const mutations = batch.mutations.filter((m): m is Mutation => m !== null && !isFile(m));
      let stopped: string | null = null;

      let results: PushResult[] = [];
      if (mutations.length) {
        let response: Response;
        try {
          response = await cloudFetch(account, `/api/v1/sync/projects/${projectId}/push`, { mutations });
        } catch {
          return "offline";
        }
        if (response.status === 401) return "signed out";
        const body = (await response.json().catch(() => null)) as { results?: PushResult[]; error?: string } | null;
        if (!response.ok || !Array.isArray(body?.results)) return body?.error ?? `the server answered ${response.status}`;
        results = body.results;
      }
      for (const [i, mutation] of batch.mutations.entries()) {
        if (stopped || !isFile(mutation)) continue;
        const sent = await sendFile(account, projectId, mutation as Mutation, batch.current[i]);
        if (typeof sent === "string") stopped = sent;
        else results.push(sent);
      }

      await client.query("BEGIN");
      try {
        await settleOutbox(run, projectId, batch, results);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      }
      if (stopped) return stopped;
      // Answered only part of the batch: stop rather than send the rest again at once.
      if (results.length < batch.mutations.filter(Boolean).length) return "the server answered part of the changes";
    } finally {
      client.release();
    }
  }
}

/** One file made here, with its bytes: its push result, or "offline"/"signed out"/an error to stop on. */
async function sendFile(account: CloudAccount, projectId: string, mutation: Mutation, row: Row | null): Promise<PushResult | string> {
  const spec = FILE_TABLES[mutation.table];
  const missing: PushResult = { table: mutation.table, id: mutation.id, status: "rejected", message: "The file is missing on this computer." };
  if (!row || typeof row.storage_path !== "string") return missing;
  const blob = await (await getStorageProvider()).download(spec.bucket, row.storage_path).catch(() => null);
  if (!blob) return missing;

  const form = new FormData();
  form.set("table", mutation.table);
  form.set("id", mutation.id);
  form.set("fields", JSON.stringify(Object.fromEntries(spec.fields.map((field) => [field, row[field]]))));
  form.set("file", new File([blob], String(row.name ?? "file"), { type: String(row.mime_type ?? "application/octet-stream") }));
  let response: Response;
  try {
    response = await cloudFetch(account, `/api/v1/sync/projects/${projectId}/files`, form);
  } catch {
    return "offline";
  }
  if (response.status === 401) return "signed out";
  const body = (await response.json().catch(() => null)) as { result?: PushResult; error?: string } | null;
  if (response.ok && body?.result) return body.result;
  // A refusal of the request itself (too big, not allowed) is this file's answer.
  if (response.status >= 400 && response.status < 500) return { ...missing, message: body?.error ?? `the server answered ${response.status}` };
  return body?.error ?? `the server answered ${response.status}`;
}

/** Files fetched per pull: the rest come on the next ones, so a big project doesn't hold up the sync. */
const FILES_PER_PULL = 20;

/**
 * Bring the bytes of the project's files that aren't on this computer yet
 * (fetched_files, 003_files.sql), a few per pull. Files made here and not yet
 * sent are left alone. Stops quietly when offline; the next pull goes on.
 *
 * shortcut: nothing deletes a stored file here when the cloud's row goes (or
 * the project is removed from this computer); sweep storage against the file
 * rows if Desktop's disk use becomes a complaint.
 */
async function fetchFiles(account: CloudAccount, projectId: string): Promise<void> {
  const rows = await query<{ table_name: string; id: string; storage_path: string }>(
    `SELECT f.table_name, f.id::text, f.storage_path FROM (
        SELECT 'task_attachments' AS table_name, a.id, a.storage_path FROM public.task_attachments a
          JOIN public.tasks t ON t.id = a.task_id WHERE t.project_id = $1
        UNION ALL SELECT 'project_files', id, storage_path FROM public.project_files WHERE project_id = $1 AND storage_path IS NOT NULL
        UNION ALL SELECT 'project_references', id, storage_path FROM public.project_references WHERE project_id = $1
      ) f
      WHERE NOT EXISTS (SELECT 1 FROM guidon_desktop.fetched_files x WHERE x.storage_path = f.storage_path)
        AND NOT EXISTS (SELECT 1 FROM guidon_desktop.outbox o WHERE o.table_name = f.table_name AND o.row_id = f.id)
      LIMIT $2`,
    [projectId, FILES_PER_PULL]
  );
  const provider = await getStorageProvider();
  for (const row of rows) {
    let response: Response;
    try {
      response = await cloudFetch(account, `/api/v1/sync/projects/${projectId}/files?${new URLSearchParams({ table: row.table_name, id: row.id })}`);
    } catch {
      return;
    }
    if (response.status === 404) {
      await query("INSERT INTO guidon_desktop.fetched_files (storage_path, missing) VALUES ($1, true) ON CONFLICT DO NOTHING", [row.storage_path]);
      continue;
    }
    // One file the cloud or this disk can't serve right now waits for the next pull; the rest still come.
    if (!response.ok) continue;
    try {
      const bucket = FILE_TABLES[row.table_name].bucket;
      await provider.ensureBucket(bucket);
      await provider.upload(bucket, row.storage_path, new Uint8Array(await response.arrayBuffer()), { upsert: true });
      await query("INSERT INTO guidon_desktop.fetched_files (storage_path) VALUES ($1) ON CONFLICT DO NOTHING", [row.storage_path]);
    } catch (error) {
      console.error("Guidon Desktop: keeping a file failed", row.storage_path, error);
    }
  }
}

async function recordAttempt(projectId: string, error: string | null): Promise<void> {
  await query("UPDATE guidon_desktop.synced_projects SET last_attempt = now(), last_error = $2 WHERE project_id = $1", [projectId, error]);
}

/** Bring one kept project up to date. Errors are stored on its row as well as returned. */
export async function pullProject(account: CloudAccount, project: SyncedProject): Promise<string | null> {
  // Local edits go up first, so the copy that comes back already has them.
  const pushError = await pushProject(account, project.project_id);
  if (pushError === "signed out") {
    await query("UPDATE guidon_desktop.cloud_account SET needs_login = true");
    return pushError;
  }
  if (pushError === "offline") {
    await recordAttempt(project.project_id, pushError);
    return pushError;
  }
  // Any other push error: the pull is still safe (edits waiting here are left alone), and the error stays shown.
  const since = project.full_tables === SYNC_TABLE_NAMES ? sinceFor(project.last_now, project.last_full) : null;
  const search = new URLSearchParams({ tables: SYNC_TABLE_NAMES, ...(since ? { since } : {}) });
  let response: Response;
  try {
    response = await cloudFetch(account, `/api/v1/sync/projects/${project.project_id}?${search}`);
  } catch {
    const error = "offline";
    await recordAttempt(project.project_id, error);
    return error;
  }

  if (response.status === 401) {
    await query("UPDATE guidon_desktop.cloud_account SET needs_login = true");
    return "signed out";
  }
  const body = (await response.json().catch(() => null)) as (SyncPayload & { error?: string }) | null;
  if (response.status === 404 && body?.error === PROJECT_GONE) {
    // Deleted in the cloud, or the person lost access: the copy goes.
    await setProjectSynced(project.project_id, false);
    return null;
  }
  const payload = body;
  const invalid = response.ok ? payloadError(payload, project.project_id) : `the server answered ${response.status}`;
  if (invalid || !payload) {
    await recordAttempt(project.project_id, invalid ?? "no answer");
    return invalid;
  }

  await inReplica(async (run) => {
    await applySyncPayload(run, payload, await pendingKeys(run, project.project_id));
    await run(
      `UPDATE guidon_desktop.synced_projects
          SET last_now = $2, last_full = CASE WHEN $3 THEN last_full ELSE $2 END,
              full_tables = CASE WHEN $3 THEN full_tables ELSE $5 END, last_attempt = now(), last_error = $4
        WHERE project_id = $1`,
      [project.project_id, payload.now, payload.incremental, pushError, SYNC_TABLE_NAMES]
    );
  });
  await fetchFiles(account, project.project_id).catch((error) => console.error("Guidon Desktop: fetching files failed", error));
  return pushError;
}

/** Every cloud project the person can see is kept (apply.ts keepNewProjects). Offline or refused, nothing changes. */
async function keepNewProjects(account: CloudAccount): Promise<void> {
  let ids: string[];
  try {
    const response = await cloudFetch(account, "/api/v1/projects");
    if (!response.ok) return;
    ids = ((await response.json()) as { projects: { id: string }[] }).projects.map((project) => project.id);
  } catch {
    return;
  }
  await keepProjects((text, params) => getPool().query(text, params), ids);
}

let running: Promise<void> | null = null;

/** Pull every kept project; a call while one runs waits for that one instead of starting another. */
export function pullAll(): Promise<void> {
  running ??= (async () => {
    try {
      const account = await getCloudAccount();
      if (!account || account.needs_login) return;
      await keepNewProjects(account);
      for (const project of await listSyncedProjects()) {
        if ((await pullProject(account, project)) === "signed out") return;
      }
    } finally {
      running = null;
    }
  })();
  return running;
}

const EVERY_MS = 5 * 60 * 1000;

/** Started once per server process (instrumentation.ts): soon after start, then every few minutes. */
export function startDesktopSync(): void {
  if (!isDesktopLocal()) return;
  const tick = () => pullAll().catch((error) => console.error("[desktop-sync]", error));
  setTimeout(tick, 5_000);
  setInterval(tick, EVERY_MS).unref();
}
