"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  Controls,
  MiniMap,
  Node,
  Edge,
  Connection,
  ConnectionMode,
  useNodesState,
  useEdgesState,
  addEdge,
  useReactFlow,
  BackgroundVariant,
} from "reactflow";
import "reactflow/dist/style.css";
import { toast } from "sonner";
import { useDebounce } from "@/hooks/use-debounce";
import type { TaskProposal } from "@/lib/ai/task-proposal-parser";
import type { ChecklistItem, EdgeInput, ElementInput, ShapeKind, WhiteboardElementType } from "@/lib/data/whiteboard";
import { TaskProposalModal } from "./task-proposal-modal";
import { WhiteboardToolbar } from "./whiteboard-toolbar";
import {
  ChecklistNode,
  EditableText,
  Handles,
  HeadingNode,
  PEN_COLORS,
  PEN_TYPES,
  SectionNode,
  SummaryNode,
  TextNode,
  type NoteData,
} from "./board-nodes";
import { boardTemplate } from "./board-template";
import {
  deleteElementsAction,
  generateTaskProposals,
  getTasksForBoardAction,
  loadBoardAction,
  saveEdgesAction,
  saveElementsAction,
} from "@/app/projects/[id]/whiteboard/actions";
import { projectColorFill } from "@/lib/brand-colors";

interface TaskData {
  taskId: string;
  title: string;
  status: string;
  done: boolean;
  projectId: string;
  editable: boolean;
}

/** Task board order: new cards land in the column of their status, left to right (AI work sits with In progress). */
const TASK_STATUSES = ["backlog", "todo", "in_progress", "review", "done"] as const;
const TASK_STATUS_KEYS: Partial<Record<string, "statusBacklog" | "statusTodo" | "statusInProgress" | "statusAiWorking" | "statusReview" | "statusDone">> = {
  backlog: "statusBacklog",
  todo: "statusTodo",
  in_progress: "statusInProgress",
  ai_working: "statusAiWorking",
  review: "statusReview",
  done: "statusDone",
};
const TASK_COLUMN = { width: 330, row: 120, top: 0 };

const STICKY_COLORS = ["#fef3c7", "#fde68a", "#bbf7d0", "#bfdbfe", "#fbcfe8", "#e5e7eb"];

/** Screen-reader name of each element kind (whiteboard.* messages). */
const NODE_LABELS = {
  sticky: "stickyNode",
  shape: "shapeNode",
  heading: "headingNode",
  text: "textNode",
  checklist: "checklistNode",
  section: "sectionNode",
  summary: "summaryNode",
  task: "taskNode",
} as const satisfies Record<WhiteboardElementType, string>;

const StickyNode = ({ data, id }: { data: NoteData; id: string }) => (
  <div
    className="p-3 rounded-sm shadow-sm border border-border min-w-[150px] min-h-[100px] text-foreground"
    // Text colour follows the note colour (WCAG contrast), not the theme: dark text on a pastel note in dark mode too.
    style={projectColorFill(data.color) ?? { backgroundColor: data.color }}
  >
    <EditableText id={id} data={data} />
  </div>
);

const ShapeNode = ({ data, id }: { data: NoteData; id: string }) => (
  <div
    className={`p-3 shadow-sm border border-border min-w-[150px] min-h-[100px] text-foreground flex items-center justify-center text-center ${
      data.shape === "circle" ? "rounded-full" : "rounded-sm"
    }`}
    style={projectColorFill(data.color) ?? { backgroundColor: data.color }}
  >
    <EditableText id={id} data={data} />
  </div>
);

/** Kółka statusów - barwy zgodne z przyzwyczajeniami z tablicy zadań. */
const STATUS_DOT_CLASSES: Record<string, string> = {
  backlog: "bg-zinc-400",
  todo: "bg-sky-400",
  in_progress: "bg-blue-500",
  ai_working: "bg-violet-500",
  review: "bg-amber-400",
  done: "bg-emerald-500",
};

/**
 * A task pinned to the board: saved with the board (its place stays put),
 * but its title and status are read live from the task board. Click opens
 * the task; it can't be deleted from the board while the task exists.
 */
