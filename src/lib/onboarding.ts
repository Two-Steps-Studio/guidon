import { isProjectTemplate, type ProjectTemplate } from "@/lib/work/project-modules";

/**
 * The /start onboarding: a name and what the project is for, given BEFORE
 * signing up, kept in this browser (localStorage) until the account exists,
 * then turned into an organization and a first project by completeOnboarding
 * (app/start/finish). Shared by the form (client) and the action (server),
 * so both validate the same way.
 */

const ONBOARDING_STORAGE_KEY = "guidon-onboarding";

export interface OnboardingAnswers {
  projectName: string;
  /** null = not picked: a plain software setup. */
  template: ProjectTemplate | null;
}

/** Answers as they came from storage or the client - null without a name. */
export function parseOnboardingAnswers(value: unknown): OnboardingAnswers | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  const projectName = typeof v.projectName === "string" ? v.projectName.trim().slice(0, 100) : "";
  if (!projectName) return null;
  return { projectName, template: typeof v.template === "string" && isProjectTemplate(v.template) ? v.template : null };
}

export function readStoredOnboarding(): OnboardingAnswers | null {
  try {
    return parseOnboardingAnswers(JSON.parse(localStorage.getItem(ONBOARDING_STORAGE_KEY) ?? "null"));
  } catch {
    return null;
  }
}

export function storeOnboarding(answers: OnboardingAnswers | null): void {
  try {
    if (answers) localStorage.setItem(ONBOARDING_STORAGE_KEY, JSON.stringify(answers));
    else localStorage.removeItem(ONBOARDING_STORAGE_KEY);
  } catch {
    // Storage blocked: the form still works within the page.
  }
}
