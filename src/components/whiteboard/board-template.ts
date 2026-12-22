import type { EdgeInput, ElementInput } from "@/lib/data/whiteboard";
import { PEN_COLORS } from "./board-nodes";

const [BLACK, BLUE, GREEN] = PEN_COLORS;

interface TemplateOptions {
  projectName: string;
  today: string;
  labels: { goals: string; todo: string; map: string; branches: string[] };
}

/**
 * A starter "project board" in flow coordinates: the date and the project
 * name as the title, a Goals and a TODO section with a list each, the live
 * summary card and a small mind map. Everything is an ordinary element
 * afterwards - moved, edited or deleted like the rest.
 */
export function boardTemplate({ projectName, today, labels }: TemplateOptions): { elements: ElementInput[]; edges: EdgeInput[] } {
  const id = () => crypto.randomUUID();
  const empty = [{ text: "", done: false }];
  const center = id();
  const branches = labels.branches.map((text, i) => ({
    id: id(),
    type: "text" as const,
    x: 420,
    y: 560 + i * 90,
    content: { text, color: BLUE },
  }));
  const elements: ElementInput[] = [
    { id: id(), type: "text", x: 0, y: 28, content: { text: today, color: GREEN } },
    { id: id(), type: "heading", x: 260, y: 0, content: { text: projectName, color: BLACK } },
    { id: id(), type: "section", x: 840, y: 140, width: 460, height: 300, content: { text: "", color: BLACK } },
    { id: id(), type: "checklist", x: 870, y: 170, content: { text: labels.goals, color: BLACK, items: empty } },
    { id: id(), type: "section", x: 840, y: 480, width: 460, height: 300, content: { text: "", color: BLACK } },
    { id: id(), type: "checklist", x: 870, y: 510, content: { text: labels.todo, color: BLACK, items: empty } },
    { id: id(), type: "summary", x: 0, y: 160, content: {} },
    { id: center, type: "text", x: 40, y: 650, content: { text: labels.map, color: BLUE } },
    ...branches,
  ];
  const edges = branches.map((branch) => ({ id: id(), source_id: center, target_id: branch.id, label: null }));
  return { elements, edges };
}
