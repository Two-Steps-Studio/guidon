import "server-only";

import { NextResponse } from "next/server";
import type { ApiKeyIdentity } from "@/lib/api/api-key-auth";
import { isValidUuid } from "@/lib/api/validate-id";
import type { DataClient } from "@/lib/data-client";
import { createNotification } from "@/lib/data/notifications";
import { effectiveOrgProjectLimit, hostedProjectLimitMessage, isHostedProjectLimitReached } from "@/lib/limits";
import { normalizeDisabledModules } from "@/lib/work/project-modules";
import { SETUP_COLUMNS, SETUP_PENDING_MAX, changedValues, same, setupStatus, type ParsedSetup, type SetupPayload, type SetupRequest, type SetupValues } from "@/lib/work/setup-requests-core";

/** The person's requests, newest first, with expired ones reported as expired. */
export async function listSetupRequests(db: DataClient, userId: string): Promise<SetupRequest[]> {
  const { data, error } = await db
    .from<SetupRequest>("agent_setup_requests")
    .select(SETUP_COLUMNS)
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(50);
  // An empty list would let an agent ask twice and tell the person nothing waits.
  if (error) throw new Error(`Setup requests could not be read: ${error.message}`);
  return (data ?? []).map((row) => ({ ...row, status: setupStatus(row) }));
}

/** For the agent that asked: a plan's changes only by number, it sent them itself. */
export function withoutPlan(request: SetupRequest) {
  const { target, changes } = request.payload;
  return changes ? { ...request, payload: { target, changes: changes.length } } : request;
}

/** Saves a request for the key's own user and tells them; the same one asked twice is returned as it is (`created: false`). */
export async function askSetup(
  db: DataClient,
  guard: Pick<ApiKeyIdentity, "userId" | "botLabel" | "keyName">,
  ask: Pick<SetupRequest, "action" | "payload" | "organization_id" | "project_id" | "reason">
): Promise<NextResponse> {
  const waiting = (await listSetupRequests(db, guard.userId)).filter((row) => row.status === "pending");
  const twin = waiting.find((row) => row.action === ask.action && same(row.payload, ask.payload) && row.organization_id === ask.organization_id && row.project_id === ask.project_id);
  if (twin) return NextResponse.json({ request: withoutPlan(twin), created: false });
  if (waiting.length >= SETUP_PENDING_MAX) {
    return NextResponse.json({ error: `${waiting.length} requests already wait for this person. Let them decide first.` }, { status: 409 });
  }

  const app = guard.botLabel ?? guard.keyName ?? "An app";
  const { data: saved, error } = await db.from<SetupRequest>("agent_setup_requests").insert({ ...ask, app_name: app.slice(0, 120) }).select(SETUP_COLUMNS).single();
  if (error || !saved) return NextResponse.json({ error: error?.message ?? "The request could not be saved." }, { status: 400 });

  await createNotification({
    userId: guard.userId,
    projectId: saved.project_id,
    type: "agent_approval",
    title: `${app} asks to ${ask.action.replace("_", " ")} "${saved.payload.target ?? saved.payload.values.name}"`.slice(0, 200),
    body: saved.reason?.slice(0, 1000) ?? null,
    link: `/today?request=${saved.id}`,
  });
  return NextResponse.json({ request: withoutPlan(saved), created: true }, { status: 201 });
}

type Role = { role: string };
const manages = (row: Role | null) => row?.role === "owner" || row?.role === "admin";

/** The project as it is now, or null when the person can't manage it. */
export async function currentProject(db: DataClient, userId: string, id: string): Promise<SetupValues | null> {
  const [{ data: membership }, { data: project }] = await Promise.all([
    db.from<Role>("project_members").select("role").eq("project_id", id).eq("user_id", userId).maybeSingle(),
    db
      .from<{ name: string; description: string | null; project_type: string | null; disabled_modules: string[] | null }>("projects")
      .select("name, description, project_type, disabled_modules")
      .eq("id", id)
      .maybeSingle(),
  ]);
  if (!project || !manages(membership)) return null;
  const { disabled_modules, ...values } = project;
  return { ...values, hidden_sections: normalizeDisabledModules(disabled_modules) };
}

/** The organization as it is now, or null when the person can't manage it. */
export async function currentOrganization(db: DataClient, userId: string, id: string): Promise<SetupValues | null> {
  const [{ data: membership }, { data: organization }] = await Promise.all([
    db.from<Role>("organization_members").select("role").eq("organization_id", id).eq("user_id", userId).maybeSingle(),
    db.from<{ name: string; description: string | null }>("organizations").select("name, description").eq("id", id).maybeSingle(),
  ]);
  return organization && manages(membership) ? organization : null;
}

type Resolved = { payload: SetupPayload; organization_id: string | null; project_id: string | null };
type Refusal = { error: string; status: number };

/** Ties a parsed request to real rows, so the person is never asked to approve something that can't happen. */
export async function resolveSetup(db: DataClient, userId: string, parsed: ParsedSetup): Promise<Resolved | Refusal> {
  if (parsed.action === "create_organization") return { payload: { values: parsed.values }, organization_id: null, project_id: null };
  if (parsed.action === "create_project") return resolveNewProject(db, userId, parsed);

  const isProject = parsed.action === "update_project";
  const id = (isProject ? parsed.project_id : parsed.organization_id) ?? "";
  const current = isValidUuid(id) ? await (isProject ? currentProject : currentOrganization)(db, userId, id) : null;
  if (!current) return { error: `${isProject ? "Project" : "Organization"} not found, or this person is not its owner or admin.`, status: 404 };
  const change = changedValues(parsed.values, current);
  if (!change) return { error: "Nothing to change - it is already set that way.", status: 400 };
  return { payload: { ...change, target: current.name }, organization_id: isProject ? null : id, project_id: isProject ? id : null };
}

async function resolveNewProject(db: DataClient, userId: string, parsed: ParsedSetup): Promise<Resolved | Refusal> {
  const payload: SetupPayload = { values: parsed.values, ...(parsed.template && { template: parsed.template }) };
  if (parsed.new_organization) return { payload: { ...payload, new_organization: parsed.new_organization }, organization_id: null, project_id: null };

  const { data: memberships } = await db.from<{ organization_id: string }>("organization_members").select("organization_id").eq("user_id", userId).limit(200);
  const { data: organizations } = memberships.length
    ? await db.from<{ id: string; name: string; project_limit: number }>("organizations").select("id, name, project_limit").in("id", memberships.map((row) => row.organization_id))
    : { data: [] };
  if (parsed.organization_id === undefined && organizations.length !== 1) {
    return organizations.length
      ? { error: `Say which organization: ${organizations.slice(0, 20).map((row) => `${row.name} (${row.id})`).join(", ")}. Or send new_organization.`, status: 400 }
      : { error: "This person has no organization yet. Send new_organization with a name for one.", status: 400 };
  }
  const organization = parsed.organization_id === undefined ? organizations[0] : organizations.find((row) => row.id === parsed.organization_id);
  if (!organization) return { error: "Organization not found. See list_organizations (GET /api/v1/organizations).", status: 404 };

  const [{ data: count }, limit] = await Promise.all([
    db.from("projects").eq("organization_id", organization.id).count(),
    effectiveOrgProjectLimit(organization.id, organization.project_limit),
  ]);
  if (isHostedProjectLimitReached(count, limit)) return { error: hostedProjectLimitMessage(limit), status: 403 };
  return { payload: { ...payload, target: organization.name }, organization_id: organization.id, project_id: null };
}
