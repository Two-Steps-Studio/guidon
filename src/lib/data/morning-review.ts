import "server-only";

import { dataClient } from "@/lib/data-client";
import { getPinnedTaskIds } from "@/lib/data/pinned-tasks";
import { listSetupRequests } from "@/lib/data/setup-requests";
import { getWorkflowOverridesFor } from "@/lib/data/workflow";
import { REPORT_TAGS } from "@/lib/api/game-report";
import { APPROVAL_COLUMNS, effectiveStatus, type ApprovalRequest } from "@/lib/work/agent-approvals-core";
import { buildDeck, dayCandidates, type ReviewTask } from "@/lib/work/morning-review-core";
import { resolveBoardColumns } from "@/lib/work/task-board";

const TASK_COLUMNS = "id, project_id, title, status, is_done, priority, tags, due_date, assignee_id, created_by, created_at, recurrence_rule";

export type ReviewProject = {
  id: string;
  name: string;
  color: string | null;
  /** The board's own columns a card moves to; null when the project hides them all. */
  todo: string | null;
  doing: string | null;
  done: string;
};

export type DoneItem = { id: string; projectId: string; title: string; by: string | null };

/** Everything /today shows, across the active projects the person works in (RLS on top). */
export async function loadMorningReview(userId: string, since: Date) {
  const db = dataClient(userId);
  const [{ data: memberships }, setups] = await Promise.all([
    db
      .from<{ project_id: string; role: string }>("project_members")
      .select("project_id, role")
      .eq("user_id", userId)
      .in("role", ["owner", "admin", "developer"]),
    listSetupRequests(db, userId),
  ]);
  // In the order they were asked: a later one may build on an earlier one.
  const asked = setups.filter((request) => request.status === "pending").reverse();
  const { data: active } = memberships.length
    ? await db.from<{ id: string; name: string; color: string | null }>("projects").select("id, name, color").in("id", memberships.map((row) => row.project_id)).eq("status", "active")
    : { data: [] };
  const ids = active.map((project) => project.id);
  if (ids.length === 0 && asked.length === 0) return null;
  const managed = new Set(memberships.filter((row) => row.role !== "developer" && ids.includes(row.project_id)).map((row) => row.project_id));

  const tasks = () => db.from<ReviewTask>("tasks").select(TASK_COLUMNS).in("project_id", ids);
  const [approvals, inReview, mine, fresh, done, pinned, workflows] = await Promise.all([
    managed.size
      ? db.from<ApprovalRequest>("agent_approval_requests").select(APPROVAL_COLUMNS).in("project_id", [...managed]).eq("status", "pending").order("expires_at", { ascending: true }).limit(20)
      : { data: [] },
    tasks().eq("status", "review").is("parent_task_id", null).order("updated_at", { ascending: true }).limit(50),
    tasks().eq("assignee_id", userId).eq("is_done", false).order("due_date", { ascending: true, nullsFirst: false }).limit(200),
    tasks().eq("is_done", false).is("parent_task_id", null).gte("created_at", since.toISOString()).order("created_at", { ascending: false }).limit(100),
    db
      .from<{ id: string; project_id: string; title: string; assignee_id: string | null }>("tasks")
      .select("id, project_id, title, assignee_id")
      .in("project_id", ids)
      .eq("is_done", true)
      .is("parent_task_id", null)
      .gte("done_at", since.toISOString())
      .order("done_at", { ascending: false })
      .limit(100),
    getPinnedTaskIds(userId),
    getWorkflowOverridesFor(userId, ids, db),
  ]);

  // Self-hosted, the driver answers timestamps as Date.
  const plain = (task: ReviewTask): ReviewTask => ({ ...task, due_date: task.due_date && new Date(task.due_date).toISOString() });
  const myOpen = mine.data.map(plain);
  const all = new Map([...inReview.data.map(plain), ...myOpen, ...fresh.data.map(plain)].map((task) => [task.id, task]));
  const deck = buildDeck({
    setups: asked,
    approvals: approvals.data.filter((approval) => effectiveStatus(approval) === "pending"),
    tasks: [...all.values()],
    userId,
    managed,
    reportTags: REPORT_TAGS,
    today: new Date().toISOString().slice(0, 10),
  });

  const people = [...new Set(done.data.slice(0, 5).flatMap((task) => (task.assignee_id ? [task.assignee_id] : [])))];
  const { data: profiles } = people.length ? await db.from<{ id: string; full_name: string | null }>("profiles").select("id, full_name").in("id", people) : { data: [] };
  const names = new Map(profiles.map((profile) => [profile.id, profile.full_name]));

  const projects: Record<string, ReviewProject> = {};
  for (const project of active) {
    const columns = resolveBoardColumns(workflows.get(project.id)?.columns ?? []);
    const pick = (...wanted: string[]) => wanted.find((status) => columns.some((column) => column.status === status)) ?? null;
    projects[project.id] = {
      ...project,
      todo: pick("todo", "in_progress"),
      doing: pick("in_progress", "todo"),
      done: columns.find((column) => column.isDone)?.status ?? "done",
    };
  }

  return {
    ...deck,
    projects,
    candidates: dayCandidates(myOpen, 30),
    pinned: pinned.filter((id) => mine.data.some((task) => task.id === id)),
    doneCount: done.data.length,
    done: done.data.slice(0, 5).map((task): DoneItem => ({ id: task.id, projectId: task.project_id, title: task.title, by: task.assignee_id ? names.get(task.assignee_id) ?? null : null })),
    newCount: fresh.data.length,
  };
}

export type MorningReview = NonNullable<Awaited<ReturnType<typeof loadMorningReview>>>;
