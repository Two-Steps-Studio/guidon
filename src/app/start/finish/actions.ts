"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { insertOrganization, insertProject } from "@/lib/data/create-workspace";
import { getCurrentUser } from "@/lib/data/current-user";
import { HOSTED_PROJECT_LIMIT_PER_ORG } from "@/lib/limits";
import { parseOnboardingAnswers } from "@/lib/onboarding";
import { PROJECT_TEMPLATES } from "@/lib/work/project-modules";
import { tr } from "@/lib/i18n/server-errors";

/**
 * The end of /start: the answers given before signing up become the new
 * account's organization and first project (with the chosen template's
 * modules and labels), as the now signed-in user - RLS and the usual
 * triggers (creator = owner) apply exactly as for the regular dialogs.
 */
export async function completeOnboarding(raw: unknown): Promise<{ projectId: string | null; error: string | null }> {
  const answers = parseOnboardingAnswers(raw);
  if (!answers) return { projectId: null, error: await tr("Something is missing - go back and fill in the steps.") };

  const template = answers.template ?? "software";
  const [user, t] = await Promise.all([getCurrentUser(), getTranslations("onboarding")]);
  const organization = await insertOrganization(user.id, t("studioDefault", { project: answers.projectName }).slice(0, 100));
  if (organization.error !== null) return { projectId: null, error: organization.error };

  const project = await insertProject(user.id, { id: organization.id, project_limit: HOSTED_PROJECT_LIMIT_PER_ORG }, {
    name: answers.projectName,
    description: null,
    project_type: template === "gamedev" ? "game" : null,
    methodology: "standard",
    ai_enabled: null,
    disabled_modules: [...PROJECT_TEMPLATES[template].disabledModules],
    template,
    via: "onboarding",
  });
  if (project.error !== null) return { projectId: null, error: project.error };

  revalidatePath("/dashboard");
  return { projectId: project.id, error: null };
}
