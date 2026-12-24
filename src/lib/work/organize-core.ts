import { z } from "zod";
import { PROJECT_RESOURCES } from "@/lib/api/project-resources";
import { normalizeText } from "@/lib/search/task-search-core";
import { same } from "@/lib/work/setup-requests-core";
import { formatCleanupReport, reviewTasks, similarTitles, type CleanupTask } from "@/lib/work/task-cleanup-core";

/**
 * Tidying a whole project in one go (MCP organize_project): what an agent is
 * shown, the plan it sends back, and what of that plan would really change.
 * Nothing here writes. Pure - tests/app-changes.test.mjs runs it directly.
 */

/** Changes one plan may carry: as many as a person can still read before approving. */
export const ORGANIZE_MAX = 100;
/** Characters of one inventory page - about what an MCP client takes in one result. */
const PAGE_CHARS = 40_000;
const REASON_MAX = 2000;

export type OrganizeKind = {
  table: string;
  /** The column that names an item. */
  title: string;
  set: z.ZodObject<z.ZodRawShape>;
  /** Tasks, files and images are never deleted by a plan: that loses comments, subtasks or the file itself. */
  canDelete: boolean;
};

const text = (max: number) => z.string().trim().max(max);
const key = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);
const tags = z.array(text(50).min(1)).max(20);

export const ORGANIZE_KINDS: Record<string, OrganizeKind> = {
  task: {
    table: "tasks",
    title: "title",
    set: z
      .object({
        title: text(300).min(1),
        description: text(20000).nullable(),
        status: key,
        priority: key,
        due_date: z.union([z.iso.date(), z.iso.datetime({ offset: true })]).nullable(),
        tags,
      })
      .partial()
      .strict(),
    canDelete: false,
  },
  file: {
    table: "project_files",
    title: "name",
    set: z.object({ name: text(255).min(1), category: z.enum(["documentation", "graphics", "audio", "source_code", "other"]) }).partial().strict(),
    canDelete: false,
  },
  reference: { table: "project_references", title: "name", set: z.object({ caption: text(2000).nullable(), tags }).partial().strict(), canDelete: false },
  ...Object.fromEntries(
    PROJECT_RESOURCES.map((resource) => [resource.noun, { table: resource.table, title: "name" in resource.update.shape ? "name" : "title" in resource.update.shape ? "title" : "content", set: resource.update, canDelete: true }])
  ),
};
export const ORGANIZE_TYPES = Object.keys(ORGANIZE_KINDS);
/** "task: title, description, ...; file: name, category; ..." for the tool description. */
export const ORGANIZE_FIELDS = Object.entries(ORGANIZE_KINDS)
  .map(([type, kind]) => `${type}: ${Object.keys(kind.set.shape).join(", ")}`)
  .join("; ");

type Fields = Record<string, unknown>;
export type ParsedChange = { type: string; id: string } & ({ op: "set"; set: Fields } | { op: "delete" } | { op: "duplicate"; of: string });
/** One change as stored and shown. `before` holds the same fields as they were, or the whole item for a delete. */
export type PlannedChange = { type: string; id: string; title: string; op: "set" | "delete" | "duplicate"; before: Fields; set?: Fields; of?: { id: string; title: string } };

