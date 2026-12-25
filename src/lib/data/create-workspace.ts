import "server-only";

import { dataClient } from "@/lib/data-client";
import { logActivity } from "@/lib/data/log-activity";
import { getUniqueProjectSlug } from "@/lib/data/project-slug";
import { effectiveOrgProjectLimit, hostedProjectLimitMessage, isHostedProjectLimitReached } from "@/lib/limits";
import { slugify } from "@/lib/slug";
import type { ProjectTemplate } from "@/lib/work/project-modules";
import { addTemplateLabels } from "@/lib/work/template-labels";
import { tr } from "@/lib/i18n/server-errors";

type Created = { id: string; error: null } | { id: null; error: string };

/**
 * A new organization owned by `userId`. private.handle_new_organization()
 * adds the owner membership - inserting it here again is a duplicate key
 * (migration 005). A taken slug gets a short random suffix.
 */
export async function insertOrganization(userId: string, name: string, description: string | null = null, slugSource = name): Promise<Created> {
  const base = slugify(slugSource, "studio");
  for (const slug of [base, `${base}-${Math.random().toString(36).slice(2, 6)}`]) {
    const { data, error } = await dataClient(userId)
      .from<{ id: string }>("organizations")
      .insert({ name, slug, description, created_by: userId })
      .select("id")
      .single();
    if (data) return { id: data.id, error: null };
    if (error && error.code !== "23505") return { id: null, error: error.message };
  }
  return { id: null, error: await tr("Could not create your workspace. Try again.") };
}

/**
 * A new project in the organization, with the plan's project cap checked
 * here and not only in the UI. The owner membership is created by
 * private.handle_new_project(); RLS lets any organization member create one.
 */
export async function insertProject(
  userId: string,
  organization: { id: string; project_limit: number },
  fields: { name: string; template: ProjectTemplate | null; via?: string } & Record<"description" | "project_type" | "methodology" | "ai_enabled" | "disabled_modules", unknown>
): Promise<Created> {
  const { name, template, via, ...columns } = fields;
  const { slug, siblingCount } = await getUniqueProjectSlug(organization.id, userId, name);
  const limit = await effectiveOrgProjectLimit(organization.id, organization.project_limit);
  if (isHostedProjectLimitReached(siblingCount, limit)) return { id: null, error: hostedProjectLimitMessage(limit) };

  const { data: project, error } = await dataClient(userId)
    .from<{ id: string }>("projects")
    .insert({
      organization_id: organization.id,
      name,
      slug,
      created_by: userId,
      // Left out rather than null, so the column defaults apply.
      ...Object.fromEntries(Object.entries(columns).filter(([, value]) => value !== null && value !== undefined)),
    })
    .select("id")
    .single();
  if (error || !project) return { id: null, error: error?.message ?? "Failed to create project." };

  if (template) await addTemplateLabels(userId, project.id, template);
  await logActivity({ userId, action: "project_created", projectId: project.id, entityType: "project", entityId: project.id, details: { name, ...(via && { via }) } });
  return { id: project.id, error: null };
}
