import { NextRequest, NextResponse } from "next/server";
import { guardApiRequest, isGuardError } from "@/lib/api/route-guard";
import { apiDataClient } from "@/lib/api/api-data-client";
import { isValidUuid, invalidIdResponse } from "@/lib/api/validate-id";
import { apiRoute } from "@/lib/api/api-route";
import { readProjectForSync } from "@/lib/desktop-sync/sync-source";
import { PROJECT_GONE, tablesFor } from "@/lib/desktop-sync/sync-tables";

/**
 * One project's rows for Guidon Desktop's offline copy
 * (docs/desktop-offline.md, lib/desktop-sync/sync-tables.ts): everything, or
 * with `?since=<ISO time>` only what changed since, plus every key so deletions
 * show. `?tables=` names the tables the desktop can apply (an older one, not
 * naming any, gets only those it knows). Read as the token's user, so RLS decides what comes back; a project
 * they can't see is 404, which tells the desktop to drop its copy.
 *
 * `tasks:read` (the tasks and their comments) and `project:read` (the rest).
 */
async function handleGET(request: NextRequest, { params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  if (!isValidUuid(projectId)) return invalidIdResponse("projectId");
  const guard = await guardApiRequest(request, "tasks:read", { projectId });
  if (isGuardError(guard)) return guard;
  if (!guard.scopes.includes("project:read")) {
    return NextResponse.json({ error: "This API key does not have the 'project:read' scope." }, { status: 403 });
  }

  const search = new URL(request.url).searchParams;
  const since = search.get("since");
  if (since !== null && !Number.isFinite(Date.parse(since))) {
    return NextResponse.json({ error: "`since` must be an ISO time from a previous answer's `now`." }, { status: 400 });
  }

  const payload = await readProjectForSync(
    apiDataClient(guard.userId),
    projectId,
    since && new Date(since).toISOString(),
    tablesFor(search.get("tables"))
  );
  if (!payload) return NextResponse.json({ error: PROJECT_GONE }, { status: 404 });
  return NextResponse.json(payload);
}

export const GET = apiRoute(handleGET);
