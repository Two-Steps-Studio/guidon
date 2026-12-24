// What an app changed on a task and how it is undone (src/lib/work/app-changes-core.ts):
// diffs, what gets stored, parsing stored rows, and undo that never overwrites a later edit.
import assert from "node:assert/strict";
import { appChangeDetails, diffTaskFields, isRestorable, parseAppChange, parseUndo, undoPatch } from "../src/lib/work/app-changes-core.ts";
import { decisionRefusal, effectiveStatus, parseApprovalRequestBody, sortInbox } from "../src/lib/work/agent-approvals-core.ts";

let passed = 0, failed = 0;
function check(name, fn) {
  try { fn(); passed++; console.log(`  pass  ${name}`); }
  catch (error) { failed++; console.log(`  FAIL  ${name}\n        ${error.message}`); }
}

const before = { title: "Fix login", description: null, status: "todo", priority: "medium", due_date: "2026-11-02T00:00:00+00:00", sort_order: 3 };

console.log("\n  Diff");
check("only tracked fields that really change", () => assert.deepEqual(
  diffTaskFields(before, { title: "Fix login redirect", priority: "medium", sort_order: 9 }),
  { title: { from: "Fix login", to: "Fix login redirect" } },
));
check("empty text and null are the same", () => assert.deepEqual(diffTaskFields(before, { description: "" }), {}));
check("the same instant in another format is no change", () => assert.deepEqual(diffTaskFields(before, { due_date: "2026-11-02T00:00:00.000Z" }), {}));
check("clearing a due date is a change", () => assert.deepEqual(
  diffTaskFields(before, { due_date: null }),
  { due_date: { from: "2026-11-02T00:00:00.000Z", to: null } },
));
check("a status move is recorded", () => assert.deepEqual(diffTaskFields(before, { status: "done" }), { status: { from: "todo", to: "done" } }));

console.log("\n  Stored details");
check("the key name is kept, trimmed and bounded", () => {
  const details = appChangeDetails("  Claude Code  ", { title: { from: "a", to: "b" } });
  assert.equal(details.key_name, "Claude Code");
  assert.equal(appChangeDetails("x".repeat(500), {}).key_name.length, 120);
  assert.equal(appChangeDetails("   ", {}).key_name, null);
});
check("very long text is cut and no longer offered for undo", () => {
  const long = "a".repeat(10000);
  const details = appChangeDetails(null, { description: { from: null, to: long } });
  assert.ok(details.changes.description.to.length < long.length);
  assert.equal(isRestorable(details.changes.description), false);
  assert.deepEqual(undoPatch(details.changes, { description: details.changes.description.to }).patch, {});
});
check("a stored row reads back", () => {
  const details = appChangeDetails("Cursor", { status: { from: "todo", to: "review" } });
  assert.deepEqual(parseAppChange(JSON.parse(JSON.stringify(details))), details);
});
check("rows that aren't an app's change are ignored", () => {
  assert.equal(parseAppChange(null), null);
  assert.equal(parseAppChange({}), null);
  assert.equal(parseAppChange({ via: "browser", changes: { title: { from: "a", to: "b" } } }), null);
  assert.equal(parseAppChange({ via: "api", changes: {} }), null);
  assert.equal(parseAppChange({ via: "api", changes: { title: { from: 1, to: "b" } } }), null);
  assert.equal(parseAppChange({ via: "api", changes: { title: "b" } }), null);
});
check("unknown fields in a row are dropped, not trusted", () => assert.deepEqual(
  parseAppChange({ via: "api", key_name: "x", changes: { title: { from: "a", to: "b" }, project_id: { from: "p1", to: "p2" } } }).changes,
  { title: { from: "a", to: "b" } },
));
check("an undo row reads back", () => assert.deepEqual(
  parseUndo({ undo_of: "log-1", changes: { status: { from: "review", to: "todo" } } }),
  { undo_of: "log-1", changes: { status: { from: "review", to: "todo" } } },
));

