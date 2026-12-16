import { NextRequest, NextResponse } from "next/server";
import { guardApiRequest, isGuardError } from "@/lib/api/route-guard";
import { apiDataClient } from "@/lib/api/api-data-client";
import { isValidUuid, invalidIdResponse } from "@/lib/api/validate-id";
import { apiRoute } from "@/lib/api/api-route";
import { FILE_TABLES } from "@/lib/desktop-sync/push-core";
import { readSyncedFile, receiveFile } from "@/lib/desktop-sync/files-target";
import type { Row } from "@/lib/desktop-sync/sync-tables";

/**
 * Guidon Desktop's files for a kept project (docs/desktop-offline.md,
 * lib/desktop-sync/files-target.ts). GET `?table=&id=`: one file row's
 * stored bytes. POST (multipart: table, id, fields as JSON, file): a file
 * made on the desktop, stored the way the web app stores an upload; answers
 * one push result. Both act as the token's user, so RLS decides.
 */

type Params = { params: Promise<{ projectId: string }> };
type Guard = Exclude<Awaited<ReturnType<typeof guardApiRequest>>, NextResponse>;

const forbidden = (scope: string) => NextResponse.json({ error: `This API key does not have the '${scope}' scope.` }, { status: 403 });
/** Attachments are task content (comments:write, like the task attachment API); the others are the modules' (project:write). */
const writeScope = (table: string) => (table === "task_attachments" ? "comments:write" : "project:write");

async function open(request: NextRequest, params: Params["params"], scope: string): Promise<{ guard: Guard; projectId: string } | NextResponse> {
  const { projectId } = await params;
  if (!isValidUuid(projectId)) return invalidIdResponse("projectId");
  const guard = await guardApiRequest(request, scope === "read" ? "tasks:read" : "tasks:write", { projectId });
  if (isGuardError(guard)) return guard;
  return { guard, projectId };
}

async function handleGET(request: NextRequest, { params }: Params) {
  const opened = await open(request, params, "read");
  if (opened instanceof NextResponse) return opened;
  if (!opened.guard.scopes.includes("project:read")) return forbidden("project:read");
  const search = request.nextUrl.searchParams;
  const table = search.get("table") ?? "";
  const id = search.get("id") ?? "";
  if (!FILE_TABLES[table]) return NextResponse.json({ error: "Unknown file table." }, { status: 400 });
  if (!isValidUuid(id)) return invalidIdResponse("id");

  const blob = await readSyncedFile(apiDataClient(opened.guard.userId), opened.projectId, table, id).catch(() => null);
  if (!blob) return NextResponse.json({ error: "File not found in this project." }, { status: 404 });
  return new Response(blob, {
    headers: { "Content-Type": "application/octet-stream", "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store" },
  });
}

async function handlePOST(request: NextRequest, { params }: Params) {
  const opened = await open(request, params, "write");
  if (opened instanceof NextResponse) return opened;
  const { guard, projectId } = opened;

  const form = await request.formData().catch(() => null);
  const table = String(form?.get("table") ?? "");
  const id = String(form?.get("id") ?? "");
  const file = form?.get("file");
  const spec = FILE_TABLES[table];
  if (!spec) return NextResponse.json({ error: "Unknown file table." }, { status: 400 });
  if (!isValidUuid(id)) return invalidIdResponse("id");
  if (!(file instanceof File) || file.size === 0) return NextResponse.json({ error: "No file." }, { status: 400 });
  if (!guard.scopes.includes(writeScope(table))) return forbidden(writeScope(table));

  let sent: unknown;
  try {
    sent = JSON.parse(String(form?.get("fields") ?? "{}"));
  } catch {
    return NextResponse.json({ error: "`fields` must be JSON." }, { status: 400 });
  }
  if (!sent || typeof sent !== "object" || Array.isArray(sent)) return NextResponse.json({ error: "`fields` must be an object." }, { status: 400 });
  const fields: Row = Object.fromEntries(spec.fields.filter((field) => field in sent).map((field) => [field, (sent as Row)[field]]));

  const db = apiDataClient(guard.userId);
  const { data: project } = await db.from<{ id: string; organization_id: string }>("projects").select("id, organization_id").eq("id", projectId).maybeSingle();
  if (!project) return NextResponse.json({ error: "Project not found." }, { status: 404 });
  return NextResponse.json({ result: await receiveFile(db, guard.userId, project, { table, id, fields, file }) });
}

export const GET = apiRoute(handleGET);
export const POST = apiRoute(handlePOST);
