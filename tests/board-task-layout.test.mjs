// Where the whiteboard writes tasks (src/lib/work/board-task-layout-core.ts).
import assert from "node:assert/strict";
import { layoutTasks } from "../src/lib/work/board-task-layout-core.ts";

let passed = 0, failed = 0;
function check(name, fn) {
  try { fn(); passed++; console.log(`  pass  ${name}`); }
  catch (error) { failed++; console.log(`  FAIL  ${name}\n        ${error.message}`); }
}
const columns = ["todo", "doing", "done"];
const task = (id, column, title = id) => ({ id, column, title });

console.log("\n  Whiteboard task layout");
check("an empty board gets every heading, in board order, from the given corner", () => {
  const { headings } = layoutTasks([], [], [], columns, { x: 50, y: 1100 });
  assert.deepEqual(headings.map((h) => h.column), columns);
  assert.ok(headings[0].x === 50 && headings[0].y === 1100 && headings[1].x > headings[0].x && headings[2].x > headings[1].x);
});
check("tasks go under their own heading, in order, without overlap", () => {
  const long = "a title long enough to wrap to a second line";
  const { tasks, headings } = layoutTasks([task("a", "doing", long), task("b", "todo"), task("c", "doing")], [], [], columns, { x: 0, y: 0 });
  const [a, b, c] = tasks;
  assert.equal(a.x, headings[1].x);
  assert.equal(b.x, headings[0].x);
  assert.equal(c.x, a.x);
  assert.ok(a.y > headings[1].y && c.y - a.y >= 70);
});
check("a later task follows a heading that was moved, and no heading is written twice", () => {
  const { tasks, headings } = layoutTasks([task("n", "todo")], [{ ...task("o", "todo"), x: -500, y: 900 }], [{ column: "todo", x: -500, y: 800 }], columns, { x: 0, y: 0 });
  assert.equal(headings.length, 0);
  assert.equal(tasks[0].x, -500);
  assert.ok(tasks[0].y > 900);
});
check("a task dragged out of its column doesn't push new ones down", () => {
  const { tasks } = layoutTasks([task("n", "todo")], [{ ...task("far", "todo"), x: 5000, y: 5000 }], [{ column: "todo", x: 0, y: 0 }], columns, { x: 0, y: 0 });
  assert.ok(tasks[0].y < 100);
});
check("a deleted heading isn't written again while its tasks are there", () => {
  const { tasks, headings } = layoutTasks([task("n", "todo")], [{ ...task("o", "todo"), x: 40, y: 300 }], [], columns, { x: 0, y: 0 });
  assert.equal(headings.length, 0);
  assert.equal(tasks[0].x, 40);
  assert.ok(tasks[0].y > 300);
});
check("a column added later starts right of the others with its own heading", () => {
  const { tasks, headings } = layoutTasks([task("n", "qa")], [], [{ column: "todo", x: 0, y: 0 }, { column: "done", x: 360, y: 0 }], [...columns, "qa"], { x: 0, y: 0 });
  assert.deepEqual(headings.map((h) => h.column), ["qa"]);
  assert.ok(headings[0].x > 360 && tasks[0].x === headings[0].x);
});

console.log(`\n  ${passed} pass / ${failed} fail\n`);
if (failed) process.exit(1);
