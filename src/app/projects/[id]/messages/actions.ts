"use server";

import { revalidatePath } from "next/cache";
import { getProjectAccess } from "@/lib/data/project-access";
import { dataClient } from "@/lib/data-client";
import { isValidUuid } from "@/lib/api/validate-id";
import { MESSAGE_MAX } from "@/lib/work/agent-messages-core";

/** A person writes to the agents. RLS (agent_messages_insert, 128) decides who may and checks the recipient is a member. */
export async function sendMessageAction(projectId: string, body: string, recipientId: string | null): Promise<{ ok: boolean }> {
  const access = await getProjectAccess(projectId);
  const text = body.trim();
  if (!access || !text || text.length > MESSAGE_MAX || (recipientId !== null && !isValidUuid(recipientId))) return { ok: false };
  const { data, error } = await dataClient(access.userId)
    .from<{ id: string }>("agent_messages")
    .insert({ project_id: projectId, body: text, recipient_id: recipientId })
    .select("id")
    .maybeSingle();
  if (error || !data) return { ok: false };
  revalidatePath(`/projects/${projectId}/messages`);
  return { ok: true };
}

export async function deleteMessageAction(projectId: string, messageId: string): Promise<{ ok: boolean }> {
  const access = await getProjectAccess(projectId);
  if (!access || !isValidUuid(messageId)) return { ok: false };
  const { data, error } = await dataClient(access.userId).from("agent_messages").delete().eq("id", messageId).eq("project_id", projectId).select("id");
  if (error || data.length === 0) return { ok: false };
  revalidatePath(`/projects/${projectId}/messages`);
  return { ok: true };
}
