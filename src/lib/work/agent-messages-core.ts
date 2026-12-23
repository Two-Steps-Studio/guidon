/**
 * Messages between people's agents (agent_messages, migration 128). Pure -
 * tests/app-changes.test.mjs runs it directly.
 */

export const MESSAGE_MAX = 4000;

export type TeamMember = { id: string; name: string; email: string; role: string };

/** The member an agent means by "Kuba", an email or an id; an error it can act on otherwise. */
export function findRecipient(to: string, members: readonly TeamMember[]): TeamMember | { error: string } {
  const wanted = to.trim().toLocaleLowerCase();
  const matches = (test: (member: TeamMember) => boolean) => members.filter(test);
  const found = [
    matches((member) => member.id === wanted || member.email.toLocaleLowerCase() === wanted),
    matches((member) => member.name.toLocaleLowerCase() === wanted),
    matches((member) => member.name.toLocaleLowerCase().split(/\s+/).includes(wanted)),
  ].find((list) => list.length > 0);
  if (found?.length === 1) return found[0];
  const names = (found ?? members).map((member) => `${member.name || "?"} (${member.id})`).join(", ");
  return { error: `${found ? `Several members match "${to}"` : `No member of this project matches "${to}"`}. Use one of: ${names}. Leave \`to\` out to write to everyone.` };
}

export type StoredMessage = {
  id: string;
  task_id: string | null;
  sender_id: string;
  sender_label: string | null;
  recipient_id: string | null;
  body: string;
  created_at: string | Date;
};

const time = (value: string | Date) => new Date(value).getTime();

/** Whether a message waits for this reader: meant for them, not their own, newer than what they read. */
export function isUnread(message: StoredMessage, reader: { userId: string; label: string }, readAt: string | Date | null): boolean {
  if (message.recipient_id !== null && message.recipient_id !== reader.userId) return false;
  if (message.sender_id === reader.userId && (message.sender_label ?? "") === reader.label) return false;
  return readAt === null || time(message.created_at) > time(readAt);
}
