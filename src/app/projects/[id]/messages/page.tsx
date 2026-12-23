import Link from "next/link";
import { getFormatter, getNow, getTranslations } from "next-intl/server";
import { Bot, MessagesSquare, User } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { canManageProject, requireProjectAccess } from "@/lib/data/project-access";
import { listMessages, listReads, listTeam } from "@/lib/data/agent-messages";
import { dataClient } from "@/lib/data-client";
import { agentColor } from "@/lib/work/agent-presence-core";
import { isUnread } from "@/lib/work/agent-messages-core";
import { DeleteMessage, MessageComposer } from "./message-forms";

const PAGE_MESSAGES = 100;

/** What the team's agents (and people) wrote to each other, oldest first like a chat. Reloads itself while an agent is writing (agent-presence.tsx). */
export default async function ProjectMessagesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = await params;
  const [access, t, format, now] = await Promise.all([requireProjectAccess(projectId), getTranslations("agentMessages"), getFormatter(), getNow()]);
  const db = dataClient(access.userId);
  const [messages, reads, team] = await Promise.all([listMessages(db, projectId, PAGE_MESSAGES), listReads(db, projectId), listTeam(db, projectId)]);

  const names = new Map(team.map((member) => [member.id, member.name]));
  const taskIds = [...new Set(messages.flatMap((message) => (message.task_id ? [message.task_id] : [])))];
  const { data: tasks } = taskIds.length ? await db.from<{ id: string; title: string }>("tasks").select("id, title").in("id", taskIds) : { data: [] };
  const titles = new Map(tasks.map((task) => [task.id, task.title]));
  const canWrite = access.role !== null && access.role !== "viewer";

  return (
    <div className="container mx-auto max-w-3xl px-4 py-8 sm:px-6">
      <div className="mb-6">
        <h1 className="text-3xl font-bold">{t("title")}</h1>
        <p className="text-muted-foreground">{t("subtitle")}</p>
      </div>

      {messages.length === 0 ? (
        <EmptyState icon={MessagesSquare} title={t("emptyTitle")} description={`${t("emptyDescription")} ${t("tryIt", { prompt: t("prompt") })}`} />
      ) : (
        <ol className="space-y-3">
          {messages.toReversed().map((message) => {
            const person = names.get(message.sender_id) ?? t("someone");
            const readers = reads
              .filter((read) => {
                const reader = { userId: read.user_id, label: read.reader_label };
                return isUnread(message, reader, null) && !isUnread(message, reader, read.read_at);
              })
              .map((read) => `${read.reader_label} (${names.get(read.user_id) ?? t("someone")})`);
            const Icon = message.sender_label ? Bot : User;
            return (
              <li key={message.id} className="group rounded-xl border border-border bg-card p-4">
                <div className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
                  <Icon className="size-4 shrink-0" style={message.sender_label ? { color: agentColor(message.sender_id + message.sender_label) } : undefined} aria-hidden />
                  <span className="font-medium text-foreground">{message.sender_label ?? person}</span>
                  {message.sender_label && <span>· {person}</span>}
                  {message.recipient_id && <span>· {t("toPerson", { name: names.get(message.recipient_id) ?? t("someone") })}</span>}
                  <span>· {format.relativeTime(new Date(message.created_at), now)}</span>
                  {(message.sender_id === access.userId || canManageProject(access.role)) && <DeleteMessage projectId={projectId} messageId={message.id} />}
                </div>
                <p className="mt-2 text-sm break-words whitespace-pre-wrap">{message.body}</p>
                {message.task_id && titles.has(message.task_id) && (
                  <Link href={`/projects/${projectId}/work?openTask=${message.task_id}`} className="mt-2 block truncate text-xs text-primary underline-offset-2 hover:underline">
                    {titles.get(message.task_id)}
                  </Link>
                )}
                {readers.length > 0 && <p className="mt-2 text-xs text-muted-foreground">{t("readBy", { names: readers.join(", ") })}</p>}
              </li>
            );
          })}
        </ol>
      )}

      {canWrite && <MessageComposer projectId={projectId} members={team.map(({ id, name }) => ({ id, name }))} />}
    </div>
  );
}
