import "server-only";

import { isValidUuid } from "@/lib/api/validate-id";
import type { DataClient } from "@/lib/data-client";
import { effectiveOrgProjectLimit, hostedProjectLimitMessage, isHostedProjectLimitReached } from "@/lib/limits";
import { normalizeDisabledModules } from "@/lib/work/project-modules";
import { SETUP_COLUMNS, changedValues, setupStatus, type ParsedSetup, type SetupPayload, type SetupRequest, type SetupValues } from "@/lib/work/setup-requests-core";

/** The person's requests, newest first, with expired ones reported as expired. */
export async function listSetupRequests(db: DataClient, userId: string): Promise<SetupRequest[]> {
  const { data } = await db
    .from<SetupRequest>("agent_setup_requests")
    .select(SETUP_COLUMNS)
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(50);
  return (data ?? []).map((row) => ({ ...row, status: setupStatus(row) }));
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
