/**
 * The morning review (/today): which cards a person goes through, in what
 * order, and which tasks are offered for the day. Pure -
 * tests/app-changes.test.mjs runs it directly.
 */

export type ReviewTask = {
  id: string;
  project_id: string;
  title: string;
  status: string;
  is_done: boolean;
  priority: string;
  tags: string[] | null;
  due_date: string | null;
  assignee_id: string | null;
  created_by: string | null;
  created_at: string | Date;
  recurrence_rule: string | null;
};

export type ReviewCard<Approval, Setup> =
  | { kind: "setup"; id: string; setup: Setup }
  | { kind: "approval"; id: string; approval: Approval }
  | { kind: "review" | "overdue" | "report"; id: string; task: ReviewTask };

/** A review takes a minute or two; whatever is over this waits on the board. */
export const DECK_LIMIT = 15;
export const DAY_PLAN_SIZE = 3;

const DAY_MS = 86_400_000;

/** News starts at the last review, a day ago for a first one, and never more than a week back. */
export function reviewSince(cookie: string | undefined, now = Date.now()): Date {
  const last = Number(cookie);
  const start = Number.isFinite(last) && last > 0 && last <= now ? last : now - DAY_MS;
  return new Date(Math.max(start, now - 7 * DAY_MS));
}

const isOverdue = (task: ReviewTask, today: string) => task.due_date !== null && task.due_date.slice(0, 10) < today;

/** Someone is waiting for an answer first, then your own late work, then what just came in. */
export function buildDeck<Approval extends { id: string; task_id: string | null }, Setup extends { id: string }>(input: {
  /** What the person's own agents ask to create or set up. */
  setups: readonly Setup[];
  approvals: readonly Approval[];
  tasks: readonly ReviewTask[];
  userId: string;
  /** Projects where the person decides for others: anything in review there is theirs to look at. */
  managed: ReadonlySet<string>;
  reportTags: readonly string[];
  today: string;
}): { cards: ReviewCard<Approval, Setup>[]; left: number } {
  const { approvals, userId, managed, reportTags, today } = input;
  const asked = new Set(approvals.map((approval) => approval.task_id));
  const tasks = input.tasks.filter((task) => !task.is_done && !asked.has(task.id));
  const mine = (task: ReviewTask) => task.assignee_id === userId;

  const review = tasks.filter((task) => task.status === "review" && (mine(task) || task.created_by === userId || managed.has(task.project_id)));
  const overdue = tasks.filter((task) => task.status !== "review" && mine(task) && isOverdue(task, today)).sort((a, b) => a.due_date!.localeCompare(b.due_date!));
  const reports = tasks.filter((task) => task.status === "backlog" && !task.assignee_id && task.tags?.some((tag) => reportTags.includes(tag)));

  const cards: ReviewCard<Approval, Setup>[] = [
    ...input.setups.map((setup) => ({ kind: "setup" as const, id: setup.id, setup })),
    ...approvals.map((approval) => ({ kind: "approval" as const, id: approval.id, approval })),
    ...review.map((task) => ({ kind: "review" as const, id: task.id, task })),
    ...overdue.map((task) => ({ kind: "overdue" as const, id: task.id, task })),
    ...reports.map((task) => ({ kind: "report" as const, id: task.id, task })),
  ];
  return { cards: cards.slice(0, DECK_LIMIT), left: Math.max(0, cards.length - DECK_LIMIT) };
}

const PRIORITY_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };

/** What to offer for today: started work, then the nearest dates, then priority. */
export function dayCandidates(tasks: readonly ReviewTask[], limit = 8): ReviewTask[] {
  const started = (task: ReviewTask) => (task.status === "in_progress" ? 0 : 1);
  return tasks
    .filter((task) => !task.is_done && task.status !== "review")
    .sort(
      (a, b) =>
        started(a) - started(b) ||
        (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999") ||
        (PRIORITY_RANK[a.priority] ?? 2) - (PRIORITY_RANK[b.priority] ?? 2)
    )
    .slice(0, limit);
}

/** "YYYY-MM-DD" in the person's own time zone, `days` from now. */
export function localDate(days = 0, now = new Date()): string {
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