/** The body of POST /api/v1/projects/{id}/organize. One wrong change refuses the whole plan, so what is approved is what was meant. */
export function parseOrganize(body: unknown): { changes: ParsedChange[]; reason: string | null } | { error: string } {
  const input = (body ?? {}) as { changes?: unknown; reason?: unknown };
  if (!Array.isArray(input.changes) || input.changes.length === 0) return { error: "changes must be a list with at least one change." };
  if (input.changes.length > ORGANIZE_MAX) return { error: `At most ${ORGANIZE_MAX} changes in one plan. Send the rest as a second plan.` };
  if (input.reason !== undefined && (typeof input.reason !== "string" || input.reason.length > REASON_MAX)) return { error: `reason must be a string of at most ${REASON_MAX} characters.` };

  const changes: ParsedChange[] = [];
  for (const [index, raw] of input.changes.entries()) {
    const change = parseChange(raw);
    if ("error" in change) return { error: `changes[${index}]: ${change.error}` };
    if (changes.some((other) => other.id === change.id)) return { error: `changes[${index}]: ${change.id} is already in this plan. Put all its fields in one change.` };
    changes.push(change);
  }
  const closing = new Set(changes.flatMap((change) => (change.op === "duplicate" ? [change.id] : [])));
  const chained = changes.findIndex((change) => change.op === "duplicate" && closing.has(change.of));
  if (chained >= 0) return { error: `changes[${chained}]: the task it points to is itself closed as a duplicate. Point both to the one to keep.` };
  return { changes, reason: (input.reason as string | undefined)?.trim() || null };
}

function parseChange(raw: unknown): ParsedChange | { error: string } {
  const { type, id, set, delete: remove, duplicate_of: of, ...extra } = (raw ?? {}) as Record<string, unknown>;
  if (typeof type !== "string" || !Object.hasOwn(ORGANIZE_KINDS, type)) return { error: `type must be one of: ${ORGANIZE_TYPES.join(", ")}.` };
  const kind = ORGANIZE_KINDS[type];
  if (!z.uuid().safeParse(id).success) return { error: "id must be the item's id from the inventory." };
  if (Object.keys(extra).length) return { error: `unknown ${Object.keys(extra).join(", ")}. New values go inside set.` };
  if ([set !== undefined, remove === true, of !== undefined].filter(Boolean).length !== 1) return { error: "send exactly one of set, delete: true or duplicate_of." };
  const item = { type, id: id as string };

  if (remove === true) return kind.canDelete ? { ...item, op: "delete" } : { error: `a ${type} can't be deleted in a plan.${type === "task" ? " Use duplicate_of, or move it to a done column." : ""}` };
  if (of !== undefined) {
    if (type !== "task") return { error: "duplicate_of is for tasks. For other items use delete: true on the extra one." };
    if (!z.uuid().safeParse(of).success || of === id) return { error: "duplicate_of must be the id of the other task, the one to keep." };
    return { ...item, op: "duplicate", of: of as string };
  }
  const parsed = kind.set.safeParse(set);
  if (!parsed.success) return { error: parsed.error.issues.map((issue) => [issue.path.join("."), issue.message].filter(Boolean).join(": ")).join("; ") };
  const fields = Object.fromEntries(Object.entries(parsed.data).flatMap(([field, value]) => (value === undefined ? [] : [[field, plainValue(field, value)]])));
  return Object.keys(fields).length ? { ...item, op: "set", set: fields } : { error: "set is empty." };
}

/** One form per value, whichever driver read it: dates as ISO text, numerics as numbers, empty as null. */
export function plainValue(field: string, value: unknown): unknown {
  if (value === null || value === undefined || value === "") return null;
  if (value instanceof Date || field.endsWith("_date")) return new Date(value as string | Date).toISOString();
  if (field === "confidence") return Number(value);
  return value;
}

const pick = (row: Fields, fields: readonly string[]): Fields => Object.fromEntries(fields.map((field) => [field, plainValue(field, row[field])]));
const extension = (name: unknown) => /\.[^.]+$/.exec(String(name))?.[0].toLowerCase() ?? "";