const TaskNode = ({ data }: { data: TaskData }) => {
  const router = useRouter();
  const t = useTranslations("whiteboard");

  return (
    <div className="w-72">
      <Handles editable={data.editable} quiet />
      <button
        type="button"
        onClick={() => router.push(`/projects/${data.projectId}/work?openTask=${data.taskId}`)}
        className="w-full cursor-pointer rounded-md border border-border bg-background px-4 py-3 text-left shadow-sm transition-shadow hover:shadow-md"
      >
        <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <span className={`size-2 shrink-0 rounded-full ${STATUS_DOT_CLASSES[data.status] ?? "bg-muted-foreground"}`} aria-hidden />
          {t(TASK_STATUS_KEYS[data.done ? "done" : data.status] ?? "taskChip")}
        </span>
        <span className={`mt-1 block text-base font-medium leading-snug line-clamp-3 ${data.done ? "text-muted-foreground line-through" : ""}`}>
          {data.title}
        </span>
      </button>
    </div>
  );
};

const nodeTypes = {
  sticky: StickyNode,
  shape: ShapeNode,
  heading: HeadingNode,
  text: TextNode,
  checklist: ChecklistNode,
  section: SectionNode,
  summary: SummaryNode,
  task: TaskNode,
};

/** Default size of a new section; sections are the only elements resized by hand. */
const SECTION_SIZE = { width: 460, height: 320 };

/** React Flow keeps a resized section's size in its style. */
const sectionSize = (node: Node) =>
  node.type === "section"
    ? {
        width: typeof node.style?.width === "number" ? node.style.width : SECTION_SIZE.width,
        height: typeof node.style?.height === "number" ? node.style.height : SECTION_SIZE.height,
      }
    : {};

const isTaskNode = (node: Node) => node.type === "task";

/** A board element as saved - task cards are an overlay and never saved. */
function toElementInput(node: Node<NoteData>): ElementInput {
  return {
    id: node.id,
    type: node.type as WhiteboardElementType,
    x: node.position.x,
    y: node.position.y,
    ...sectionSize(node),
    content:
      node.type === "task"
        ? { taskId: (node.data as unknown as TaskData).taskId }
        : { text: node.data.content, shape: node.data.shape, color: node.data.color, items: node.data.items },
  };
}

function toEdgeInput(edge: Edge): EdgeInput {
  return { id: edge.id, source_id: edge.source, target_id: edge.target, label: typeof edge.label === "string" ? edge.label : null };
}

/** What changed since the last save, by id - a drag saves one note, not the whole board. */
function changedSince<T extends { id: string }>(items: T[], saved: Map<string, string>): T[] {
  return items.filter((item) => saved.get(item.id) !== JSON.stringify(item));
}

function remember<T extends { id: string }>(items: T[], saved: Map<string, string>) {
  for (const item of items) saved.set(item.id, JSON.stringify(item));
}

type BoardTask = Awaited<ReturnType<typeof getTasksForBoardAction>>[number];

/**
 * Places cards for tasks that have none yet, in task board columns
 * (Backlog, To do, ... Done), each in the board's task order. The first
 * time they go right of what is drawn; later ones go in rows under the
 * cards already there, so nothing jumps around.
 */
function placeTasks(tasks: BoardTask[], nodes: Node[]) {
  const cards = nodes.filter(isTaskNode);
  const drawnRight = Math.max(0, ...nodes.filter((n) => !isTaskNode(n)).map((n) => n.position.x + (n.width ?? 300)));
  const left = cards.length > 0 ? Math.min(...cards.map((n) => n.position.x)) : Math.max(1500, drawnRight + 200);
  const top = cards.length > 0 ? Math.max(...cards.map((n) => n.position.y)) + TASK_COLUMN.row * 1.5 : TASK_COLUMN.top;
  const rows = TASK_STATUSES.map(() => 0);
  return tasks.map((task) => {
    const status = task.is_done ? "done" : task.status === "ai_working" ? "in_progress" : task.status;
    const column = Math.max(0, TASK_STATUSES.indexOf(status as (typeof TASK_STATUSES)[number]));
    const position = { x: left + column * TASK_COLUMN.width, y: top + rows[column] * TASK_COLUMN.row };
    rows[column] += 1;
    return { task, position };
  });
}