console.log("\n  Undo");
const change = { title: { from: "Fix login", to: "Fix login redirect" }, status: { from: "todo", to: "review" } };
check("puts back every field that still holds the app's value", () => {
  const result = undoPatch(change, { title: "Fix login redirect", status: "review" });
  assert.deepEqual(result.patch, { title: "Fix login", status: "todo" });
  assert.deepEqual(result.changedSince, []);
});
check("leaves a field someone changed since, and says so", () => {
  const result = undoPatch(change, { title: "Fix login redirect on Safari", status: "review" });
  assert.deepEqual(result.patch, { status: "todo" });
  assert.deepEqual(result.changedSince, ["title"]);
});
check("nothing to do when every field changed since", () => {
  const result = undoPatch(change, { title: "Other", status: "done" });
  assert.deepEqual(result.patch, {});
  assert.deepEqual(result.changedSince.sort(), ["status", "title"]);
});
check("restores a cleared value", () => assert.deepEqual(
  undoPatch({ due_date: { from: "2026-11-02T00:00:00.000Z", to: null } }, { due_date: null }).patch,
  { due_date: "2026-11-02T00:00:00.000Z" },
));
check("the undo row describes the reverse change", () => assert.deepEqual(
  undoPatch(change, { title: "Fix login redirect", status: "review" }).reverted,
  { title: { from: "Fix login redirect", to: "Fix login" }, status: { from: "review", to: "todo" } },
));

console.log("\n  Approval requests");
check("a request names one of the two actions", () => {
  assert.deepEqual(parseApprovalRequestBody({ action: "complete_task", reason: "  CI is green  " }), { action: "complete_task", reason: "CI is green" });
  assert.deepEqual(parseApprovalRequestBody({ action: "delete_task" }), { action: "delete_task", reason: null });
  assert.ok("error" in parseApprovalRequestBody({ action: "drop_project" }));
  assert.ok("error" in parseApprovalRequestBody({}));
  assert.ok("error" in parseApprovalRequestBody(null));
  assert.ok("error" in parseApprovalRequestBody([]));
});
check("the reason is text with a bound", () => {
  assert.ok("error" in parseApprovalRequestBody({ action: "complete_task", reason: 5 }));
  assert.ok("error" in parseApprovalRequestBody({ action: "complete_task", reason: "x".repeat(2001) }));
  assert.deepEqual(parseApprovalRequestBody({ action: "complete_task", reason: "   " }), { action: "complete_task", reason: null });
});
const now = new Date("2026-10-28T12:00:00Z");
check("a waiting request past its expiry reads as expired", () => {
  assert.equal(effectiveStatus({ status: "pending", expires_at: "2026-10-28T11:59:59Z" }, now), "expired");
  assert.equal(effectiveStatus({ status: "pending", expires_at: "2026-10-29T00:00:00Z" }, now), "pending");
  assert.equal(effectiveStatus({ status: "approved", expires_at: "2026-10-01T00:00:00Z" }, now), "approved");
});
check("the inbox shows waiting requests first, the one expiring soonest on top", () => {
  const rows = [
    { id: "old-decided", status: "rejected", created_at: "2026-10-20T00:00:00Z", expires_at: "2026-10-27T00:00:00Z" },
    { id: "late", status: "pending", created_at: "2026-10-28T10:00:00Z", expires_at: "2026-11-04T10:00:00Z" },
    { id: "new-decided", status: "approved", created_at: "2026-10-26T00:00:00Z", expires_at: "2026-11-02T00:00:00Z" },
    { id: "soon", status: "pending", created_at: "2026-10-22T00:00:00Z", expires_at: "2026-10-29T00:00:00Z" },
    { id: "lapsed", status: "pending", created_at: "2026-10-27T00:00:00Z", expires_at: "2026-10-28T00:00:00Z" },
  ];
  assert.deepEqual(sortInbox(rows, now).map((row) => row.id), ["soon", "late", "lapsed", "new-decided", "old-decided"]);
});
check("database refusals are told apart", () => {
  assert.equal(decisionRefusal("Already decided"), "already_decided");
  assert.equal(decisionRefusal("Expired"), "expired");
  assert.equal(decisionRefusal("The task no longer exists"), "task_gone");
  assert.equal(decisionRefusal("Only project owners and admins can decide"), "forbidden");
  assert.equal(decisionRefusal("something internal: relation x"), "unknown");
  assert.equal(decisionRefusal(undefined), "unknown");
});

