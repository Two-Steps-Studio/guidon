"use client";

import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Bot } from "lucide-react";
import { agentColors, type LiveAgent } from "@/lib/work/agent-presence-core";
import { cn } from "@/lib/utils";

/**
 * Live agents, like teammates' cursors on a shared canvas: each AI agent's
 * cursor sits on the task its latest API/MCP call was about and flies to the
 * next one. One small request every few seconds while an agent is at work,
 * twice a minute otherwise, none in a hidden tab - no open connection.
 */
const BUSY_POLL_MS = 5_000;
const QUIET_POLL_MS = 30_000;
/** The board itself reloads at most this often while an agent is changing it. */
const REFRESH_MS = 10_000;
const FLIGHT_MS = 700;

const NONE: readonly LiveAgent[] = [];
let agents = NONE;
let colors = agentColors(NONE);
const listeners = new Set<() => void>();
/** Where each agent's cursor was last drawn, so the next one starts from there. */
const lastSpot = new Map<string, DOMRect>();

function setAgents(next: readonly LiveAgent[]) {
  if (JSON.stringify(next) === JSON.stringify(agents)) return;
  agents = next;
  colors = agentColors(next);
  listeners.forEach((listener) => listener());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Polls for the open project and shows who is at work in it. Mounted once, by the project layout. */
export function AgentPresence({ projectId }: { projectId: string }) {
  const t = useTranslations("liveAgents");
  const router = useRouter();
  const pathname = usePathname();
  const followsLive = useRef(false);
  const live = useSyncExternalStore(subscribe, () => agents, () => NONE);

  useEffect(() => {
    followsLive.current = pathname === `/projects/${projectId}/work` || pathname === `/projects/${projectId}/messages`;
  }, [pathname, projectId]);

  useEffect(() => {
    let timer: number | undefined;
    let stopped = false;
    let seenWrite: number | null = null;
    let refreshedAt = 0;

    const poll = async () => {
      window.clearTimeout(timer);
      if (document.hidden) return;
      let busy = false;
      try {
        const response = await fetch(`/api/projects/${projectId}/agents`);
        if (response.status === 401 || response.status === 404) return;
        if (response.ok) {
          const data: { agents: LiveAgent[]; wroteAt: number } = await response.json();
          if (stopped) return;
          setAgents(data.agents);
          busy = data.agents.some((agent) => agent.activity);
          seenWrite ??= data.wroteAt;
          // An agent changed something: show it, unless a dialog is open or it was just refreshed (then on a later poll).
          if (data.wroteAt > seenWrite && followsLive.current && Date.now() - refreshedAt >= REFRESH_MS && !document.querySelector('[role="dialog"]')) {
            seenWrite = data.wroteAt;
            refreshedAt = Date.now();
            router.refresh();
          }
        }
      } catch {
        // Offline or the server is restarting: the next poll tries again.
      }
      if (!stopped) timer = window.setTimeout(poll, busy ? BUSY_POLL_MS : QUIET_POLL_MS);
    };

    void poll();
    document.addEventListener("visibilitychange", poll);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", poll);
      setAgents(NONE);
      lastSpot.clear();
    };
  }, [projectId, router]);

  // Only the browser ever has agents, so the header is there by now.
  const slot = live.length > 0 ? document.getElementById("header-agents") : null;
  if (!slot) return null;
  return createPortal(
    <ul aria-label={t("title")} className="flex min-w-0 gap-1">
      {live.map((agent) => {
        const text = `${agent.label ?? t("agent")} · ${t(agent.activity ?? "resting")}`;
        const className = "flex max-w-full items-center gap-1.5 rounded-full border bg-background px-2.5 py-1 text-xs";
        const body = (
          <>
            <Bot className={cn("size-3.5 shrink-0", agent.activity && "agent-cursor-live")} style={{ color: colors.get(agent.id) }} aria-hidden />
            <span className="truncate max-md:sr-only">{text}</span>
          </>
        );
        return (
          <li key={agent.id} className="min-w-0">
            {agent.taskId ? (
              <Link href={`/projects/${projectId}/work?openTask=${agent.taskId}`} className={cn(className, "hover:border-foreground/40")}>{body}</Link>
            ) : (
              <span className={className}>{body}</span>
            )}
          </li>
        );
      })}
    </ul>,
    slot
  );
}

/** The cursors of the agents on this task; its parent must be positioned. `large`: for the whiteboard, usually read zoomed out. */
export function TaskAgents({ taskId, large }: { taskId: string; large?: boolean }) {
  const live = useSyncExternalStore(subscribe, () => agents, () => NONE);
  const here = live.filter((agent) => agent.taskId === taskId);
  if (here.length === 0) return null;
  return here.map((agent, index) => <AgentCursor key={agent.id} agent={agent} index={index} large={large} />);
}

function AgentCursor({ agent, index, large }: { agent: LiveAgent; index: number; large?: boolean }) {
  const t = useTranslations("liveAgents");
  const ref = useRef<HTMLSpanElement>(null);
  const color = colors.get(agent.id);

  // The flight from the previous task is a copy above the page: the columns clip what leaves them.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const to = el.getBoundingClientRect();
    const from = lastSpot.get(agent.id);
    let copy: HTMLElement | undefined;
    if (from && Math.hypot(from.x - to.x, from.y - to.y) > 8 && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      copy = el.cloneNode(true) as HTMLElement;
      Object.assign(copy.style, { position: "fixed", left: `${to.left}px`, top: `${to.top}px`, right: "auto", bottom: "auto", zIndex: "50" });
      document.body.append(copy);
      el.style.visibility = "hidden";
      copy.animate([{ transform: `translate(${from.left - to.left}px, ${from.top - to.top}px)` }, { transform: "none" }], { duration: FLIGHT_MS, easing: "cubic-bezier(0.3, 0, 0.1, 1)" })
        .finished.catch(() => {}).then(() => {
          copy?.remove();
          el.style.visibility = "";
        });
    }
    return () => {
      const rect = el.getBoundingClientRect();
      if (rect.width) lastSpot.set(agent.id, rect);
      copy?.remove();
      el.style.visibility = "";
    };
  }, [agent.id]);

  return (
    <span
      ref={ref}
      className={cn("pointer-events-none absolute right-2 z-10 flex items-start transition-opacity", !agent.activity && "opacity-60")}
      style={{ bottom: `${-10 + index * (large ? 34 : 22)}px`, maxWidth: large ? "100%" : "75%" }}
    >
      <svg viewBox="0 0 16 16" className={cn("shrink-0 drop-shadow-sm", large ? "size-7" : "size-4", agent.activity && "agent-cursor-live")} aria-hidden>
        <path d="M1.5 1.5 L14 6.5 L8.5 8.5 L6.5 14 Z" fill={color} stroke="white" strokeWidth="1.25" strokeLinejoin="round" />
      </svg>
      <span className={cn("-ml-0.5 truncate rounded-full font-sans font-medium text-white shadow-sm", large ? "mt-4 px-3 py-0.5 text-lg" : "mt-2.5 px-2 py-0.5 text-[11px] leading-4")} style={{ backgroundColor: color }}>
        {agent.label ?? t("agent")}
        <span className="font-normal opacity-90"> · {t(agent.activity ?? "resting")}</span>
      </span>
    </span>
  );
}
