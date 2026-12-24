"use client";

import { useState } from "react";
import { flushSync } from "react-dom";
import Link from "next/link";
import posthog from "posthog-js";
import { useTranslations } from "next-intl";
import { Bot, ListChecks, Loader2, Plus, Upload, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { projectColorFill } from "@/lib/brand-colors";
import type { OnboardingTeamSize } from "@/lib/onboarding";
import { newTaskId } from "@/lib/work/task-drafts";
import type { Task, TaskStatus } from "@/types/task";
import { createTask } from "./actions";
import { addAgentStarterTasks } from "./starter-actions";

/**
 * The one place an empty project starts from: type the first task and press
 * Enter, with the other ways in below it. `welcome` = just
 * created on /start, with the team size answered there.
 */
export function EmptyBoard({ projectId, userId, canEdit, aiEnabled, welcome, status, projectColor, onCreated, onImport, onConnectAgent }: {
  projectId: string;
  userId: string;
  canEdit: boolean;
  aiEnabled: boolean;
  welcome: OnboardingTeamSize | null;
  /** The column the first task goes to. */
  status: TaskStatus;
  projectColor?: string;
  onCreated: (task: Task) => void;
  onImport: () => void;
  onConnectAgent: () => void;
}) {
  const t = useTranslations("work");
  const tOnboarding = useTranslations("onboarding");
  const [title, setTitle] = useState("");
  const [clientId] = useState(newTaskId);
  const [pending, setPending] = useState<"task" | "starter" | null>(null);
  const track = (action: string) => { if (welcome) posthog.capture("onboarding_welcome_action", { action, team_size: welcome }); };

  const addFirstTask = async () => {
    track("first_task");
    setPending("task");
    // Assigned to the person who typed it, so it also shows up on their dashboard.
    const result = await createTask(projectId, {
      title, description: "", status, priority: "medium", assigneeId: userId, dueDate: "", sortOrder: 100, clientId,
    }).catch(() => ({ task: null, error: t("failedToCreateTask") }));
    const { task } = result;
    if (task) {
      flushSync(() => onCreated(task));
      // On a phone its column is off screen next to the backlog.
      document.querySelector(`[data-column-status="${task.status}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
      return;
    }
    toast.error(result.error ?? t("failedToCreateTask"));
    setPending(null);
  };

  const addStarterTasks = async () => {
    track("starter_tasks");
    setPending("starter");
    try {
      const result = await addAgentStarterTasks(projectId);
      if (result.error) toast.error(result.error);
      else toast.success(tOnboarding("starterAdded"), { action: { label: t("connectAgent"), onClick: onConnectAgent } });
      result.tasks.forEach(onCreated);
    } catch {
      toast.error(t("starterFailed"));
    } finally {
      setPending(null);
    }
  };

  return (
    <div data-first-steps className="rounded-xl border border-dashed border-border px-4 py-12 text-center sm:py-16">
      <h2 className="text-lg font-semibold text-foreground">{welcome ? tOnboarding("welcomeTitle") : t("noTasksTitle")}</h2>
      <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
        {canEdit ? tOnboarding("firstTaskHint") : t("noTasksDescReadOnly")}
      </p>
      {canEdit && (
        <>
          <form
            data-tour="new-task"
            className="mx-auto mt-5 flex max-w-md gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (title.trim() && !pending) void addFirstTask();
            }}
          >
            <Input
              id="first-task"
              autoFocus={welcome !== null}
              value={title}
              maxLength={500}
              readOnly={pending === "task"}
              aria-label={tOnboarding("welcomeFirstTask")}
              placeholder={tOnboarding("firstTaskPlaceholder")}
              onChange={(event) => setTitle(event.target.value)}
            />
            <Button type="submit" disabled={!title.trim() || pending !== null} style={projectColorFill(projectColor)}>
              {pending === "task" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Plus className="h-4 w-4" />}
              {tOnboarding("firstTaskAdd")}
            </Button>
          </form>
          <p className="mt-8 text-xs text-muted-foreground">{tOnboarding("otherWays")}</p>
          <div className="mt-2 flex flex-wrap justify-center gap-2">
            {welcome !== "solo" && (
              <Button size="sm" variant="ghost" asChild>
                <Link href={`/projects/${projectId}/members`} onClick={() => track("invite")}>
                  <UserPlus className="h-4 w-4" />
                  {tOnboarding("welcomeInvite")}
                </Link>
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => { track("import"); onImport(); }}>
              <Upload className="h-4 w-4" />
              {tOnboarding("welcomeImport")}
            </Button>
            {aiEnabled && (
              <>
                <Button size="sm" variant="ghost" data-tour="connect-agent" onClick={() => { track("connect_agent"); onConnectAgent(); }}>
                  <Bot className="h-4 w-4" />
                  {t("connectAgent")}
                </Button>
                <Button size="sm" variant="ghost" onClick={addStarterTasks} disabled={pending !== null}>
                  {pending === "starter" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <ListChecks className="h-4 w-4" />}
                  {tOnboarding("welcomeStarterTasks")}
                </Button>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