/** The change against the item as it is now: only what differs. Null when it already is that way. */
export function planChange(change: ParsedChange, row: Fields, keep?: Fields): PlannedChange | { error: string } | null {
  const kind = ORGANIZE_KINDS[change.type];
  const item = { type: change.type, id: change.id, title: String(row[kind.title] ?? "").slice(0, 200) };
  if (change.op === "delete") return { ...item, op: "delete", before: pick(row, Object.keys(kind.set.shape)) };
  if (change.op === "duplicate") return row.is_done ? null : { ...item, op: "duplicate", before: pick(row, ["status"]), of: { id: change.of, title: String(keep?.title ?? "").slice(0, 200) } };
  if (change.type === "file" && change.set.name && extension(change.set.name) !== extension(row.name)) return { error: `keep the file's extension (${extension(row.name) || "none"}).` };
  const before = pick(row, Object.keys(change.set));
  const fields = Object.keys(change.set).filter((field) => !same(before[field], change.set[field]));
  return fields.length ? { ...item, op: "set", before: pick(before, fields), set: pick(change.set, fields) } : null;
}

/** Whether the item was edited after the agent planned this. */
export const changedSince = (change: PlannedChange, row: Fields) => !same(change.before, pick(row, Object.keys(change.before)));

// ------------------------------------------------------------------ inventory

export type Inventory = {
  project: { name: string; description: string | null };
  columns: readonly { status: string; label: string; isDone: boolean }[];
  priorities: readonly { key: string; label: string }[];
  /** By type; one the key may not read is absent. */
  items: Record<string, Fields[]>;
};

