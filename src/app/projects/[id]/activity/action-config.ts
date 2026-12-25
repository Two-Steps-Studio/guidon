import {
  Activity,
  Bot,
  Download,
  FileText,
  FolderKanban,
  GitBranch,
  Layers,
  Link2,
  Scale,
  Trash2,
  Upload,
  UserCog,
  UserMinus,
  UserPlus,
  Unlink,
  type LucideIcon,
} from "lucide-react";
import { Github } from "@/components/ui/github-icon";
import type { ActivityAction } from "@/types/api";

interface ActionConfig {
  label: string;
  icon: LucideIcon;
  color: string;
}

/**
 * Icon + label per action type, keyed by the ActivityAction vocabulary
 * already defined in src/types/api.ts (written for the dead /api/v1 routes -
 * see docs/self-hosting-audit.md §1 - but not enforced by any CHECK
 * constraint on activity_logs.action, which is plain text). Nothing in this
 * codebase writes activity_logs rows today, so this map has never been
 * exercised against real data; ACTION_FALLBACK below covers any value that
 * doesn't match, so a future producer using a different vocabulary still
 * renders instead of crashing.
 */
export const ACTION_CONFIG: Record<ActivityAction, ActionConfig> = {
  module_builder_attempt: { label: "Module AI builder attempt", icon: Bot, color: "text-info" },
  module_code_saved: { label: "Module code saved", icon: Bot, color: "text-info" },
  project_created: { label: "Project created", icon: FolderKanban, color: "text-success" },
  project_updated: { label: "Project updated", icon: FolderKanban, color: "text-primary" },
  project_archived: { label: "Project archived", icon: FolderKanban, color: "text-muted-foreground" },
  project_deleted: { label: "Project deleted", icon: Trash2, color: "text-destructive" },
  project_exported: { label: "Project exported", icon: Download, color: "text-primary" },
  project_imported: { label: "Project imported", icon: Upload, color: "text-success" },
  task_created: { label: "Task created", icon: Layers, color: "text-success" },
  task_updated: { label: "Task updated", icon: Layers, color: "text-primary" },
  task_deleted: { label: "Task deleted", icon: Trash2, color: "text-destructive" },
  task_status_changed: { label: "Task status changed", icon: Layers, color: "text-primary" },
  tasks_bulk_updated: { label: "Tasks changed in bulk", icon: Layers, color: "text-primary" },
  tasks_imported: { label: "Tasks imported", icon: Upload, color: "text-success" },
  tasks_import_undone: { label: "Import undone", icon: Trash2, color: "text-destructive" },
  task_ai_started: { label: "AI started task", icon: Bot, color: "text-info" },
  task_ai_commented: { label: "AI added comment", icon: Bot, color: "text-info" },
  task_ai_status_changed: { label: "AI changed status", icon: Bot, color: "text-info" },
  task_ai_completed: { label: "AI completed task", icon: Bot, color: "text-success" },
  phase_created: { label: "Phase created", icon: GitBranch, color: "text-success" },
  phase_updated: { label: "Phase updated", icon: GitBranch, color: "text-primary" },
  phase_deleted: { label: "Phase deleted", icon: Trash2, color: "text-destructive" },
  decision_created: { label: "Decision created", icon: Scale, color: "text-success" },
  decision_updated: { label: "Decision updated", icon: Scale, color: "text-primary" },
  decision_approved: { label: "Decision approved", icon: Scale, color: "text-success" },
  decision_rejected: { label: "Decision rejected", icon: Scale, color: "text-destructive" },
  relation_created: { label: "Relation created", icon: Link2, color: "text-success" },
  relation_deleted: { label: "Relation deleted", icon: Link2, color: "text-destructive" },
  source_created: { label: "Source added", icon: FileText, color: "text-success" },
  source_updated: { label: "Source updated", icon: FileText, color: "text-primary" },
  memory_created: { label: "Memory created", icon: FileText, color: "text-success" },
  memory_updated: { label: "Memory updated", icon: FileText, color: "text-primary" },
  memory_verified: { label: "Memory verified", icon: FileText, color: "text-success" },
  file_uploaded: { label: "File uploaded", icon: FileText, color: "text-success" },
  file_deleted: { label: "File deleted", icon: Trash2, color: "text-destructive" },
  task_attachment_uploaded: { label: "Attachment uploaded", icon: FileText, color: "text-success" },
  task_attachment_deleted: { label: "Attachment deleted", icon: Trash2, color: "text-destructive" },
  reference_added: { label: "Moodboard image added", icon: FileText, color: "text-success" },
  reference_deleted: { label: "Moodboard image deleted", icon: Trash2, color: "text-destructive" },
  github_repo_connected: { label: "GitHub repository connected", icon: Github, color: "text-success" },
  github_repo_disconnected: { label: "GitHub repository disconnected", icon: Unlink, color: "text-destructive" },
  github_file_committed: { label: "File committed to GitHub", icon: Github, color: "text-primary" },
  member_added: { label: "Member added", icon: UserPlus, color: "text-success" },
  ai_account_created: { label: "AI account created", icon: Bot, color: "text-success" },
  ai_account_disabled: { label: "AI account disabled", icon: Bot, color: "text-destructive" },
  member_removed: { label: "Member removed", icon: UserMinus, color: "text-destructive" },
  member_role_changed: { label: "Member role changed", icon: UserCog, color: "text-primary" },
  invite_sent: { label: "Invite sent", icon: UserPlus, color: "text-primary" },
  invite_accepted: { label: "Invite accepted", icon: UserPlus, color: "text-success" },
  invite_rejected: { label: "Invite rejected", icon: UserMinus, color: "text-destructive" },
};

const ACTION_FALLBACK: ActionConfig = {
  label: "Activity",
  icon: Activity,
  color: "text-muted-foreground",
};

/** Formats an unrecognised action string ("foo_bar" -> "Foo bar") rather than showing the raw code. */
function humanize(action: string): string {
  const spaced = action.replace(/_/g, " ").trim();
  if (!spaced) return ACTION_FALLBACK.label;
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export function configFor(action: string): ActionConfig {
  const known = ACTION_CONFIG[action as ActivityAction];
  if (known) return known;
  return { ...ACTION_FALLBACK, label: humanize(action) };
}