const { agentColors, liveAgents, presenceTarget } = await import("../src/lib/work/agent-presence-core.ts");
const T = "11111111-1111-4111-8111-111111111111", P = "22222222-2222-4222-8222-222222222222";
check("an API call says which task the agent is on and what it does", () => {
  assert.deepEqual(presenceTarget("GET", `/api/v1/tasks/${T}/context`), { taskId: T, projectId: null, activity: "reading" });
  assert.equal(presenceTarget("POST", `/api/v1/tasks/${T}/start`).activity, "starting");
  assert.equal(presenceTarget("POST", `/api/v1/tasks/${T}/comment`).activity, "commenting");
  assert.equal(presenceTarget("POST", `/api/v1/tasks/${T}/attempts`).activity, "recording");
  assert.deepEqual(presenceTarget("POST", `/api/v1/projects/${P}/tasks`), { taskId: null, projectId: P, activity: "editing" });
  assert.equal(presenceTarget("GET", "/api/v1/projects"), null);
  assert.equal(presenceTarget("GET", "/api/v1/tasks/not-an-id"), null);
});
check("a cursor rests on the task the agent holds, and leaves when it goes quiet", () => {
  const at = now.getTime(), ago = (ms) => new Date(at - ms).toISOString();
  const seen = (ms) => ({ key_id: "k", task_id: "read", label: "Claude", activity: "reading", seen_at: ago(ms), wrote_at: null });
  const claim = { task_id: "held", holder_key_id: "k", holder_label: "Claude", expires_at: ago(-60_000) };
  assert.deepEqual(liveAgents([seen(1000)], [claim], at), [{ id: "k", label: "Claude", taskId: "read", activity: "reading" }]);
  assert.deepEqual(liveAgents([seen(120_000)], [claim], at), [{ id: "k", label: "Claude", taskId: "held", activity: null }]);
  assert.deepEqual(liveAgents([seen(3_600_000)], [claim], at), [{ id: "k", label: "Claude", taskId: "held", activity: null }]);
  assert.deepEqual(liveAgents([seen(3_600_000)], [{ ...claim, expires_at: ago(1) }], at), []);
});
check("agents at work together never share a colour while one is free", () => {
  const six = Array.from({ length: 6 }, (_, n) => ({ id: `agent-${n}` }));
  assert.equal(new Set(agentColors(six).values()).size, 6);
  assert.deepEqual(agentColors(six), agentColors(six));
  assert.ok(agentColors([...six, { id: "seventh" }]).get("seventh"));
});

const { findRecipient, isUnread } = await import("../src/lib/work/agent-messages-core.ts");
check("an agent can name a teammate the way people do", () => {
  const team = [{ id: "1", name: "Kuba Nowak", email: "kuba@x.test", role: "developer" }, { id: "2", name: "Maya Chen", email: "maya@x.test", role: "owner" }, { id: "3", name: "Maya Lis", email: "m@x.test", role: "tester" }];
  assert.equal(findRecipient("kuba", team).id, "1");
  assert.equal(findRecipient("Maya Chen", team).id, "2");
  assert.equal(findRecipient("M@x.test", team).id, "3");
  assert.match(findRecipient("Maya", team).error, /Several members match/);
  assert.match(findRecipient("Zoe", team).error, /No member/);
});
check("a message waits for the others it is meant for, until read", () => {
  const message = { id: "m", task_id: null, sender_id: "1", sender_label: "Claude", recipient_id: null, body: "x", created_at: "2026-10-28T10:00:00Z" };
  assert.equal(isUnread(message, { userId: "1", label: "Claude" }, null), false);
  assert.equal(isUnread(message, { userId: "1", label: "Codex" }, null), true);
  assert.equal(isUnread(message, { userId: "2", label: "Claude" }, null), true);
  assert.equal(isUnread(message, { userId: "2", label: "Claude" }, "2026-10-28T10:00:00.001Z"), false);
  assert.equal(isUnread({ ...message, recipient_id: "3" }, { userId: "2", label: "Claude" }, null), false);
});

