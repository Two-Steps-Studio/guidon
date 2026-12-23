import "server-only";

import { createClient } from "@/lib/supabase-server";
import { hasDirectDatabase } from "@/lib/db/pool";
import { withUser } from "@/lib/db/session";
import { getLocalSessionUserId } from "@/lib/auth/local-auth";
import { contextItemHref } from "@/lib/context/context-item-href";
import type { DataClient } from "@/lib/data-client";
import type { ActivityAction } from "@/types/api";

export interface ActivityLogRow {
  id: string;
  project_id: string | null;
  organization_id: string | null;
  user_id: string | null;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  details: Record<string, unknown> | null;
  created_at: string;
  actor_label: string | null;
}

/**
 * Recent activity for a project, most recent first.
 *
 * `activity_logs.action` is plain `text` (000_baseline_schema.sql) - there is
 * no CHECK constraint pinning it to `ActivityAction` (src/types/api.ts).
 * logActivity() (log-activity.ts, in this same directory) is the one writer,
 * called from 14+ Server Action files across the app - the query below reads
 * whatever exists without assuming that vocabulary is enforced at the DB
 * level, since only the TypeScript type (not a CHECK constraint) does.
 *
 * Capped at 50 with no pagination, matching this codebase's other list pages
 * (roadmap/memory order by created_at and render the full set; there is no
 * existing "load more" precedent to follow, and 50 is enough for a v1 log).
 */
export async function getRecentActivity(
  projectId: string,
  limit = 50
): Promise<ActivityLogRow[]> {
  if (hasDirectDatabase()) {
    const userId = await getLocalSessionUserId();
    if (!userId) return [];

    const result = await withUser(userId, ({ query }) =>
      query(
        `SELECT id, project_id, organization_id, user_id, action, entity_type, entity_id, details, created_at, actor_label
         FROM activity_logs
         WHERE project_id = $1
         ORDER BY created_at DESC
         LIMIT $2`,
        [projectId, limit]
      )
    );
    return result.rows;
  }

  const supabase = await createClient();

  const { data } = await supabase
    .from("activity_logs")
    .select("id, project_id, organization_id, user_id, action, entity_type, entity_id, details, created_at, actor_label")
    .eq("project_id", projectId)
    .order("created_at", { ascending: false })
    .limit(limit);

  return (data ?? []) as ActivityLogRow[];
}

/** Entity types whose current name can be read back, and that have a page to open. */
const SUBJECT_SOURCES = {
  task: { table: "tasks", column: "title" },
  phase: { table: "roadmap_phases", column: "name" },
  decision: { table: "context_decisions", column: "title" },
  source: { table: "context_sources", column: "title" },
  memory: { table: "project_memory", column: "content" },
} as const;
type SubjectType = keyof typeof SUBJECT_SOURCES;
const isSubjectType = (type: string | null): type is SubjectType => !!type && Object.hasOwn(SUBJECT_SOURCES, type);

export interface ActivitySubject {
  title: string;
  /** Null when the item is gone (or hidden from this person): there is nothing to open. */
  href: string | null;
}

/**
 * What each entry is about, by entry id: the item's current name with a link,
 * or the name saved in the entry when the item no longer exists. `db` is the
 * viewer's own client, so RLS decides which names they can read.
 */
export async function getActivitySubjects(
  db: DataClient,
  entries: Pick<ActivityLogRow, "id" | "project_id" | "entity_type" | "entity_id" | "details">[]
): Promise<Map<string, ActivitySubject>> {
  const idsByType = new Map<SubjectType, Set<string>>();
  for (const { entity_type: type, entity_id: id } of entries) {
    if (id && isSubjectType(type)) idsByType.set(type, (idsByType.get(type) ?? new Set()).add(id));
  }
  const names = new Map<string, string>();
  await Promise.all(
    [...idsByType].map(async ([type, ids]) => {
      const { table, column } = SUBJECT_SOURCES[type];
      const { data } = await db.from<Record<string, string | null>>(table).select(`id, ${column}`).in("id", [...ids]);
      for (const row of data ?? []) if (row.id && row[column]) names.set(`${type}:${row.id}`, row[column]);
    })
  );

  const subjects = new Map<string, ActivitySubject>();
  for (const entry of entries) {
    const { entity_type: type, entity_id: id, project_id: projectId } = entry;
    const current = names.get(`${type}:${id}`);
    const saved = entry.details?.title ?? entry.details?.name ?? entry.details?.path;
    if (current && id && projectId && isSubjectType(type)) {
      subjects.set(entry.id, { title: current, href: contextItemHref(projectId, type, id) });
    } else if (typeof saved === "string" && saved) {
      subjects.set(entry.id, { title: saved, href: null });
    }
  }
  return subjects;
}

export type { ActivityAction };
