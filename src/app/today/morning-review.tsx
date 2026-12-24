"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import Link from "next/link";
import { useFormatter, useLocale, useNow, useTranslations } from "next-intl";
import { Check, CheckCircle2, Loader2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { isTypingTarget } from "@/components/layout/keyboard-shortcuts";
import { usePinnedTasks } from "@/components/work/pinned-tasks-context";
import { decideApproval } from "@/app/projects/[id]/approvals/actions";
import { updateTask } from "@/app/projects/[id]/work/actions";
import { setTaskPinned } from "@/app/actions/pinned-tasks";
import type { MorningReview as Review, ReviewProject } from "@/lib/data/morning-review";
import { DAY_PLAN_SIZE, localDate, type ReviewTask } from "@/lib/work/morning-review-core";
import { formatDueDate } from "@/lib/work/task-board";
import { cn } from "@/lib/utils";
import { decideSetupRequest } from "./actions";
import { PlanList } from "./plan-card";
import { SetupCardBody } from "./setup-card";
import { rememberReview } from "./review-cookie";

type Card = Review["cards"][number];
type Patch = Parameters<typeof updateTask>[2];
type Choice = { label: string; danger?: boolean; patch?: Patch; approve?: boolean; plan?: boolean };

/** What the person can answer on a card, in key order (1, 2, 3). */
function choicesFor(card: Card, project: ReviewProject | undefined, userId: string, leftOut: readonly string[], t: ReturnType<typeof useTranslations<"today">>): Choice[] {
  if (card.kind === "setup") {
    // A plan that deletes something is never one keystroke away.
    const deletes = card.setup.payload.changes?.some((change) => change.op === "delete" && !leftOut.includes(change.id));
    return [{ label: t("approve"), danger: deletes, approve: true }, { label: t("reject"), approve: false }];
  }
  if (card.kind === "approval") {
    const deletes = card.approval.action === "delete_task";
    return [{ label: t(deletes ? "approveDelete" : "approve"), danger: deletes, approve: true }, { label: t("reject"), approve: false }];
  }
  if (!project) return [];
  if (card.kind === "review") {
    return [{ label: t("accept"), patch: { status: project.done } }, ...(project.doing ? [{ label: t("sendBack"), patch: { status: project.doing } }] : [])];
  }
  if (card.kind === "overdue") {
    return [
      { label: t("doToday"), patch: { due_date: localDate() }, plan: true },
      { label: t("nextWeek"), patch: { due_date: localDate(7) } },
      { label: t("alreadyDone"), patch: { status: project.done } },
    ];
  }
  if (!project.todo) return [];
  return [
    { label: t("take"), patch: { status: project.todo, assignee_id: userId }, plan: true },
    { label: t("toTodo"), patch: { status: project.todo } },
  ];
}

export function MorningReview(props: Review & { userId: string; since: string }) {
  // The deck as it was on opening: every answer re-renders the page with that card gone, which would shift the ones left.
  const [{ userId, since, cards, left, projects, candidates, pinned, doneCount, done, newCount }] = useState(props);
  const t = useTranslations("today");
  const pins = usePinnedTasks();
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** Ids unticked in the plans on these cards. */
  const [leftOut, setLeftOut] = useState<string[]>([]);
  const [undo, setUndo] = useState<{ index: number; projectId: string; taskId: string; patch: Patch; planned: boolean } | null>(null);
  const [plan, setPlan] = useState<string[]>(() => pinned.slice(0, DAY_PLAN_SIZE));
  /** Tasks answered here that change what is offered for today. */
  const [taken, setTaken] = useState<ReviewTask[]>([]);
  const [closed, setClosed] = useState<string[]>([]);
  const [finished, setFinished] = useState<string | null>(null);
  const startedAt = useRef(0);
  useEffect(() => { startedAt.current = Date.now(); }, []);

  const card = cards[index];
  const project = card && projects[card.kind === "setup" ? card.setup.project_id ?? "" : card.kind === "approval" ? card.approval.project_id : card.task.project_id];
  const choices = card ? choicesFor(card, project, userId, leftOut, t) : [];

  /** A plan with everything unticked has nothing to approve. */
  const planned = card?.kind === "setup" ? card.setup.payload.changes : undefined;
  const emptied = planned?.every((change) => leftOut.includes(change.id)) ?? false;

  const answer = async (choice: Choice) => {
    if (busy || !card || (emptied && choice.approve)) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (card.kind === "setup") {
        const result = await decideSetupRequest(card.setup.id, choice.approve === true, leftOut);
        if (result.error) return setError(result.error);
        if (result.skipped) setNotice(t("plan.skipped", { count: result.skipped }));
        setUndo(null);
      } else if (!project) {
        return;
      } else if (card.kind === "approval") {
        const result = await decideApproval(project.id, card.approval.id, choice.approve === true, "");
        if (result.error) return setError(result.error);
        setUndo(null);
      } else {
        const { task } = card;
        const patch = choice.patch ?? {};
        const result = await updateTask(project.id, task.id, patch);
        if (result.error) return setError(result.error);
        const finishes = patch.status === project.done;
        // Finishing a repeating task already created the next one, so there is nothing simple to go back to.
        const before: Patch = { ...("status" in patch && { status: task.status }), ...("due_date" in patch && { due_date: task.due_date }), ...("assignee_id" in patch && { assignee_id: task.assignee_id }) };
        setUndo(finishes && task.recurrence_rule ? null : { index, projectId: project.id, taskId: task.id, patch: before, planned: choice.plan === true });
        if (finishes) setClosed((ids) => [...ids, task.id]);
        if (choice.plan) {
          setTaken((tasks) => [...tasks, { ...task, ...("due_date" in patch && { due_date: patch.due_date ?? null }) }]);
          setPlan((ids) => (ids.includes(task.id) || ids.length >= DAY_PLAN_SIZE ? ids : [...ids, task.id]));
        }
      }
      setIndex(index + 1);
    } catch {
      setError(t("failed"));
    } finally {
      setBusy(false);
    }
  };

  const skip = () => {
    if (busy || !card) return;
    setError(null);
    setNotice(null);
    setUndo(null);
    setIndex(index + 1);
  };

  const revert = async () => {
    if (!undo || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await updateTask(undo.projectId, undo.taskId, undo.patch);
      if (result.error) return setError(result.error);
      setClosed((ids) => ids.filter((id) => id !== undo.taskId));
      setTaken((tasks) => tasks.filter((task) => task.id !== undo.taskId));
      if (undo.planned) setPlan((ids) => ids.filter((id) => id !== undo.taskId));
      setIndex(undo.index);
      setUndo(null);
    } catch {
      setError(t("failed"));
    } finally {
      setBusy(false);
    }
  };

  const offered = [...taken, ...candidates.filter((task) => !taken.some((other) => other.id === task.id))].filter((task) => !closed.includes(task.id));
  const shown = [...offered.filter((task) => plan.includes(task.id) || taken.includes(task)), ...offered.filter((task) => !plan.includes(task.id) && !taken.includes(task))].slice(0, 8);
  const toggle = (id: string) => setPlan((ids) => (ids.includes(id) ? ids.filter((other) => other !== id) : ids.length < DAY_PLAN_SIZE ? [...ids, id] : ids));

  const finish = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      // The plan is the person's pinned tasks (dashboard and boards show them first); ones dropped from it are unpinned.
      const chosen = plan.filter((id) => offered.some((task) => task.id === id));
      const changes = [...pinned.filter((id) => !chosen.includes(id)), ...chosen.filter((id) => !pinned.includes(id))];
      // One after another: each call rewrites the person's whole list.
      for (const id of changes) {
        const result = await setTaskPinned(id, chosen.includes(id));
        pins?.adopt(result.pinned);
        if (result.error) return setError(t("failed"));
      }
      setPlan(chosen);
      rememberReview();
      const seconds = Math.max(1, Math.round((Date.now() - startedAt.current) / 1000));
      setFinished(`${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`);
    } catch {
      setError(t("failed"));
    } finally {
      setBusy(false);
    }
  };

  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.repeat || finished || isTypingTarget(event.target) || document.querySelector('[role="dialog"]')) return;
    const number = Number(event.key);
    if (card) {
      // Deleting a task is never one keystroke away.
      if (choices[number - 1] && !choices[number - 1].danger) void answer(choices[number - 1]);
      else if (event.key === "s" || event.key === "ArrowRight") skip();
      else if (event.key === "z") void revert();
      else return;
    } else if (shown[number - 1]) toggle(shown[number - 1].id);
    else if (event.key === "z") void revert();
    else return;
    event.preventDefault();
  });
  useEffect(() => {
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (finished) {
    const chosen = plan.flatMap((id) => offered.filter((task) => task.id === id));
    return (
      <section className="py-10 text-center">
        <CheckCircle2 className="mx-auto size-12 text-success" aria-hidden />
        <h1 className="mt-4 text-3xl font-bold">{t("ready", { time: finished })}</h1>
        <p className="mt-1 text-muted-foreground">{chosen.length ? t("readyPlan") : t("readyNoPlan")}</p>
        <ul className="mx-auto mt-6 max-w-md space-y-2 text-left">
          {chosen.map((task) => (
            <li key={task.id}>
              <Link href={`/projects/${task.project_id}/work?openTask=${task.id}`} className="block rounded-xl border border-border bg-card p-4 hover:border-primary/50">
                <span className="block font-medium">{task.title}</span>
                <span className="text-xs text-muted-foreground">{projects[task.project_id]?.name}</span>
              </Link>
            </li>
          ))}
        </ul>
        <Button className="mt-6" asChild>
          <Link href={chosen[0] ? `/projects/${chosen[0].project_id}/work?openTask=${chosen[0].id}` : "/dashboard"}>{chosen[0] ? t("start") : t("toDashboard")}</Link>
        </Button>
      </section>
    );
  }

  return (
    <>
      <News since={since} doneCount={doneCount} done={done} newCount={newCount} projects={projects} open={index === 0} />

      <div className="mt-6 mb-3 flex h-8 items-center justify-between text-sm text-muted-foreground">
        <span aria-live="polite">{card ? t("position", { current: index + 1, total: cards.length }) : t("pickTitle")}</span>
        {undo && (
          <Button variant="ghost" size="sm" onClick={() => void revert()} disabled={busy}>
            <Undo2 className="size-4" />{t("undo")}<Key>Z</Key>
          </Button>
        )}
      </div>

      {card ? (
        <article key={card.id} className="rounded-xl border border-border bg-card p-5 shadow-sm motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-right-4 motion-safe:duration-200">
          {card.kind === "setup" ? <SetupCardBody request={card.setup}>{planned && <PlanList request={card.setup} leftOut={leftOut} onToggle={(ids, include) => setLeftOut((out) => [...out.filter((id) => !ids.includes(id)), ...(include ? [] : ids)])} />}</SetupCardBody> : <CardBody card={card} project={project} />}
          <div className="mt-5 flex flex-wrap items-center gap-2">
            {choices.map((choice, i) => (
              <Button key={choice.label} variant={choice.danger ? "destructive" : i === 0 ? "default" : "outline"} disabled={busy || (emptied && choice.approve)} onClick={() => void answer(choice)}>
                {choice.label}
                {!choice.danger && <Key>{i + 1}</Key>}
              </Button>
            ))}
            <Button variant="ghost" disabled={busy} onClick={skip} className="sm:ml-auto">
              {t("skip")}<Key>S</Key>
            </Button>
            {busy && <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden />}
          </div>
        </article>
      ) : (
        <section className="rounded-xl border border-border bg-card p-5 shadow-sm">
          <h2 className="text-lg font-semibold">{t("pickHeading", { count: DAY_PLAN_SIZE })}</h2>
          <p className="text-sm text-muted-foreground">{shown.length ? t("pickHint") : t("pickEmpty")}</p>
          <ul className="mt-4 space-y-1.5">
            {shown.map((task, i) => (
              <PlanItem key={task.id} task={task} number={i + 1} project={projects[task.project_id]} checked={plan.includes(task.id)} full={plan.length >= DAY_PLAN_SIZE} onToggle={() => toggle(task.id)} />
            ))}
          </ul>
          <Button className="mt-5" disabled={busy} onClick={() => void finish()}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
            {t("finish")}
          </Button>
          {left > 0 && <p className="mt-3 text-xs text-muted-foreground">{t("left", { count: left })}</p>}
        </section>
      )}
      {notice && <p role="status" className="mt-3 text-sm text-muted-foreground">{notice}</p>}
      {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
    </>
  );
}

function Key({ children }: { children: React.ReactNode }) {
  return <kbd aria-hidden className="ml-1 hidden rounded border border-current/25 px-1 font-mono text-[10px] leading-4 opacity-70 sm:inline-block">{children}</kbd>;
}

function News({ since, doneCount, done, newCount, projects, open }: Pick<Review, "doneCount" | "done" | "newCount" | "projects"> & { since: string; open: boolean }) {
  const t = useTranslations("today");
  const format = useFormatter();
  const now = useNow();
  return (
    <header>
      <h1 className="text-3xl font-bold">{t("title")}</h1>
      <p className="text-muted-foreground">{t("news", { since: format.relativeTime(new Date(since), now), done: doneCount, fresh: newCount })}</p>
      {open && done.length > 0 && (
        <ul className="mt-3 space-y-1 text-sm">
          {done.map((task) => (
            <li key={task.id} className="flex items-center gap-2">
              <Check className="size-4 shrink-0 text-success" aria-hidden />
              <Link href={`/projects/${task.projectId}/work?openTask=${task.id}`} className="truncate hover:underline">{task.title}</Link>
              <span className="shrink-0 text-xs text-muted-foreground">{task.by ?? projects[task.projectId]?.name}</span>
            </li>
          ))}
        </ul>
      )}
    </header>
  );
}

function CardBody({ card, project }: { card: Exclude<Card, { kind: "setup" }>; project: ReviewProject | undefined }) {
  const t = useTranslations("today");
  const locale = useLocale();
  const task = card.kind === "approval" ? null : card.task;
  const title = card.kind === "approval" ? card.approval.snapshot.title ?? "" : card.task.title;
  const taskId = card.kind === "approval" ? card.approval.task_id : card.task.id;
  const question = card.kind === "approval" ? t(card.approval.action === "delete_task" ? "askDelete" : "askComplete", { app: card.approval.app_name ?? "AI" }) : t(`question.${card.kind}`);
  return (
    <>
      <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
        <span className="size-2 rounded-full bg-muted-foreground" style={project?.color ? { backgroundColor: project.color } : undefined} aria-hidden />
        {project?.name}
        {task?.due_date && <span className={cn(card.kind === "overdue" && "text-danger")}>· {formatDueDate(task.due_date, locale)}</span>}
        {task?.tags?.slice(0, 3).map((tag) => <span key={tag}>· {tag}</span>)}
      </p>
      <h2 className="mt-2 text-xl font-semibold break-words">
        {taskId && project ? <Link href={`/projects/${project.id}/work?openTask=${taskId}`} target="_blank" className="hover:underline">{title}</Link> : title}
      </h2>
      <p className="mt-1 text-sm">{question}</p>
      {card.kind === "approval" && card.approval.reason && (
        <blockquote className="mt-3 max-h-40 overflow-y-auto border-l-2 border-border pl-3 text-sm break-words whitespace-pre-wrap text-muted-foreground">{card.approval.reason}</blockquote>
      )}
    </>
  );
}

function PlanItem({ task, number, project, checked, full, onToggle }: { task: ReviewTask; number: number; project: ReviewProject | undefined; checked: boolean; full: boolean; onToggle: () => void }) {
  const locale = useLocale();
  return (
    <li>
      <label className={cn("flex cursor-pointer items-center gap-3 rounded-lg border border-border px-3 py-2.5", checked && "border-primary bg-primary/5", full && !checked && "opacity-50")}>
        <input type="checkbox" className="size-4 accent-primary" checked={checked} disabled={full && !checked} onChange={onToggle} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{task.title}</span>
          <span className="text-xs text-muted-foreground">
            {project?.name}
            {task.due_date && ` · ${formatDueDate(task.due_date, locale)}`}
          </span>
        </span>
        <Key>{number}</Key>
      </label>
    </li>
  );
}