const { reviewSince, buildDeck, dayCandidates, localDate, DECK_LIMIT } = await import("../src/lib/work/morning-review-core.ts");
const reviewTask = (id, extra = {}) => ({ id, project_id: "p", title: id, status: "todo", is_done: false, priority: "medium", tags: [], due_date: null, assignee_id: "me", created_by: "x", created_at: "2026-10-28T08:00:00Z", recurrence_rule: null, ...extra });
check("the review starts at the last one, a day back at first, never over a week", () => {
  const now = Date.parse("2026-10-28T08:00:00Z"), day = 86_400_000;
  assert.equal(reviewSince(undefined, now).getTime(), now - day);
  assert.equal(reviewSince(String(now - 3 * day), now).getTime(), now - 3 * day);
  assert.equal(reviewSince(String(now - 30 * day), now).getTime(), now - 7 * day);
  for (const broken of ["abc", "-5", String(now + day)]) assert.equal(reviewSince(broken, now).getTime(), now - day);
});
check("the deck: people waiting first, then own late work, then reports", () => {
  const input = {
    setups: [{ id: "s" }], approvals: [{ id: "a", task_id: "asked" }], userId: "me", managed: new Set(["p"]), reportTags: ["in-game"], today: "2026-10-28",
    tasks: [
      reviewTask("asked", { status: "review" }),
      reviewTask("report", { status: "backlog", assignee_id: null, tags: ["bug", "in-game"] }),
      reviewTask("plain-new", { status: "backlog", assignee_id: null }),
      reviewTask("late", { due_date: "2026-10-27T00:00:00.000Z" }),
      reviewTask("due-today", { due_date: "2026-10-28T00:00:00.000Z" }),
      reviewTask("late-of-someone", { due_date: "2026-10-01", assignee_id: "other" }),
      reviewTask("review", { status: "review", assignee_id: "other" }),
      reviewTask("review-elsewhere", { status: "review", assignee_id: "other", project_id: "q" }),
    ],
  };
  assert.deepEqual(buildDeck(input).cards.map((card) => `${card.kind}:${card.id}`), ["setup:s", "approval:a", "review:review", "overdue:late", "report:report"]);
  const many = buildDeck({ ...input, tasks: Array.from({ length: 40 }, (_, i) => reviewTask(`r${i}`, { status: "review" })) });
  assert.deepEqual([many.cards.length, many.left], [DECK_LIMIT, 42 - DECK_LIMIT]);
});
check("today's candidates: started, then nearest date, then priority", () => {
  const list = [reviewTask("low", { priority: "low" }), reviewTask("dated", { due_date: "2026-11-01" }), reviewTask("critical", { priority: "critical" }), reviewTask("started", { status: "in_progress" }), reviewTask("done", { is_done: true }), reviewTask("reviewed", { status: "review" })];
  assert.deepEqual(dayCandidates(list).map((task) => task.id), ["started", "dated", "critical", "low"]);
  assert.equal(localDate(7, new Date(2026, 11, 28, 23, 30)), "2027-01-04");
});

const { parseSetupRequest, changedValues, editedSince, setupStatus, same } = await import("../src/lib/work/setup-requests-core.ts");
check("a setup request keeps only what its action takes", () => {
  assert.deepEqual(parseSetupRequest({ action: "create_project", name: " Home ", template: "personal", new_organization: "Me", reason: "" }),
    { action: "create_project", values: { name: "Home" }, template: "personal", new_organization: "Me", reason: null });
  assert.deepEqual(parseSetupRequest({ action: "update_project", project_id: "p", description: "", hidden_sections: ["context", "roadmap", "roadmap"] }),
    { action: "update_project", values: { description: null, hidden_sections: ["roadmap", "context"] }, project_id: "p", reason: null });
  for (const bad of [
    null, [], {}, { action: "delete_project", project_id: "p" }, { action: "create_project" }, { action: "create_project", name: "  " },
    { action: "create_project", name: "x".repeat(101) }, { action: "create_project", name: "x", template: "toString" }, { action: "create_project", name: "x", project_type: "movie" },
    { action: "create_project", name: "x", organization_id: "o", new_organization: "n" }, { action: "create_project", name: 7 },
    { action: "update_project", project_id: "p" }, { action: "update_project", name: "x" }, { action: "update_project", project_id: "p", hidden_sections: ["settings"] },
    { action: "update_organization", organization_id: "o", project_type: "game" }, { action: "update_project", project_id: "p", visibility: "organization" },
  ]) assert.ok("error" in parseSetupRequest(bad), JSON.stringify(bad));
});
check("a change shows before and after, and is refused once someone edited it", () => {
  const now = { name: "Emberfall", description: null, project_type: "game", hidden_sections: [] };
  const change = changedValues({ name: "Emberfall", description: "A platformer", hidden_sections: ["roadmap"] }, now);
  assert.deepEqual(change, { values: { description: "A platformer", hidden_sections: ["roadmap"] }, before: { description: null, hidden_sections: [] } });
  assert.equal(changedValues({ name: "Emberfall" }, now), null);
  assert.equal(editedSince(change.before, { ...now, name: "Other" }), false);
  assert.equal(editedSince(change.before, { ...now, description: "Mine" }), true);
  assert.ok(same({ a: 1, b: { c: 2, d: 3 } }, { b: { d: 3, c: 2 }, a: 1 }));
  assert.equal(setupStatus({ status: "pending", expires_at: "2026-01-01T00:00:00Z" }), "expired");
});