const oneLine = (value: unknown, max: number) => {
  const line = String(value ?? "").replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max)}…` : line;
};
const day = (value: unknown) => (value ? (plainValue("_date", value) as string).slice(0, 10) : "");
const titleOf = (type: string, row: Fields) => String(row[ORGANIZE_KINDS[type].title] ?? "");

function itemLine(type: string, row: Fields): string {
  const kind = ORGANIZE_KINDS[type];
  const parts = [`- ${row.id} ${oneLine(titleOf(type, row), type === "memory" ? 400 : 200)}`];
  for (const field of Object.keys(kind.set.shape)) {
    if (field === kind.title || field === "sort_order" || field === "icon_slug") continue;
    const value = row[field];
    if (value === null || value === undefined || value === "" || (Array.isArray(value) && !value.length)) continue;
    parts.push(`${field}: ${field.endsWith("_date") ? day(value) : Array.isArray(value) ? value.join(", ") : oneLine(value, 160)}`);
  }
  if (row.parent_task_id) parts.push(`subtask of ${row.parent_task_id}`);
  return parts.join(" | ");
}

/** What is messy in the whole project, as lines to act on. */
export function projectFindings({ items }: Pick<Inventory, "items">, now: Date): string[] {
  const findings: string[] = [];
  const tasks = (items.task ?? []).map((row) => ({ ...row, due_date: day(row.due_date) || null, updated_at: plainValue("_date", row.updated_at) }) as Fields & CleanupTask);
  if (tasks.length) findings.push(formatCleanupReport(reviewTasks(tasks, now), tasks.length));
  const list = (title: string, rows: Fields[], type: string) =>
    rows.length && findings.push(`${title} (${rows.length}):\n${rows.map((row) => `- ${row.id} ${oneLine(titleOf(type, row), 120)}`).join("\n")}`);

  const open = tasks.filter((task) => !task.is_done);
  const done = new Set(tasks.filter((task) => task.is_done).map((task) => task.id));
  list("Open subtasks of a finished task", open.filter((task) => task.parent_task_id && done.has(task.parent_task_id)), "task");
  list("Open tasks without tags", open.filter((task) => !task.parent_task_id && !(task.tags as string[] | null)?.length), "task");

  const spellings = new Map<string, Set<string>>();
  for (const row of [...tasks, ...(items.reference ?? [])]) {
    for (const tag of (row.tags as string[] | null) ?? []) spellings.set(normalizeText(tag), (spellings.get(normalizeText(tag)) ?? new Set()).add(tag));
  }
  const variants = [...spellings.values()].filter((set) => set.size > 1);
  if (variants.length) findings.push(`The same tag spelled differently:\n${variants.map((set) => `- ${[...set].join(" / ")}`).join("\n")}`);

  const phases = items.roadmap_phase ?? [];
  const today = now.toISOString().slice(0, 10);
  list("Roadmap phases past their planned end", phases.filter((row) => row.status !== "completed" && day(row.planned_end_date) && day(row.planned_end_date) < today), "roadmap_phase");
  list("Roadmap phases at 100% but not completed", phases.filter((row) => row.status !== "completed" && row.completion_percentage === 100), "roadmap_phase");

  for (const [type, rows] of Object.entries(items)) {
    if (type === "task") continue;
    const twins: string[] = [];
    const seen = new Set<unknown>();
    for (const [index, row] of rows.entries()) {
      if (seen.has(row.id)) continue;
      const group = rows.slice(index + 1).filter((other) => similarTitles(titleOf(type, row), titleOf(type, other)));
      if (!group.length) continue;
      group.forEach((other) => seen.add(other.id));
      twins.push(`- ${[row, ...group].map((item) => `${item.id} ${oneLine(titleOf(type, item), 100)}`).join(" / ")}`);
    }
    if (twins.length) findings.push(`Likely repeated ${type.replace(/_/g, " ")} items - compare them before removing one:\n${twins.join("\n")}`);
  }
  return findings;
}

/** The whole project as text, a page at a time. Finished tasks come last. */
export function inventoryPage(inventory: Inventory, page: number, now: Date): { text: string; pages: number } {
  const { project, columns, priorities, items } = inventory;
  const lines = [
    `# ${oneLine(project.name, 200)}`,
    `Description: ${oneLine(project.description, 500) || "none"}`,
    `Columns: ${columns.map((column) => `${column.status} (${column.label}${column.isDone ? ", done" : ""})`).join(", ")}`,
    `Priorities: ${priorities.map((priority) => `${priority.key} (${priority.label})`).join(", ")}`,
    "",
    "## What looks messy",
    ...(projectFindings(inventory, now).join("\n\n") || "Nothing obvious.").split("\n"),
  ];
  const section = (title: string, type: string, rows: Fields[]) => rows.length && lines.push("", `## ${title} (type ${type}, ${rows.length})`, ...rows.map((row) => itemLine(type, row)));
  section("Open tasks", "task", (items.task ?? []).filter((row) => !row.is_done));
  for (const type of ORGANIZE_TYPES) if (type !== "task") section(type.replace(/_/g, " "), type, items[type] ?? []);
  section("Finished tasks", "task", (items.task ?? []).filter((row) => row.is_done));

  const pages: string[] = [""];
  for (const line of lines) {
    if (pages[pages.length - 1].length + line.length > PAGE_CHARS) pages.push("");
    pages[pages.length - 1] += `${line}\n`;
  }
  return { text: pages[page - 1] ?? "", pages: pages.length };
}

/** The MCP prompt (slash command) organize_project. */
export const ORGANIZE_PROMPT = `Tidy up this whole Guidon project, everything in it and not only the tasks.

1. Find it with list_projects. If several could be meant, ask me which one.
2. Call organize_project with its project_id and read every page before you decide anything.
3. Plan the tidy-up:
   - tasks: close repeats with duplicate_of (check with get_task that they really are the same), give vague titles a clear one, put each task in the column that matches where it really is, set priorities that tell what comes first, fix or clear dates that make no sense, use one short set of tags with one spelling;
   - roadmap: statuses, dates and progress that match the tasks;
   - decisions, knowledge, memory and tech stack: merge repeats into one item and delete the extra, fix wrong types, mark outdated decisions as deprecated;
   - files and moodboard: clear names, right category, tags.
   Keep my wording and language. Never invent facts, dates or progress: leave alone what you can't tell, and ask me about it at the end.
4. Send the plan with organize_project and \`changes\`, in several plans if there are more than ${ORGANIZE_MAX}. Use request_setup with update_project if the project's description or visible sections need a change too.
5. Tell me briefly what the plan does and that it waits for my approval in Guidon's morning review. Nothing has changed until I approve it.`;
