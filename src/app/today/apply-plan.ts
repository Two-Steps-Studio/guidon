import "server-only";

import { projectResource, PROJECT_RESOURCES } from "@/lib/api/project-resources";
import { resourceOps } from "@/lib/api/project-resource-routes";
import { currentItems } from "@/lib/data/organize-project";
import { logActivity } from "@/lib/data/log-activity";
import { getWorkflowOverrides } from "@/lib/data/workflow";
import { dataClient, type DataClient } from "@/lib/data-client";
import { tr } from "@/lib/i18n/server-errors";
import { notifyOrganizationWebhooks } from "@/lib/webhooks/dispatch";
import { appChangeDetails, diffTaskFields } from "@/lib/work/app-changes-core";
import { ORGANIZE_KINDS, changedSince, type PlannedChange } from "@/lib/work/organize-core";
import { ensureNextOccurrence } from "@/lib/work/recurrence";
import type { SetupRequest } from "@/lib/work/setup-requests-core";
import { resolveBoardColumns } from "@/lib/work/task-board";

/** At once: quick for 100 changes without taking every database connection. */
const LANES = 5;
const GONE = "It no longer exists, or your role can't change it.";

type Run = { db: DataClient; userId: string; projectId: string; app: string | null; done: string };

/**
 * An approved plan (organize_project), carried out as the person. Each change
 * stands on its own: one whose item was edited or removed since the agent
 * looked is skipped and reported, never forced.
 */
export async function applyPlan(userId: string, request: SetupRequest, leftOut: readonly string[]): Promise<NonNullable<SetupRequest["result"]>> {
  const projectId = request.project_id ?? "";
  const changes = (request.payload.changes ?? []).filter((change) => !leftOut.includes(change.id));
  if (!changes.length) return { error: await tr("Nothing to update.") };
  const db = dataClient(userId);
  const [items, workflow] = await Promise.all([
    currentItems(db, projectId, changes.flatMap((change) => [change, ...(change.of ? [{ type: "task", id: change.of.id }] : [])])),
    getWorkflowOverrides(userId, projectId, db),
  ]);
  const run: Run = { db, userId, projectId, app: request.app_name, done: resolveBoardColumns(workflow.columns).find((column) => column.isDone)?.status ?? "done" };

  const skipped: { title: string; error: string }[] = [];
  const queue = [...changes];
  const lane = async () => {
    for (let change = queue.shift(); change; change = queue.shift()) {
      const row = items.get(`${change.type} ${change.id}`);
      let error: string | null;
      if (!row || (change.of && !items.has(`task ${change.of.id}`))) error = GONE;
      else if (changedSince(change, row)) error = "It changed after the plan was made.";
      else {
        try {
          error = await applyChange(run, change, row);
        } catch (cause) {
          console.error(`Plan ${request.id}, ${change.type} ${change.id}:`, cause);
          error = "It could not be saved.";
        }
      }
      if (error) skipped.push({ title: change.title, error });
    }
  };
  await Promise.all(Array.from({ length: LANES }, lane));

  const done = changes.length - skipped.length;
  if (done) await logActivity({ userId, action: "project_updated", projectId, entityType: "project", entityId: projectId, details: { via: "agent", organized: done } });
  return { project_id: projectId, done, skipped, ...(done ? {} : { error: await tr("None of these changes could be made: the project changed after the agent looked. It can ask again.") }) };
}

async function applyChange(run: Run, change: PlannedChange, row: Record<string, unknown>): Promise<string | null> {
  if (change.type === "task") return applyTask(run, change, row);
  const { db, projectId, userId } = run;

  const resource = PROJECT_RESOURCES.find((entry) => entry.noun === change.type);
  if (resource) {
    const ops = resourceOps(projectResource(resource.path), db, userId, projectId, "agent");
    const { status, body } = change.op === "delete" ? await ops.remove(change.id) : await ops.update(change.id, change.set);
    return status < 400 ? null : String(body.error);
  }

  const { data, error } = await db.from<{ id: string }>(ORGANIZE_KINDS[change.type].table).update(change.set ?? {}).eq("id", change.id).eq("project_id", projectId).select("id");
  return error ? error.message : data.length ? null : GONE;
}

/** Kept with the task like any app's change, so each one can be undone from the task itself. */
async function applyTask({ db, projectId, userId, app, done }: Run, change: PlannedChange, row: Record<string, unknown>): Promise<string | null> {
  // A closed duplicate must not repeat: the task that stays does.
  const patch = change.of ? { status: done, recurrence_rule: null, recurrence_interval: null } : change.set ?? {};
  const { data: task, error } = await db
    .from<{ id: string; title: string; status: string; is_done: boolean }>("tasks")
    .update(patch)
    .eq("id", change.id)
    .eq("project_id", projectId)
    .select("id, title, status, is_done")
    .maybeSingle();
  if (error) return error.message;
  if (!task) return GONE;

  if (change.of) await db.from("task_comments").insert({ task_id: change.id, author_id: userId, content: `Duplicate of "${change.of.title}".` });
  await logActivity({ userId, action: "task_updated", projectId, entityType: "task", entityId: change.id, details: appChangeDetails(app, diffTaskFields(row, patch)) });
  if (task.status !== row.status) {
    // Webhooks only: a tidy-up is no news for a Discord channel, and nothing to learn from.
    notifyOrganizationWebhooks(projectId, userId, task.is_done ? { kind: "completed", taskId: task.id, title: task.title } : { kind: "status_changed", taskId: task.id, title: task.title, status: task.status });
    if (task.is_done && !row.is_done) await ensureNextOccurrence(db, projectId, userId, task.id);
  }
  return null;
}
