import { NextRequest, NextResponse } from "next/server";
import { guardApiRequest, isGuardError } from "@/lib/api/route-guard";
import { apiDataClient } from "@/lib/api/api-data-client";
import { agentGate } from "@/lib/api/agent-gate";
import { apiRoute } from "@/lib/api/api-route";
import { askSetup, listSetupRequests, resolveSetup, withoutPlan } from "@/lib/data/setup-requests";
import { parseSetupRequest } from "@/lib/work/setup-requests-core";

/** The person's setup requests, newest first (`tasks:read`). */
async function handleGET(request: NextRequest) {
  const guard = await guardApiRequest(request, "tasks:read");
  if (isGuardError(guard)) return guard;
  const requests = await listSetupRequests(apiDataClient(guard.userId), guard.userId);
  return NextResponse.json({ requests: requests.map(withoutPlan) });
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

  return askSetup(db, guard, { ...resolved, action: parsed.action, reason: parsed.reason });
}

export const GET = apiRoute(handleGET);
export const POST = apiRoute(handlePOST);