function WhiteboardFlow({ projectId }: { projectId: string }) {
  const { screenToFlowPosition, fitView } = useReactFlow();
  const t = useTranslations("whiteboard");

  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);
  const [board, setBoard] = useState<{ id: string; canEdit: boolean; ai: boolean; projectName: string } | null>(null);
  const [lastSelected, setLastSelected] = useState<Node[]>([]);
  const [aiProposals, setAiProposals] = useState<TaskProposal[] | null>(null);

  // What the database holds, per id (JSON) - so a save sends only what changed.
  const savedElements = useRef(new Map<string, string>());
  const savedEdges = useRef(new Map<string, string>());
  // Element saves still in flight - arrows wait for them.
  const elementsInFlight = useRef<Promise<unknown>>(Promise.resolve());

  const debouncedNodes = useDebounce(nodes, 1000);
  // What the person sees about autosave: saving now, all saved, or the last save failed.
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const pendingSaves = useRef(0);
  const debouncedEdges = useDebounce(edges, 1000);

  // Screen readers name each note by kind and text (an empty note had no name).
  const nodeLabel = useCallback(
    (type: string | undefined, text: string | undefined) => {
      const kind = t(type && type in NODE_LABELS ? NODE_LABELS[type as WhiteboardElementType] : "shapeNode");
      return text ? `${kind}: ${text}` : kind;
    },
    [t]
  );

  const setText = useCallback(
    (id: string, text: string) =>
      setNodes((nds) =>
        nds.map((node) => (node.id === id ? { ...node, ariaLabel: nodeLabel(node.type, text), data: { ...node.data, content: text } } : node))
      ),
    [setNodes, nodeLabel]
  );

  const setItems = useCallback(
    (id: string, items: ChecklistItem[]) =>
      setNodes((nds) => nds.map((node) => (node.id === id ? { ...node, data: { ...node.data, items } } : node))),
    [setNodes]
  );

  /** A saved (or new) element as a canvas node. */
  const toNode = useCallback(
    (el: ElementInput, editable: boolean): Node<NoteData> => ({
      id: el.id,
      type: el.type,
      position: { x: el.x, y: el.y },
      ariaLabel: nodeLabel(el.type, el.content.text),
      // Sections sit behind what is drawn in them.
      ...(el.type === "section"
        ? { zIndex: -1, style: { width: el.width ?? SECTION_SIZE.width, height: el.height ?? SECTION_SIZE.height } }
        : {}),
      data: {
        content: el.content.text,
        shape: el.content.shape,
        color: el.content.color,
        items: el.content.items,
        projectId,
        editable,
        onChange: setText,
        onItems: setItems,
      },
    }),
    [nodeLabel, projectId, setText, setItems]
  );

  useEffect(() => {
    let cancelled = false;
    Promise.all([loadBoardAction(projectId), getTasksForBoardAction(projectId)])
      .then(([loaded, tasks]) => {
        if (cancelled) return;
        const byId = new Map(tasks.map((task) => [task.id, task]));
        const taskNode = (id: string, task: BoardTask, position: { x: number; y: number }): Node => ({
          id,
          type: "task",
          position,
          ariaLabel: nodeLabel("task", task.title),
          data: { taskId: task.id, title: task.title, status: task.status, done: task.is_done, projectId, editable: loaded.canEdit },
        });
        const initialNodes: Node[] = [];
        const gone: string[] = [];
        for (const el of loaded.elements) {
          if (el.type !== "task") initialNodes.push(toNode({ ...el, content: el.content ?? {} }, loaded.canEdit));
          else if (el.content?.taskId && byId.has(el.content.taskId))
            initialNodes.push(taskNode(el.id, byId.get(el.content.taskId)!, { x: el.x, y: el.y }));
          // The task was deleted (or a card for it is already on the board): its card goes too.
          else gone.push(el.id);
          if (el.type === "task" && el.content?.taskId) byId.delete(el.content.taskId);
        }
        const initialEdges: Edge[] = loaded.edges.map((e) => ({
          id: e.id,
          source: e.source_id,
          target: e.target_id,
          // shortcut: dots aren't saved, so a saved arrow runs right-to-left; save them if arrows need other sides.
          sourceHandle: "right",
          targetHandle: "left",
          label: e.label ?? undefined,
          type: e.type,
        }));
        remember(initialNodes.map(toElementInput), savedElements.current);
        remember(initialEdges.map(toEdgeInput), savedEdges.current);
        // Tasks without a card yet get one in their status column; the next autosave keeps it.
        for (const { task, position } of placeTasks([...byId.values()], initialNodes))
          initialNodes.push(taskNode(crypto.randomUUID(), task, position));
        if (gone.length > 0 && loaded.canEdit) void deleteElementsAction(projectId, loaded.boardId, gone).catch(() => undefined);
        setNodes(initialNodes);
        setEdges(initialEdges);
        setBoard({ id: loaded.boardId, canEdit: loaded.canEdit, ai: loaded.ai, projectName: loaded.projectName });
        setTimeout(() => fitView({ padding: 0.15 }), 50);
      })
      .catch((e) => {
        if (cancelled) return;
        console.error("Failed to load the board", e);
        toast.error(t("loadError"));
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  // Saves what changed since the last save. Also called when the board is
  // left or hidden, so an edit made within the debounce window isn't lost.
  const persist = useCallback(
    (nodeList: Node<NoteData>[], edgeList: Edge[]) => {
      if (!board?.canEdit) return;
      const report = (e: unknown) => {
        console.error("Failed to save the board", e);
        toast.error(t("saveError"));
        setSaveState("error");
      };
      const track = (save: Promise<unknown>) => {
        pendingSaves.current += 1;
        setSaveState("saving");
        void save.finally(() => {
          pendingSaves.current -= 1;
          if (pendingSaves.current === 0) setSaveState((state) => (state === "saving" ? "saved" : state));
        });
      };
      const elements = changedSince(nodeList.map(toElementInput), savedElements.current);
      if (elements.length > 0) {
        remember(elements, savedElements.current);
        const saving = saveElementsAction(projectId, board.id, elements);
        elementsInFlight.current = Promise.all([elementsInFlight.current, saving.catch(() => undefined)]);
        track(saving.catch((e) => {
          for (const element of elements) savedElements.current.delete(element.id);
          report(e);
        }));
      }
      // An arrow whose ends aren't saved yet waits for a later save (new notes settle their size first).
      const saved = (id: string) => savedElements.current.has(id);
      const arrows = changedSince(
        edgeList.filter((edge) => saved(edge.source) && saved(edge.target)).map(toEdgeInput),
        savedEdges.current
      );
      if (arrows.length > 0) {
        remember(arrows, savedEdges.current);
        // After the elements, also ones a save a moment earlier sent: an arrow must point at
        // elements already on the board (RLS 107), and a template adds both at once.
        track(elementsInFlight.current.then(() => saveEdgesAction(projectId, board.id, arrows)).catch((e) => {
          for (const arrow of arrows) savedEdges.current.delete(arrow.id);
          report(e);
        }));
      }
    },
    [board, projectId, t]
  );

  useEffect(() => persist(debouncedNodes, debouncedEdges), [debouncedNodes, debouncedEdges, persist]);

  const latest = useRef({ nodes, edges });
  useEffect(() => {
    latest.current = { nodes, edges };
  }, [nodes, edges]);
  useEffect(() => {
    const flush = () => persist(latest.current.nodes, latest.current.edges);
    const onHide = () => document.visibilityState === "hidden" && flush();
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      flush();
    };
  }, [persist]);

  /** Tworzenie elementu w konkretnym miejscu kanwy (id po stronie klienta). */
  const createNode = useCallback(
    (type: WhiteboardElementType, shape?: ShapeKind, position?: { x: number; y: number }) => {
      const at = position ?? screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
      const color = type === "sticky" ? STICKY_COLORS[0] : PEN_TYPES.has(type) ? PEN_COLORS[0] : "#e2e8f0";
      const node = toNode(
        { id: crypto.randomUUID(), type, x: at.x, y: at.y, content: { text: "", color, shape: shape ?? "rectangle" } },
        true
      );
      setNodes((nds) => [...nds, node]);
    },
    [screenToFlowPosition, setNodes, toNode]
  );

  /** Lays out a starter board (title, goals, TODO, a mind map, the summary) on an empty board. */
  const applyTemplate = useCallback(() => {
    if (!board) return;
    const template = boardTemplate({
      projectName: board.projectName,
      labels: {
        goals: t("templateGoals"),
        todo: t("templateTodo"),
        map: t("templateMap"),
        branches: [t("templateBranchIdeas"), t("templateBranchTeam"), t("templateBranchRelease")],
      },
    });
    setNodes((nds) => [...nds, ...template.elements.map((el) => toNode(el, true))]);
    setEdges((eds) => [
      ...eds,
      ...template.edges.map((edge) => ({
        id: edge.id,
        source: edge.source_id,
        target: edge.target_id,
        sourceHandle: "right",
        targetHandle: "left",
        type: "default",
      })),
    ]);
  }, [board, setNodes, setEdges, t, toNode]);

  /**
   * Podwójne kliknięcie po pustym tle tworzy karteczkę bezpośrednio pod
   * kursorem - tworzenie nie wymaga sięgania do paska narzędzi i działa
   * niezależnie od tego, jakim trybem nawigujemy po tablicy.
   */
  const handleDoubleClick = (event: React.MouseEvent) => {
    if (!board?.canEdit) return;
    const target = event.target as HTMLElement;
    if (target.closest(".react-flow__node, .react-flow__edge, .react-flow__controls, .react-flow__minimap, [data-tour-toolbar]")) {
      return;
    }
    event.preventDefault();
    createNode("sticky", undefined, screenToFlowPosition({ x: event.clientX, y: event.clientY }));
  };

  const onConnect = useCallback(
    (params: Connection) => setEdges((eds) => addEdge({ ...params, id: crypto.randomUUID(), type: "default" }, eds)),
    [setEdges]
  );

  const onSelectionChange = useCallback((params: { nodes: Node[] }) => setLastSelected(params.nodes), []);

  /** Deletes the selected elements with their arrows; task cards stay while their task exists. */
  const deleteSelected = useCallback(async () => {
    if (!board) return;
    const ids = lastSelected.filter((node) => !isTaskNode(node)).map((node) => node.id);
    if (ids.length === 0) return;
    const deleted = new Set(ids);

    setNodes((nds) => nds.filter((node) => !deleted.has(node.id)));
    setEdges((eds) => eds.filter((edge) => !deleted.has(edge.source) && !deleted.has(edge.target)));
    setLastSelected([]);

    try {
      // Saved arrows go with their notes (ON DELETE CASCADE).
      await deleteElementsAction(projectId, board.id, ids.filter((id) => savedElements.current.has(id)));
      for (const id of ids) savedElements.current.delete(id);
    } catch (e) {
      console.error("Failed to delete notes", e);
      toast.error(t("saveError"));
    }
  }, [board, lastSelected, projectId, setNodes, setEdges, t]);

  /** Delete/Backspace usuwa zaznaczone elementy (bez kart zadań). */
  useEffect(() => {
    if (lastSelected.length === 0 || !board?.canEdit) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Delete" && event.key !== "Backspace") return;
      const target = event.target as HTMLElement;
      if (target.isContentEditable || ["INPUT", "TEXTAREA"].includes(target.tagName)) return;
      event.preventDefault();
      void deleteSelected();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [lastSelected, board, deleteSelected]);

  const changeSelectedColor = useCallback(
    (color: string) => {
      const selected = new Set(lastSelected.map((s) => s.id));
      setNodes((nds) =>
        nds.map((node) =>
          selected.has(node.id) &&
          (STICKY_COLORS.includes(color) ? node.type === "sticky" : PEN_TYPES.has(node.type ?? ""))
            ? { ...node, data: { ...node.data, color }, selected: true }
            : node
        )
      );
    },
    [lastSelected, setNodes]
  );

  const handleAIConvert = async () => {
    const texts = lastSelected
      .filter((n) => !isTaskNode(n))
      .map((n) => (n.data as NoteData).content?.trim())
      .filter((text): text is string => Boolean(text));
    if (texts.length === 0) {
      toast.error(t("aiNeedsSelection"));
      return;
    }
    try {
      setAiProposals(await generateTaskProposals(projectId, texts));
    } catch {
      toast.error(t("aiError"));
    }
  };

  return (
    <div className="relative h-full w-full" onDoubleClick={handleDoubleClick}>
      {board?.canEdit && !nodes.some((node) => !isTaskNode(node)) && (
        <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center p-6">
          <div className="pointer-events-auto max-w-sm rounded-2xl border border-border bg-background/90 p-5 text-center shadow-lg backdrop-blur">
            <p className="mb-1 font-medium">{t("templateTitle")}</p>
            <p className="mb-4 text-sm text-muted-foreground">{t("templateDescription")}</p>
            <button
              type="button"
              onClick={applyTemplate}
              className="rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
            >
              {t("templateApply")}
            </button>
          </div>
        </div>
      )}
      {board?.canEdit && (
        <div className="pointer-events-none absolute top-3 left-1/2 z-10 -translate-x-1/2 rounded-full border border-border bg-background/80 px-3 py-1 text-xs text-muted-foreground backdrop-blur">
          {t("canvasHint")}
        </div>
      )}
      {board?.canEdit && saveState !== "idle" && (
        <p
          role="status"
          className={`pointer-events-none absolute right-3 top-3 z-10 rounded-full border border-border bg-background/80 px-3 py-1 text-xs backdrop-blur ${saveState === "error" ? "text-destructive" : "text-muted-foreground"}`}
        >
          {t(saveState === "saving" ? "saving" : saveState === "saved" ? "saved" : "notSaved")}
        </p>
      )}

      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onSelectionChange={onSelectionChange}
        nodeTypes={nodeTypes}
        nodesDraggable={Boolean(board?.canEdit)}
        nodesConnectable={Boolean(board?.canEdit)}
        deleteKeyCode={null}
        // Double-click adds a note (handleDoubleClick); zooming on it swallowed the event.
        zoomOnDoubleClick={false}
        connectionMode={ConnectionMode.Loose}
        fitView
        fitViewOptions={{ padding: 0.25 }}
        // A full board (drawing + task columns) is wide; fit view must be able to show all of it.
        minZoom={0.1}
      >
        <Background variant={BackgroundVariant.Dots} gap={24} size={1} className="opacity-60" />
        {/* Phones: zoom buttons at the top (Gido and the AI button own the bottom corners), no minimap. */}
        <Controls className="max-sm:!bottom-auto max-sm:!top-12" />
        <MiniMap pannable className="max-sm:!hidden" />
      </ReactFlow>

      <WhiteboardToolbar
        canEdit={Boolean(board?.canEdit)}
        ai={Boolean(board?.ai)}
        onAddSticky={() => createNode("sticky")}
        onAddRectangle={() => createNode("shape", "rectangle")}
        onAddCircle={() => createNode("shape", "circle")}
        onAdd={(type) => createNode(type)}
        selectedNodes={lastSelected}
        onDeleteSelected={deleteSelected}
        onColorChange={changeSelectedColor}
        colors={STICKY_COLORS}
        penColors={PEN_COLORS}
        onAIConvert={handleAIConvert}
      />

      {aiProposals && (
        <TaskProposalModal projectId={projectId} proposals={aiProposals} onClose={() => setAiProposals(null)} />
      )}
    </div>
  );
}

export function WhiteboardCanvas({ projectId }: { projectId: string }) {
  return (
    <ReactFlowProvider>
      <WhiteboardFlow projectId={projectId} />
    </ReactFlowProvider>
  );
}
