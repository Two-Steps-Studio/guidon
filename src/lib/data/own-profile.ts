import "server-only";

import { cache } from "react";
import { dataClient } from "@/lib/data-client";

export interface OwnProfile {
  email: string | null;
  full_name: string | null;
  avatar_url: string | null;
  locale: string | null;
  hide_ai: boolean;
  pinned_task_ids: string[] | null;
  pinned_project_ids: string[] | null;
}

/**
 * The signed-in person's own profile row, read once per request: the
 * language, name, pins and AI preference each used to ask for it separately.
 * `*`, not a column list: a column whose migration isn't applied yet is then
 * just missing instead of failing the read for everything else.
 */
export const getOwnProfile = cache(async (userId: string) =>
  dataClient(userId).from<Partial<OwnProfile>>("profiles").select("*").eq("id", userId).maybeSingle()
);
