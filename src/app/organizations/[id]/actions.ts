"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { canManageOrg, getOrgAccess } from "@/lib/data/org-access";
import { insertProject } from "@/lib/data/create-workspace";
import { dataClient } from "@/lib/data-client";
import { ensureBucketExists, uploadFile } from "@/lib/storage/storage";
import { assertSafeStoragePath } from "@/lib/storage/provider";
import { AVATAR_EXTENSION_BY_MIME, SAFE_INLINE_IMAGE_TYPES } from "@/lib/storage/storage-constants";
import type { ProjectMethodology, ProjectType } from "@/types/project";
import { PROJECT_MODULES, PROJECT_TEMPLATES, isProjectTemplate, type ProjectTemplate } from "@/lib/work/project-modules";
import { tr } from "@/lib/i18n/server-errors";

export type CreateProjectState = {
  error: string | null;
};

const VALID_PROJECT_TYPES: ProjectType[] = ["game", "website", "mobile_app", "api", "tool", "other"];
const VALID_METHODOLOGIES: ProjectMethodology[] = ["standard", "scrum"];

export async function createProject(
  orgId: string,
  _prevState: CreateProjectState,
  formData: FormData
): Promise<CreateProjectState> {
  const access = await getOrgAccess(orgId);

  if (!access) {
    return { error: await tr("You do not have access to this organization.") };
  }

  const name = formData.get("name");
  const description = formData.get("description");
  const projectTypeRaw = formData.get("projectType");

  if (typeof name !== "string" || name.trim().length === 0) {
    return { error: await tr("Project name is required.") };
  }

  let projectType: ProjectType | null = null;
  if (typeof projectTypeRaw === "string" && projectTypeRaw.trim()) {
    if (!VALID_PROJECT_TYPES.includes(projectTypeRaw as ProjectType)) {
      return { error: await tr("Invalid project type.") };
    }
    projectType = projectTypeRaw as ProjectType;
  }

  const methodologyRaw = formData.get("methodology");
  let methodology: ProjectMethodology = "standard";
  if (typeof methodologyRaw === "string" && methodologyRaw.trim()) {
    if (!VALID_METHODOLOGIES.includes(methodologyRaw as ProjectMethodology)) {
      return { error: await tr("Invalid workflow.") };
    }
    methodology = methodologyRaw as ProjectMethodology;
  }

  const trimmedDescription =
    typeof description === "string" && description.trim() ? description.trim() : null;

  // A plain checkbox: present ("on") when ticked, absent from FormData
  // entirely when not - so anything but "on" means AI was switched off.
  const aiEnabled = formData.get("aiEnabled") === "on";

  // Optional template (src/lib/work/project-modules.ts): hidden modules +
  // the matching label set. Empty = everything visible, no labels, as before.
  const templateRaw = formData.get("template");
  let template: ProjectTemplate | null = null;
  if (typeof templateRaw === "string" && templateRaw) {
    if (!isProjectTemplate(templateRaw)) return { error: await tr("Invalid template.") };
    template = templateRaw;
  }

  // The form's module switches (sent only while on) win over the template's
  // preset; without them (an older form, a direct call) the template decides.
  const disabledModules = formData.get("modulesChosen")
    ? PROJECT_MODULES.filter((module) => !formData.getAll("module").includes(module))
    : template ? [...PROJECT_TEMPLATES[template].disabledModules] : null;

  const created = await insertProject(access.userId, access.organization, {
    name: name.trim(),
    description: trimmedDescription,
    project_type: projectType,
    methodology,
    ai_enabled: aiEnabled,
    disabled_modules: disabledModules,
    template,
  });
  if (created.error !== null) return { error: created.error };

  revalidatePath(`/organizations/${orgId}`);
  redirect(`/projects/${created.id}`);
}

export type OrgAvatarState = {
  error: string | null;
};

export async function updateOrganizationAvatar(
  orgId: string,
  _prevState: OrgAvatarState,
  formData: FormData
): Promise<OrgAvatarState> {
  const access = await getOrgAccess(orgId);

  if (!access || !canManageOrg(access.role)) {
    return { error: await tr("You do not have permission to edit this organization.") };
  }

  const avatarFile = formData.get("avatar") as File | null;
  if (!avatarFile || avatarFile.size === 0) {
    return { error: await tr("No image selected.") };
  }
  // Real allowlist, not "starts with image/" (would admit image/svg+xml) -
  // this upload is always public and served inline, never a forced
  // download, so an SVG's embedded <script> would execute on open. See
  // SAFE_INLINE_IMAGE_TYPES's own comment.
  if (!(SAFE_INLINE_IMAGE_TYPES as readonly string[]).includes(avatarFile.type)) {
    return { error: await tr("Organization image must be a JPEG, PNG, GIF, or WebP image.") };
  }
  if (avatarFile.size > 2 * 1024 * 1024) {
    return { error: await tr("Organization image is too large. Maximum size: 2MB") };
  }

  const bucketResult = await ensureBucketExists("avatars", { public: true });
  if (bucketResult.error) {
    return { error: `Storage bucket could not be created: ${bucketResult.error}` };
  }

  const timestamp = Date.now();
  const extension = AVATAR_EXTENSION_BY_MIME[avatarFile.type];
  const filePath = assertSafeStoragePath(`organizations/${orgId}/${timestamp}.${extension}`);

  let avatarUrl: string;
  try {
    const uploadResult = await uploadFile("avatars", filePath, avatarFile, {
      upsert: true,
      public: true,
    });
    avatarUrl = uploadResult.publicUrl;
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Failed to upload organization image." };
  }

  // Row check: an RLS-blocked update (organizations_update needs owner/admin,
  // same as canManageOrg above) shouldn't report success.
  const { data: updated, error } = await dataClient(access.userId)
    .from("organizations")
    .update({ avatar_url: avatarUrl })
    .eq("id", orgId)
    .select("id");
  if (error) return { error: error.message };
  if (updated.length === 0) return { error: await tr("You do not have permission to edit this organization.") };

  revalidatePath(`/organizations/${orgId}`);
  revalidatePath("/organizations");
  revalidatePath("/projects");
  revalidatePath("/dashboard");
  return { error: null };
}
