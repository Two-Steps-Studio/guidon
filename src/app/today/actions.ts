"use server";

import { revalidatePath } from "next/cache";
import { isValidUuid } from "@/lib/api/validate-id";
import { insertOrganization, insertProject } from "@/lib/data/create-workspace";
import { getCurrentUser } from "@/lib/data/current-user";
import { logActivity } from "@/lib/data/log-activity";
import { applyPlan } from "./apply-plan";
import { currentOrganization, currentProject } from "@/lib/data/setup-requests";
import { dataClient } from "@/lib/data-client";
import { tr } from "@/lib/i18n/server-errors";
import { PROJECT_TEMPLATES } from "@/lib/work/project-modules";
import { SETUP_COLUMNS, editedSince, setupStatus, type SetupRequest } from "@/lib/work/setup-requests-core";

/**
 * The person's answer to their agent's setup request. The decision is
 * written first and only takes a pending request, so two clicks (or two
 * tabs) never create anything twice; the change then runs as the person,
 * under the same RLS and plan limits as the dialogs, and `result` tells the
 * agent what came of it. `leftOut`: ids the person unticked in a plan.
 */
export async function decideSetupRequest(requestId: string, approve: boolean, leftOut: string[] = []): Promise<{ error: string | null; skipped?: number }> {
  const user = await getCurrentUser();
  if (!isValidUuid(requestId)) return { error: await tr("This request could not be decided.") };
  const db = dataClient(user.id);

  const { data: request } = await db.from<SetupRequest>("agent_setup_requests").select(SETUP_COLUMNS).eq("id", requestId).eq("user_id", user.id).maybeSingle();
  if (!request) return { error: await tr("This request could not be decided.") };
  if (setupStatus(request) === "expired") return { error: await tr("This request expired. The agent can ask again.") };

  const { data: taken } = await db
    .from<{ id: string }>("agent_setup_requests")
    .update({ status: approve ? "approved" : "rejected", decided_at: new Date().toISOString() })
    .eq("id", requestId)
    .eq("user_id", user.id)
    .eq("status", "pending")
    .select("id");
  if (!taken?.length) return { error: await tr("Someone already decided this request.") };
  // Answered here, so the bell has nothing left to say about it.
  await db.from("notifications").update({ read_at: new Date().toISOString() }).eq("user_id", user.id).eq("link", `/today?request=${requestId}`);
  if (!approve) return { error: null };

  let result: NonNullable<SetupRequest["result"]>;
  try {
    result = request.action === "organize_project" ? await applyPlan(user.id, request, leftOut) : await carryOut(user.id, request);
  } catch (error) {
    console.error(`Setup request ${requestId} failed:`, error);
    result = { error: await tr("This request could not be decided.") };
  }
  await db.from("agent_setup_requests").update({ status: result.error ? "failed" : "approved", result }).eq("id", requestId).eq("user_id", user.id);
  revalidatePath("/", "layout");
  return { error: result.error ?? null, skipped: result.skipped?.length };
}

async function carryOut(userId: string, { action, payload, organization_id, project_id }: SetupRequest): Promise<NonNullable<SetupRequest["result"]>> {
  const db = dataClient(userId);
  const { values, before = {} } = payload;
  const name = values.name ?? "";

  if (action === "create_organization") {
    const created = await insertOrganization(userId, name, values.description);
    return created.error !== null ? { error: created.error } : { organization_id: created.id };
  }

  if (action === "create_project") {
    let organizationId = organization_id;
    if (payload.new_organization) {
      const created = await insertOrganization(userId, payload.new_organization);
      if (created.error !== null) return { error: created.error };
      organizationId = created.id;
    }
    const { data: organization } = await db.from<{ id: string; project_limit: number }>("organizations").select("id, project_limit").eq("id", organizationId ?? "").maybeSingle();
    if (!organization) return { error: await tr("You do not have access to this organization.") };
    const created = await insertProject(userId, organization, {
      name,
      description: values.description,
      project_type: values.project_type,
      methodology: null,
      ai_enabled: null,
      disabled_modules: payload.template ? [...PROJECT_TEMPLATES[payload.template].disabledModules] : null,
      template: payload.template ?? null,
      via: "agent",
    });
    return { organization_id: organization.id, ...(created.error !== null ? { error: created.error } : { project_id: created.id }) };
  }

  const isProject = action === "update_project";
  const id = (isProject ? project_id : organization_id) ?? "";
  const current = await (isProject ? currentProject : currentOrganization)(db, userId, id);
  if (!current) return { error: await tr("This project no longer exists, or you're not allowed to edit it.") };
  if (editedSince(before, current)) return { error: await tr("These settings changed after the agent asked. It can ask again.") };

  const { hidden_sections, ...columns } = values;
  const { data: updated, error } = await db
    .from<{ id: string }>(isProject ? "projects" : "organizations")
    .update({ ...columns, ...(hidden_sections && { disabled_modules: hidden_sections }) })
    .eq("id", id)
    .select("id");
  if (error) return { error: error.message };
  if (!updated.length) return { error: await tr("This project no longer exists, or you're not allowed to edit it.") };
  if (isProject) await logActivity({ userId, action: "project_updated", projectId: id, entityType: "project", entityId: id, details: { via: "agent" } });
  return isProject ? { project_id: id } : { organization_id: id };
}
