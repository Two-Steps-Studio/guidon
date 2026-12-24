/**
 * Live agents: which task an API/MCP call was about, and who to show as
 * working right now. Pure - tests/app-changes.test.mjs runs it directly.
 */

export const AGENT_ACTIVITIES = ["reading", "starting", "commenting", "recording", "messaging", "editing"] as const;
export type AgentActivity = (typeof AGENT_ACTIVITIES)[number];

const UUID = "([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})";
const TARGET = new RegExp(`^/api/v1/(tasks|projects)/${UUID}(?:/([a-z-]+))?`, "i");

export type PresenceTarget = { taskId: string | null; projectId: string | null; activity: AgentActivity };

/** What a call says about where the agent is; null for calls about no single task or project. */
export function presenceTarget(method: string, pathname: string): PresenceTarget | null {
  const [, kind, id, action] = TARGET.exec(pathname) ?? [];
  if (!id) return null;
  const activity: AgentActivity =
    method === "GET" || method === "HEAD" ? "reading"
    : action === "start" ? "starting"
    : action === "comment" ? "commenting"
    : action === "attempts" ? "recording"
    : action === "messages" ? "messaging"
    : "editing";
  return { taskId: kind === "tasks" ? id : null, projectId: kind === "projects" ? id : null, activity };
}

/** Without a call for this long the cursor rests: the agent may be busy in its own editor. */
const ACTIVE_MS = 90_000;
/** Without a claim on a task, an agent silent for this long has left. */
const GONE_MS = 10 * 60_000;

export type PresenceRow = {
  key_id: string;
  task_id: string | null;
  label: string | null;
  activity: AgentActivity;
  seen_at: string | Date;
  wrote_at: string | Date | null;
};
export type ClaimRow = { task_id: string; holder_key_id: string; holder_label: string | null; expires_at: string | Date };

export type LiveAgent = {
  id: string;
  label: string | null;
  taskId: string | null;
  /** null: it holds the task but made no call lately. */
  activity: AgentActivity | null;
};

const time = (value: string | Date) => new Date(value).getTime();

/** The agents to draw: the ones calling now, then the ones still holding a task they started. */
export function liveAgents(presence: readonly PresenceRow[], claims: readonly ClaimRow[], now: number): LiveAgent[] {
  const running = claims.filter((claim) => time(claim.expires_at) > now);
  const agents = presence.flatMap((row): LiveAgent[] => {
    const quiet = now - time(row.seen_at);
    if (quiet > GONE_MS) return [];
    const held = running.find((claim) => claim.holder_key_id === row.key_id)?.task_id ?? null;
    return quiet <= ACTIVE_MS
      // A call about the whole project (listing, messages) leaves it on the task it holds.
      ? [{ id: row.key_id, label: row.label, taskId: row.task_id ?? held, activity: row.activity }]
      : [{ id: row.key_id, label: row.label, taskId: held ?? row.task_id, activity: null }];
  });
  const shown = new Set(agents.map((agent) => agent.id));
  for (const claim of running) {
    if (shown.has(claim.holder_key_id)) continue;
    shown.add(claim.holder_key_id);
    agents.push({ id: claim.holder_key_id, label: claim.holder_label, taskId: claim.task_id, activity: null });
  }
  return agents.sort((a, b) => a.id.localeCompare(b.id));
}

const CURSOR_COLORS = ["#7c3aed", "#c2410c", "#0f766e", "#be185d", "#1d4ed8", "#4d7c0f"];
/** A colour per agent, the same for everyone looking; two agents share one only when all are taken. */
export function agentColors(agents: readonly { id: string }[]): Map<string, string> {
  const colors = new Map<string, string>();
  for (const { id } of agents) {
    let sum = 0;
    for (const char of id) sum = (sum * 31 + char.charCodeAt(0)) >>> 0;
    const own = sum % CURSOR_COLORS.length;
    const inOrder = [...CURSOR_COLORS.slice(own), ...CURSOR_COLORS.slice(0, own)];
    const taken = new Set(colors.values());
    colors.set(id, inOrder.find((color) => !taken.has(color)) ?? inOrder[0]);
  }
  return colors;
}
