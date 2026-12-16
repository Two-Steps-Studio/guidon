import "server-only";

import type { DataClient } from "@/lib/data-client";
import { hasDirectDatabase } from "@/lib/db/pool";
import { getOrgPlanLimits, isStorageLimitReached } from "@/lib/limits";
import { assertSafeStoragePath, getStorageProvider } from "@/lib/storage/provider";
import {
  deleteProjectFile,
  deleteTaskAttachment,
  getFileCategoryFromMimeType,
  getOrganizationStorageUsage,
  uploadProjectFile,
  uploadProjectReference,
  uploadTaskAttachment,
} from "@/lib/storage/storage";
import { FILE_TABLES, stampedFields, type PushResult } from "./push-core";
import type { Row } from "./sync-tables";

/**
 * The cloud end of Guidon Desktop's files (push-core.ts FILE_TABLES): a kept
 * file's bytes for the desktop, a file made on the desktop stored the way
 * the web app stores an upload, and the stored file of a row the desktop
 * deleted. Rows are read and written as the signed-in person (`db` is
 * RLS-scoped); the stored path always comes from a row, never the desktop.
 */

/** The file row, if it is in the project as this person sees it. */
async function fileRow(db: DataClient, projectId: string, table: string, id: string): Promise<Row | null> {
  const { data } = await db.from(table).select("*").eq("id", id).maybeSingle();
  const row = data as Row | null;
  if (!row || typeof row.storage_path !== "string") return null;
  if (table === "task_attachments") {
    const { data: task } = await db.from("tasks").select("id").eq("id", row.task_id).eq("project_id", projectId).maybeSingle();
    if (!task) return null;
  } else if (row.project_id !== projectId) {
    return null;
  }
  // Every upload path starts with the project (storage.ts); 077 holds rows to it.
  return row.storage_path.startsWith(`projects/${projectId}/`) ? row : null;
}

/** The stored file of one of the project's file rows, or null if there is none. */
export async function readSyncedFile(db: DataClient, projectId: string, table: string, id: string): Promise<Blob | null> {
  const spec = FILE_TABLES[table];
  const row = spec ? await fileRow(db, projectId, table, id) : null;
  if (!spec || !row) return null;
  const provider = await getStorageProvider();
  return provider.download(spec.bucket, assertSafeStoragePath(row.storage_path as string));
}

/** For applyMutations: a deleted row's file goes too, as in the web app's delete actions. */
export async function removeStoredFile(table: string, storagePath: string): Promise<void> {
  await (table === "task_attachments" ? deleteTaskAttachment(storagePath) : deleteProjectFile(storagePath));
}

export interface IncomingFile {
  table: string;
  id: string;
  /** FILE_TABLES[table].fields, as the desktop has them. */
  fields: Row;
  file: File;
}

/**
 * A file made on the desktop: stored like an upload from the web app, then
 * its row inserted under the desktop's id. Sent again after a lost answer,
 * an existing row is simply confirmed.
 */
export async function receiveFile(
  db: DataClient,
  userId: string,
  project: { id: string; organization_id: string },
  incoming: IncomingFile
): Promise<PushResult> {
  const { table, id, file } = incoming;
  const result = (status: "ok") => ({ table, id, status });
  const rejected = (message: string): PushResult => ({ table, id, status: "rejected", message });

  const { data: existing } = await db.from(table).select("id").eq("id", id).maybeSingle();
  if (existing) return (await fileRow(db, project.id, table, id)) ? result("ok") : rejected("The row belongs to another project.");

  const fields = stampedFields(table, "update", incoming.fields, userId);
  if (typeof fields === "string") return rejected(fields);
  const taskId = typeof fields.task_id === "string" ? fields.task_id : null;
  if (table === "task_attachments") {
    const { data: task } = taskId ? await db.from("tasks").select("id").eq("id", taskId).eq("project_id", project.id).maybeSingle() : { data: null };
    if (!task) return rejected("The task is not in this project.");
  }

  // Same plan check as the web app's uploads (hosted plans only).
  if (!hasDirectDatabase()) {
    const { planName, storageLimitBytes } = await getOrgPlanLimits(project.organization_id);
    const usage = await getOrganizationStorageUsage(project.organization_id);
    if (isStorageLimitReached(usage + file.size, storageLimitBytes)) {
      return rejected(`This upload would exceed your ${planName} plan's storage limit.`);
    }
  }

  let row: Row;
  let remove: () => Promise<unknown>;
  try {
    if (table === "task_attachments") {
      const stored = await uploadTaskAttachment(project.id, taskId as string, file, userId);
      row = { task_id: taskId, name: stored.name, storage_path: stored.path, size_bytes: stored.size_bytes, mime_type: stored.mime_type };
      remove = () => deleteTaskAttachment(stored.path);
    } else if (table === "project_files") {
      const category = getFileCategoryFromMimeType(file.type);
      const stored = await uploadProjectFile(project.id, file, category, userId);
      row = { project_id: project.id, name: file.name, storage_path: stored.path, category, size_bytes: file.size, mime_type: file.type || "application/octet-stream" };
      remove = () => deleteProjectFile(stored.path);
    } else {
      const stored = await uploadProjectReference(project.id, file, userId);
      row = { ...fields, project_id: project.id, name: file.name, storage_path: stored.path, size_bytes: file.size, mime_type: file.type };
      remove = () => deleteProjectFile(stored.path);
    }
  } catch (error) {
    return rejected(error instanceof Error ? error.message : "Upload failed.");
  }

  const { error } = await db.from(table).insert({ ...row, id, uploaded_by: userId }).select("id");
  if (error) {
    // Don't leave a stored file without its row, as the web app's uploads don't.
    await remove().catch(() => {});
    return rejected(error.message);
  }
  return result("ok");
}
