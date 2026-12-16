import { NextRequest, NextResponse } from "next/server";
import { guardApiRequest, isGuardError } from "@/lib/api/route-guard";
import { apiDataClient } from "@/lib/api/api-data-client";
import { isValidUuid, invalidIdResponse } from "@/lib/api/validate-id";
import { apiRoute } from "@/lib/api/api-route";
import { mutationsError, type Mutation } from "@/lib/desktop-sync/push-core";
import { applyMutations } from "@/lib/desktop-sync/push-target";
import { removeStoredFile } from "@/lib/desktop-sync/files-target";

/** The scope each table's mutations need, on top of `tasks:write`: the modules' API wants `project:write`. */
const TABLE_SCOPES: Record<string, string> = { task_comments: "comments:write", task_attempts: "attempts:write", task_attachments: "comments:write" };
const scopeFor = (table: string) => TABLE_SCOPES[table] ?? (table === "tasks" ? null : "project:write");

/**
 * Guidon Desktop sending edits it made offline to a kept project
 * (docs/desktop-offline.md, lib/desktop-sync/push-core.ts). Body:
 * `{ mutations: Mutation[] }`, at most 100; the answer has one result per
 * mutation, in order. Written as the token's user, so RLS and the tables'
 * checks decide; safe to send again after a lost answer.
 */
async function handlePOST(request: NextRequest, { params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  if (!isValidUuid(projectId)) return invalidIdResponse("projectId");
  const guard = await guardApiRequest(request, "tasks:write", { projectId });
  if (isGuardError(guard)) return guard;

  const body = (await request.json().catch(() => null)) as { mutations?: unknown } | null;
  const invalid = mutationsError(body?.mutations);
  if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });
  const mutations = body!.mutations as Mutation[];

  const missing = mutations.map((m) => scopeFor(m.table)).find((scope) => scope && !guard.scopes.includes(scope));
  if (missing) return NextResponse.json({ error: `This API key does not have the '${missing}' scope.` }, { status: 403 });

  return NextResponse.json({ results: await applyMutations(apiDataClient(guard.userId), guard.userId, projectId, mutations, removeStoredFile) });
}

export const POST = apiRoute(handlePOST);
