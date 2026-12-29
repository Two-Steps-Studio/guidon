"use client";

import { TaskAgents } from "@/components/work/agent-presence";
import { useRouter } from "next/navigation";
import { useLocale } from "next-intl";
import type { Node } from "reactflow";
import type { getTasksForBoardAction } from "@/app/projects/[id]/whiteboard/actions";
import type { ElementInput, WhiteboardElement } from "@/lib/data/whiteboard";
import { layoutTasks } from "@/lib/work/board-task-layout-core";
import { asGroup, hand, Handles, PEN_COLORS, PEN_TEXT, penStyle } from "./board-nodes";

type BoardTasks = Awaited<ReturnType<typeof getTasksForBoardAction>>;
type BoardTask = BoardTasks["tasks"][number];

export interface TaskData extends BoardTask {
  projectId: string;
  editable: boolean;
}

const [BLACK, BLUE, GREEN, RED, VIOLET] = PEN_COLORS;
/** The marker each column is written in; the project's own columns are black. */
const COLUMN_PENS: Record<string, string> = { todo: BLUE, in_progress: VIOLET, review: RED, done: GREEN };
const columnPen = (column: string) => COLUMN_PENS[column] ?? BLACK;

/** Where the starter layout (board-template.ts) ends. */
const TEMPLATE_BOTTOM = 1040;

export const isTaskNode = (node: Node) => node.type === "task";

/**
 * A task written on the board under its column's heading. Its place is
 * saved; the title, tick and date are read live. Click opens the task. It
 * can't be deleted from the board while the task exists.
 */
export const TaskNode = ({ data }: { data: TaskData }) => {
  const router = useRouter();
  const locale = useLocale();
  return (
    <div ref={asGroup} className={`${hand.className} relative w-80`}>
      <Handles editable={data.editable} quiet />
      <TaskAgents taskId={data.id} large />
      <button
        type="button"
        onClick={() => router.push(`/projects/${data.projectId}/work?openTask=${data.id}`)}
        className={`flex w-full cursor-pointer items-start gap-2 text-left text-2xl leading-[1.875rem] ${PEN_TEXT} group`}
        style={penStyle(BLACK)}
      >
        <svg viewBox="0 0 20 20" className={`mt-1 size-5 shrink-0 overflow-visible ${PEN_TEXT}`} style={penStyle(columnPen(data.column))} aria-hidden>
          {/* Drawn by hand: the corners don't quite meet. */}
          <path d="M3 3.5 L17 2.5 L17.5 17 L2.5 17.5 L3.2 2.6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          {data.done && <path d="M5 10 L9 15 L20 0" fill="none" stroke="currentColor" strokeWidth="2.75" strokeLinecap="round" />}
        </svg>
        <span className={`line-clamp-2 min-w-0 flex-1 break-words pr-1 group-hover:underline ${data.done ? "line-through opacity-60" : ""}`}>
          {data.urgent && !data.done && (
            <span className={`mr-1 font-bold ${PEN_TEXT}`} style={penStyle(RED)}>
              !
            </span>
          )}
          {data.title}
        </span>
        {data.due && (
          <span className={`shrink-0 text-xl ${data.late ? `font-bold ${PEN_TEXT}` : "opacity-60"}`} style={data.late ? penStyle(RED) : undefined}>
            {new Date(data.due).toLocaleDateString(locale, { day: "numeric", month: "short" })}
          </span>
        )}
      </button>
    </div>
  );
};

/**
 * Splits what the board has saved from what the task board has now.
 * `kept`: tasks still where they were written. `added`: headings and tasks
 * to write - new ones, and ones that moved to another column. `gone`:
 * saved elements whose task was deleted, and doubles two people wrote at once.
 */
export function syncTasks(elements: readonly WhiteboardElement[], { tasks, columns, complete }: BoardTasks) {
  const open = new Map(tasks.map((task) => [task.id, task]));
  const kept: { id: string; x: number; y: number; task: BoardTask }[] = [];
  const moved = new Map<string, string>();
  const headings = new Map<string, { column: string; x: number; y: number }>();
  const gone: string[] = [];
  // The tasks go under what is drawn; an empty board keeps room for the starter layout.
  let drawnBottom = TEMPLATE_BOTTOM;

  for (const { id, type, x, y, height, content } of elements) {
    if (type === "task") {
      const task = open.get(content?.taskId ?? "");
      if (!task) {
        const double = tasks.some((other) => other.id === content?.taskId);
        if (complete || double) gone.push(id);
        continue;
      }
      open.delete(task.id);
      if (content?.column === task.column) kept.push({ id, x, y, task });
      else moved.set(task.id, id);
    } else if (content?.column) {
      if (headings.has(content.column)) gone.push(id);
      else headings.set(content.column, { column: content.column, x, y });
    } else {
      // Only a section's size is saved; the rest is about as tall as its kind usually is.
      const tall = type === "section" ? height : type === "summary" ? 640 : type === "checklist" ? 80 + 36 * (content?.items?.length ?? 1) : 120;
      drawnBottom = Math.max(drawnBottom, y + tall);
    }
  }

  const layout = layoutTasks(
    tasks.filter((task) => open.has(task.id) || moved.has(task.id)),
    kept.map(({ x, y, task }) => ({ x, y, title: task.title, column: task.column })),
    [...headings.values()],
    columns.map((column) => column.status),
    { x: 0, y: drawnBottom + 80 }
  );
  const labels = new Map(columns.map((column) => [column.status, column.label]));
  return {
    kept,
    added: layout.tasks.map(({ x, y, ...task }) => ({ id: moved.get(task.id) ?? crypto.randomUUID(), x, y, task })),
    headings: layout.headings.map(
      ({ column, x, y }): ElementInput => ({
        id: crypto.randomUUID(),
        type: "text",
        x,
        y,
        content: { text: labels.get(column) ?? column, color: columnPen(column), column },
      })
    ),
    gone,
  };
}
