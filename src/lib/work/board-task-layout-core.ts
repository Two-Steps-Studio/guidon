/**
 * Where the whiteboard writes the task board's tasks: one written heading
 * per column with its tasks under it. Pure, so the rules are tested in
 * tests/board-task-layout.test.mjs.
 */

export interface Spot {
  x: number;
  y: number;
}
export interface PlacedTask extends Spot {
  title: string;
}
export interface ColumnHeading extends Spot {
  column: string;
}

const COLUMN_WIDTH = 360;
const HEADING_HEIGHT = 76;
/** Characters of the marker font that fit one line of a task. */
const LINE_CHARS = 28;

/** Titles wrap to at most two lines (the card clamps them). */
const taskHeight = (title: string) => (title.length > LINE_CHARS ? 76 : 46);

/**
 * Spots for `tasks` that aren't on the board yet, in the given order, plus
 * the headings still to write. The first time every column gets a heading,
 * starting at `origin`. Later a task goes under the last one in its
 * column, wherever that column's heading was moved to; a column with
 * neither a heading nor tasks starts right of the others.
 */
export function layoutTasks<T extends { title: string; column: string }>(
  tasks: readonly T[],
  placed: readonly (PlacedTask & { column: string })[],
  headings: readonly ColumnHeading[],
  columns: readonly string[],
  origin: Spot
): { tasks: (T & Spot)[]; headings: ColumnHeading[] } {
  const all: (PlacedTask & { column: string })[] = [...placed];
  const anchors = new Map<string, Spot>(headings.map((heading) => [heading.column, { x: heading.x, y: heading.y }]));
  for (const task of placed) {
    // The heading was deleted: its topmost task marks the column.
    const anchor = anchors.get(task.column);
    if (!headings.some((heading) => heading.column === task.column) && (!anchor || task.y - HEADING_HEIGHT < anchor.y))
      anchors.set(task.column, { x: task.x, y: task.y - HEADING_HEIGHT });
  }

  const written: ColumnHeading[] = [];
  const write = (column: string) => {
    const spots = [...anchors.values()];
    const spot =
      spots.length > 0
        ? { x: Math.max(...spots.map((s) => s.x)) + COLUMN_WIDTH, y: Math.min(...spots.map((s) => s.y)) }
        : { x: origin.x, y: origin.y };
    anchors.set(column, spot);
    written.push({ column, ...spot });
    return spot;
  };
  if (anchors.size === 0) columns.forEach(write);

  const spots = tasks.map((task) => {
    const { x, y } = anchors.get(task.column) ?? write(task.column);
    // Only what sits in this column counts: a task dragged elsewhere doesn't push new ones down.
    const inColumn = all.filter((other) => Math.abs(other.x - x) < COLUMN_WIDTH / 2 && other.y >= y);
    const spot = { x, y: Math.max(y + HEADING_HEIGHT, ...inColumn.map((other) => other.y + taskHeight(other.title))) };
    all.push({ title: task.title, column: task.column, ...spot });
    return { ...task, ...spot };
  });
  return { tasks: spots, headings: written };
}
