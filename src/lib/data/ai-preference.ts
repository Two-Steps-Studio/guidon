import "server-only";

import { getOwnProfile } from "@/lib/data/own-profile";

/** Whether this person hid AI for themselves (profiles.hide_ai, migration 099). */
export async function getHideAi(userId: string): Promise<boolean> {
  try {
    return (await getOwnProfile(userId)).data?.hide_ai === true;
  } catch {
    return false;
  }
}

/** AI shows only when the project allows it (046) and the person hasn't hidden it (099). */
export async function showAi(userId: string, projectAiEnabled: boolean): Promise<boolean> {
  return projectAiEnabled && !(await getHideAi(userId));
}
