import { NextRequest, NextResponse } from "next/server";
import { guardApiRequest, isGuardError } from "@/lib/api/route-guard";
import { apiDataClient } from "@/lib/api/api-data-client";
import { isValidUuid, invalidIdResponse } from "@/lib/api/validate-id";
import { apiRoute } from "@/lib/api/api-route";
import { agentGate } from "@/lib/api/agent-gate";
import { listTeam } from "@/lib/data/agent-messages";
import { liveAgents, type ClaimRow, type PresenceRow } from "@/lib/work/agent-presence-core";

/**
 * Who works on the project right now: its members, and the agents at work
 * with the task each one is on - so two people's agents don't take on the
 * same thing (`tasks:read`).
 */
async function handleGET(request: NextRequest, { params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  if (!isValidUuid(projectId)) return invalidIdResponse("projectId");
  const guard = await guardApiRequest(request, "tasks:read", { projectId });
  if (isGuardError(guard)) return guard;

  const db = apiDataClient(guard.userId);
  const { data: project } = await db.from("projects").select("id").eq("id", projectId).maybeSingle();
  if (!project) return NextResponse.json({ error: "Project not found." }, { status: 404 });
  const blocked = await agentGate(db, guard, projectId, "can_read_context");
  if (blocked) return blocked;

  const [team, presence, claims] = await Promise.all([
    listTeam(db, projectId),
    db.from<PresenceRow & { user_id: string }>("agent_presence").select("key_id, user_id, task_id, label, activity, seen_at, wrote_at").eq("project_id", projectId).limit(50),
    db.from<ClaimRow & { holder_user_id: string }>("task_claims").select("task_id, holder_key_id, holder_user_id, holder_label, expires_at").eq("project_id", projectId).limit(50),
  ]);
  const agents = liveAgents(presence.data, claims.data, Date.now());
  const taskIds = [...new Set(agents.flatMap((agent) => (agent.taskId ? [agent.taskId] : [])))];
  const { data: tasks } = taskIds.length
    ? await db.from<{ id: string; title: string; status: string }>("tasks").select("id, title, status").in("id", taskIds)
    : { data: [] };
  const owners = new Map<string, string>([
    ...claims.data.map((row) => [row.holder_key_id, row.holder_user_id] as const),
    ...presence.data.map((row) => [row.key_id, row.user_id] as const),
  ]);

  return NextResponse.json({
    members: team.map(({ id, name, role }) => ({ id, name, role })),
    agents: agents.map((agent) => ({
      app: agent.label,
      person: team.find((member) => member.id === owners.get(agent.id))?.name ?? null,
      you: agent.id === guard.apiKeyId,
      doing: agent.activity ?? "working",
      task: tasks.find((task) => task.id === agent.taskId) ?? null,
    })),
  });
}

export const GET = apiRoute(handleGET);
