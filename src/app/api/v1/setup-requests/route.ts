import { NextRequest, NextResponse } from "next/server";
import { guardApiRequest, isGuardError } from "@/lib/api/route-guard";
import { apiDataClient } from "@/lib/api/api-data-client";
import { agentGate } from "@/lib/api/agent-gate";
import { apiRoute } from "@/lib/api/api-route";
import { createNotification } from "@/lib/data/notifications";
import { listSetupRequests, resolveSetup } from "@/lib/data/setup-requests";
import { SETUP_COLUMNS, SETUP_PENDING_MAX, parseSetupRequest, same, type SetupRequest } from "@/lib/work/setup-requests-core";

/** The person's setup requests, newest first (`tasks:read`). */
async function handleGET(request: NextRequest) {
  const guard = await guardApiRequest(request, "tasks:read");
  if (isGuardError(guard)) return guard;
  return NextResponse.json({ requests: await listSetupRequests(apiDataClient(guard.userId), guard.userId) });
}

/**
 * Asks the key's own user to create or set up a project or organization
 * (`tasks:write`). Nothing happens until they approve it on /today; the same
 * request asked twice is returned as it is (`created: false`).
 */
async function handlePOST(request: NextRequest) {
  const guard = await guardApiRequest(request, "tasks:write");
  if (isGuardError(guard)) return guard;

  const parsed = parseSetupRequest(await request.json().catch(() => null));
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });

  const db = apiDataClient(guard.userId);
  const resolved = await resolveSetup(db, guard.userId, parsed);
  if ("error" in resolved) return NextResponse.json({ error: resolved.error }, { status: resolved.status });
  if (resolved.project_id) {
    const blocked = await agentGate(db, guard, resolved.project_id, "can_read_context");
    if (blocked) return blocked;
  }

  const waiting = (await listSetupRequests(db, guard.userId)).filter((row) => row.status === "pending");
  const twin = waiting.find((row) => row.action === parsed.action && same(row.payload, resolved.payload) && row.organization_id === resolved.organization_id && row.project_id === resolved.project_id);
  if (twin) return NextResponse.json({ request: twin, created: false });
  if (waiting.length >= SETUP_PENDING_MAX) {
    return NextResponse.json({ error: `${waiting.length} requests already wait for this person. Let them decide first.` }, { status: 409 });
  }

  const app = guard.botLabel ?? guard.keyName ?? "An app";
  const { data: saved, error } = await db
    .from<SetupRequest>("agent_setup_requests")
    .insert({ ...resolved, action: parsed.action, reason: parsed.reason, app_name: app.slice(0, 120) })
    .select(SETUP_COLUMNS)
    .single();
  if (error || !saved) return NextResponse.json({ error: error?.message ?? "The request could not be saved." }, { status: 400 });

  const what = parsed.action.replace("_", " ");
  await createNotification({
    userId: guard.userId,
    projectId: saved.project_id,
    type: "agent_approval",
    title: `${app} asks to ${what}${saved.payload.target ? ` "${saved.payload.target}"` : ` "${saved.payload.values.name}"`}`.slice(0, 200),
    body: saved.reason?.slice(0, 1000) ?? null,
    link: `/today?request=${saved.id}`,
  });
  return NextResponse.json({ request: saved, created: true }, { status: 201 });
}

export const GET = apiRoute(handleGET);
export const POST = apiRoute(handlePOST);
