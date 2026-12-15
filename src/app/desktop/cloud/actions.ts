"use server";

import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/data/current-user";
import { dismissSyncIssues, getCloudAccount, isDesktopLocal, pullAll, setProjectSynced } from "@/lib/desktop-sync/desktop";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Only the person this computer is linked to, on Guidon Desktop's local server. */
async function assertLinkedUser(): Promise<void> {
  if (!isDesktopLocal()) throw new Error("Not available.");
  const [user, account] = await Promise.all([getCurrentUser(), getCloudAccount()]);
  if (!account || account.user_id !== user.id) throw new Error("Connect to Guidon Cloud first.");
}

export async function setCloudProjectKept(formData: FormData): Promise<void> {
  await assertLinkedUser();
  const projectId = String(formData.get("project_id") ?? "");
  if (!UUID.test(projectId)) throw new Error("Invalid project.");
  const keep = formData.get("keep") === "1";
  await setProjectSynced(projectId, keep);
  if (keep) await pullAll();
  revalidatePath("/", "layout");
}

export async function syncCloudNow(): Promise<void> {
  await assertLinkedUser();
  await pullAll();
  revalidatePath("/", "layout");
}

export async function clearSyncIssues(): Promise<void> {
  await assertLinkedUser();
  await dismissSyncIssues();
  revalidatePath("/desktop/cloud");
}
