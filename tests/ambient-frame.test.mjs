// Decorative backgrounds: at most ~30 drawings a second on any monitor, and a still picture on a page that can't keep up.
import assert from "node:assert/strict";
import { isDrawDue, isPageTooSlow } from "../src/lib/ambient-frame.ts";

for (const hz of [30, 60, 75, 120, 144, 240]) {
  let drawn = 0, last = 0;
  for (let i = 1; i <= hz * 10; i++) { const now = (i * 1000) / hz; if (isDrawDue(now, last)) { drawn++; last = now; } }
  assert.ok(drawn / 10 >= 24 && drawn / 10 <= 34, `${hz} Hz draws ${drawn / 10}/s`);
}

let now = 1000;
const run = (gap, count) => { let slow = false; for (let i = 0; i < count; i++) { now += gap; slow = isPageTooSlow(now); assert.equal(isPageTooSlow(now), slow); } return slow; };
assert.equal(run(16.7, 300), false, "60 Hz");
assert.equal(run(33.4, 300), false, "a 30 Hz screen is not a slow page");
assert.equal(run(2000, 100), false, "a hidden tab is not a slow page");
assert.equal(run(80, 20) || run(16.7, 100), false, "a short hiccup is forgiven");
assert.equal(run(400, 20), true, "2.5 frames a second stops the motion");
assert.equal(run(16.7, 300), true, "and it stays stopped");
console.log("pass decorative backgrounds: capped drawing rate, still picture on a slow page");