const organize = await import("../src/lib/work/organize-core.ts");
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
check("a plan is refused whole when one change is wrong", () => {
  const refuse = (change, pattern) => assert.match(organize.parseOrganize({ changes: [change] }).error, pattern);
  refuse({ type: "task", id: uuid(1), delete: true }, /can't be deleted/);
  refuse({ type: "file", id: uuid(1), delete: true }, /can't be deleted/);
  refuse({ type: "decision", id: uuid(1), duplicate_of: uuid(2) }, /for tasks/);
  refuse({ type: "task", id: uuid(1), duplicate_of: uuid(1) }, /other task/);
  refuse({ type: "task", id: uuid(1), set: { project_id: uuid(2) } }, /project_id/);
  refuse({ type: "task", id: uuid(1), set: {} }, /empty/);
  refuse({ type: "task", id: uuid(1), title: "x" }, /inside set/);
  refuse({ type: "constructor", id: uuid(1), set: {} }, /type must be/);
  refuse(null, /type must be/);
  assert.match(organize.parseOrganize({ changes: [1, 2].map(() => ({ type: "task", id: uuid(1), set: { title: "x" } })) }).error, /already in this plan/);
  assert.match(organize.parseOrganize({ changes: [{ type: "task", id: uuid(1), duplicate_of: uuid(2) }, { type: "task", id: uuid(2), duplicate_of: uuid(3) }] }).error, /itself closed/);
  assert.ok(organize.parseOrganize({ changes: Array.from({ length: 101 }, (_, n) => ({ type: "task", id: uuid(n), set: { title: "x" } })) }).error);
});
check("only what differs is planned, and a later edit is noticed", () => {
  const [change] = organize.parseOrganize({ changes: [{ type: "task", id: uuid(1), set: { title: "Jump", tags: ["bug"], due_date: "2026-12-29" } }] }).changes;
  const row = { title: "jump", tags: ["bug"], due_date: new Date("2026-12-29T00:00:00Z") };
  const planned = organize.planChange(change, row);
  assert.deepEqual([planned.before, planned.set], [{ title: "jump" }, { title: "Jump" }]);
  assert.equal(organize.changedSince(planned, row), false);
  assert.equal(organize.changedSince(planned, { ...row, title: "Jump higher" }), true);
  assert.equal(organize.planChange(change, { ...row, title: "Jump" }), null);
  const [rename] = organize.parseOrganize({ changes: [{ type: "file", id: uuid(2), set: { name: "hero.html" } }] }).changes;
  assert.match(organize.planChange(rename, { name: "a.png" }).error, /extension/);
});
check("the inventory shows every item once, page by page, and what is messy", () => {
  const task = (n, extra) => ({ id: uuid(n), title: `Level ${n} needs lighting`, status: "todo", is_done: false, tags: ["Bug"], updated_at: now.toISOString(), ...extra });
  const tasks = Array.from({ length: 900 }, (_, n) => task(n));
  tasks.push(task(900, { title: "Fix the wall jump", tags: ["bug"] }), task(901, { title: "fix the wall jump", tags: [] }));
  const memories = [{ id: uuid(950), content: "We use Godot 4" }, { id: uuid(951), content: "we use godot 4" }];
  const inventory = { project: { name: "Emberfall", description: null }, columns: [{ status: "todo", label: "Todo", isDone: false }], priorities: [], items: { task: tasks, memory: memories } };
  const first = organize.inventoryPage(inventory, 1, now);
  assert.ok(first.pages > 1);
  const all = Array.from({ length: first.pages }, (_, n) => organize.inventoryPage(inventory, n + 1, now).text).join("");
  for (const { id } of tasks.slice(0, 900)) assert.equal(all.split(`- ${id} `).length, 2, id);
  for (const pattern of [/Likely duplicates/, /Bug \/ bug/, /without tags \(1\)/, /Likely repeated memory/]) assert.match(first.text, pattern);
});

console.log(`\n  ${passed} pass / ${failed} fail\n`);
process.exit(failed ? 1 : 0);
