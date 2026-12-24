import type { PlannedChange } from "@/lib/work/organize-core";
import { PROJECT_MODULES, isProjectTemplate, normalizeDisabledModules, type ProjectModule, type ProjectTemplate } from "@/lib/work/project-modules";

/**
 * Agents asking their person to create or set up a project or organization
 * (agent_setup_requests, migration 129). Pure - tests/app-changes.test.mjs
 * runs it directly.
 */

export const SETUP_ACTIONS = ["create_organization", "create_project", "update_organization", "update_project"] as const;
export type SetupAction = (typeof SETUP_ACTIONS)[number];
export const SETUP_PROJECT_TYPES = ["game", "website", "mobile_app", "api", "tool", "other"] as const;
export const SETUP_NAME_MAX = 100;
export const SETUP_TEXT_MAX = 2000;
/** More than this waiting at once is an agent in a loop, not a plan. */
export const SETUP_PENDING_MAX = 10;

export type SetupValues = {
  name?: string;
  description?: string | null;
  project_type?: string | null;
  hidden_sections?: ProjectModule[];
};
/** What the person is shown and what then happens - nothing else is stored or run. */
export type SetupPayload = {
  values: SetupValues;
  template?: ProjectTemplate;
  /** update_*: the same fields as they were when the agent asked. */
  before?: SetupValues;
  /** The existing organization or project it is about. */
  target?: string;
  /** create_project: also create this organization for it. */
  new_organization?: string;
  /** organize_project: every change of the plan, and the names of the columns and priorities in it. */
  changes?: PlannedChange[];
  labels?: Record<string, string>;
};

export type SetupStatus = "pending" | "approved" | "rejected" | "failed" | "expired";
export type SetupRequest = {
  id: string;
  project_id: string | null;
  organization_id: string | null;
  /** organize_project comes from its own endpoint (POST /api/v1/projects/{id}/organize). */
  action: SetupAction | "organize_project";
  payload: SetupPayload;
  reason: string | null;
  app_name: string | null;
  status: SetupStatus;
  result: { project_id?: string; organization_id?: string; error?: string; done?: number; skipped?: { title: string; error: string }[] } | null;
  created_at: string | Date;
  expires_at: string | Date;
};
export const SETUP_COLUMNS = "id, project_id, organization_id, action, payload, reason, app_name, status, result, created_at, expires_at";

export function setupStatus(request: Pick<SetupRequest, "status" | "expires_at">, now = Date.now()): SetupStatus {
  return request.status === "pending" && new Date(request.expires_at).getTime() <= now ? "expired" : request.status;
}

export type ParsedSetup = {
  action: SetupAction;
  values: SetupValues;
  template?: ProjectTemplate;
  new_organization?: string;
  organization_id?: string;
  project_id?: string;
  reason: string | null;
};

const FIELDS: Record<SetupAction, readonly string[]> = {
  create_organization: ["name", "description"],
  create_project: ["name", "description", "project_type", "template", "organization_id", "new_organization"],
  update_organization: ["organization_id", "name", "description"],
  update_project: ["project_id", "name", "description", "project_type", "hidden_sections"],
};

/** The body of POST /api/v1/setup-requests. A field the action doesn't take is an error, so an agent never believes it was applied. */
export function parseSetupRequest(body: unknown): ParsedSetup | { error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "Request body must be a JSON object." };
  const input = Object.fromEntries(Object.entries(body).filter(([, value]) => value !== undefined && value !== null));
  const action = SETUP_ACTIONS.find((value) => value === input.action);
  if (!action) return { error: `action must be one of: ${SETUP_ACTIONS.join(", ")}.` };
  const extra = Object.keys(input).filter((key) => key !== "action" && key !== "reason" && !FIELDS[action].includes(key));
  if (extra.length) return { error: `${action} does not take ${extra.join(", ")}. It takes: ${FIELDS[action].join(", ")}, reason.` };

  for (const key of ["name", "description", "project_type", "template", "organization_id", "project_id", "new_organization", "reason"]) {
    if (key in input && typeof input[key] !== "string") return { error: `${key} must be a string.` };
  }
  const text = (key: string) => (key in input ? (input[key] as string).trim() : undefined);
  const name = text("name");
  const description = text("description");
  const newOrganization = text("new_organization");
  const type = text("project_type");
  const template = text("template");
  const creating = action === "create_project" || action === "create_organization";

  if (creating && !name) return { error: "name is required." };
  if (name === "") return { error: "name can't be empty." };
  if ([name, newOrganization].some((value) => value !== undefined && value.length > SETUP_NAME_MAX)) return { error: `Names can be at most ${SETUP_NAME_MAX} characters.` };
  if ([description, text("reason")].some((value) => value !== undefined && value.length > SETUP_TEXT_MAX)) return { error: `description and reason can be at most ${SETUP_TEXT_MAX} characters.` };
  if (type !== undefined && !(SETUP_PROJECT_TYPES as readonly string[]).includes(type)) return { error: `project_type must be one of: ${SETUP_PROJECT_TYPES.join(", ")}.` };
  if (template !== undefined && !isProjectTemplate(template)) return { error: "Unknown template." };
  if (newOrganization && input.organization_id) return { error: "Send organization_id or new_organization, not both." };
  if (action === "update_organization" && !input.organization_id) return { error: "organization_id is required." };
  if (action === "update_project" && !input.project_id) return { error: "project_id is required." };

  const values: SetupValues = {
    ...(name !== undefined && { name }),
    ...(description !== undefined && { description: description || null }),
    ...(type !== undefined && { project_type: type }),
  };
  if ("hidden_sections" in input) {
    const hidden = input.hidden_sections;
    if (!Array.isArray(hidden) || hidden.some((value) => !(PROJECT_MODULES as readonly unknown[]).includes(value))) {
      return { error: `hidden_sections must be a list of: ${PROJECT_MODULES.join(", ")}.` };
    }
    values.hidden_sections = normalizeDisabledModules(hidden);
  }
  if (!creating && Object.keys(values).length === 0) return { error: "Nothing to change. Send at least one field." };

  return {
    action,
    values,
    ...(template !== undefined && { template: template as ProjectTemplate }),
    ...(newOrganization && { new_organization: newOrganization }),
    ...(input.organization_id ? { organization_id: input.organization_id as string } : {}),
    ...(input.project_id ? { project_id: input.project_id as string } : {}),
    reason: text("reason") || null,
  };
}

/** Postgres jsonb keeps its own key order, so keys are sorted before comparing. */
const canonical = (value: unknown) =>
  JSON.stringify(value ?? null, (_, inner) =>
    inner && typeof inner === "object" && !Array.isArray(inner) ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : 1))) : inner
  );
export const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);

/** Only what would really change; null when it already is that way. */
export function changedValues(values: SetupValues, current: SetupValues): { values: SetupValues; before: SetupValues } | null {
  const keys = (Object.keys(values) as (keyof SetupValues)[]).filter((key) => !same(values[key], current[key]));
  if (keys.length === 0) return null;
  const pick = (from: SetupValues) => Object.fromEntries(keys.map((key) => [key, from[key] ?? null])) as SetupValues;
  return { values: pick(values), before: pick(current) };
}

/** Whether someone edited one of these fields after the agent asked - then the person approved something out of date. */
export function editedSince(before: SetupValues, current: SetupValues): boolean {
  return (Object.keys(before) as (keyof SetupValues)[]).some((key) => !same(before[key], current[key]));
}
