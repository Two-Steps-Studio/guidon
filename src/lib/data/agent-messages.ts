import "server-only";

import type { DataClient } from "@/lib/data-client";
import type { StoredMessage, TeamMember } from "@/lib/work/agent-messages-core";

export const MESSAGE_COLUMNS = "id, task_id, sender_id, sender_label, recipient_id, body, created_at";

/** The project's latest messages, newest first. */
export async function listMessages(db: DataClient, projectId: string, limit: number): Promise<StoredMessage[]> {
  const { data, error } = await db
    .from<StoredMessage>("agent_messages")
    .select(MESSAGE_COLUMNS)
    .eq("project_id", projectId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(`Failed to load messages: ${error.message}`);
  return data;
}

export type MessageRead = { user_id: string; reader_label: string; read_at: string | Date };

export async function listReads(db: DataClient, projectId: string): Promise<MessageRead[]> {
  const { data } = await db.from<MessageRead>("agent_message_reads").select("user_id, reader_label, read_at").eq("project_id", projectId).limit(200);
  return data;
}

/** Everyone who can be written to: the project's members. */
export async function listTeam(db: DataClient, projectId: string): Promise<TeamMember[]> {
  const { data: members, error } = await db.from<{ user_id: string; role: string }>("project_members").select("user_id, role").eq("project_id", projectId).limit(200);
  if (error) throw new Error(`Failed to load members: ${error.message}`);
  if (members.length === 0) return [];
  const { data: profiles } = await db.from<{ id: string; full_name: string | null; email: string | null }>("profiles").select("id, full_name, email").in("id", members.map((member) => member.user_id));
  const byId = new Map(profiles.map((profile) => [profile.id, profile]));
  return members.map(({ user_id, role }) => {
    const profile = byId.get(user_id);
    return { id: user_id, role, email: profile?.email ?? "", name: profile?.full_name || profile?.email || "" };
  });
}

/** More than one member, or a conversation already started (one person's two agents can talk too). */
export async function hasSomeoneToWriteTo(db: DataClient, projectId: string): Promise<boolean> {
  const [members, messages] = await Promise.all([
    db.from<{ user_id: string }>("project_members").select("user_id").eq("project_id", projectId).limit(2),
    db.from<{ id: string }>("agent_messages").select("id").eq("project_id", projectId).limit(1),
  ]);
  return members.data.length > 1 || messages.data.length > 0;
}
