"use client";

import React, { useState, useRef, useEffect } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import Link from "next/link";
import { Check, Loader2, Send, User, X } from "lucide-react";
import { Gido } from "@/components/companion/gido";
import { cn } from "@/lib/utils";
import { BOARD_COLUMNS } from "@/lib/work/task-board";
import { newBrowserUuid } from "@/lib/work/task-drafts";
import { isChatGptConnected } from "@/app/desktop/ai/actions";
import { USAGE_URL } from "@/lib/ai/chatgpt/chatgpt-core";
import { registerAiChat } from "./ai-chat-opener";

interface FoundTask {
  id: string;
  title: string;
  status: string;
  priority: string;
}

interface Message {
  role: "user" | "assistant";
  content: string;
  actions?: string[];
  /** Tasks the assistant found (search_tasks), shown as links. */
  tasks?: FoundTask[];
  pendingDelete?: { taskId: string; title: string };
}

export function AIChat({ projectId }: { projectId: string }) {
  const t = useTranslations("aiChat");
  const tPlan = useTranslations("desktopAi");
  const [ownPlan, setOwnPlan] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [confirmingIndex, setConfirmingIndex] = useState<number | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const activeRequest = useRef<AbortController | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => () => activeRequest.current?.abort(), []);
  // Gido (the companion) is the way in: it opens this chat.
  useEffect(
    () =>
      registerAiChat((returnFocus) => {
        returnFocusRef.current = returnFocus ?? null;
        setIsOpen(true);
      }),
    []
  );
  // Only Guidon Desktop's local server can run on the person's own ChatGPT plan; OpenAI asks to say so here.
  useEffect(() => {
    if (isOpen && document.documentElement.hasAttribute("data-desktop-local")) isChatGptConnected().then(setOwnPlan, () => {});
  }, [isOpen]);
  function changeOpen(open: boolean) {
    if (!open) activeRequest.current?.abort();
    setIsOpen(open);
  }

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  async function handleSend() {
    if (!input.trim() || isLoading) return;

    const userMsg: Message = { role: "user", content: input.trim() };
    const history = [...messages, userMsg];
    setMessages(history);
    setInput("");
    setIsLoading(true);
    const controller = new AbortController();
    activeRequest.current = controller;
    const sessionId = sessionIdRef.current ?? newBrowserUuid();
    sessionIdRef.current = sessionId;

    try {
      const res = await fetch("/api/ai/chat", {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId,
          sessionId,
          messages: history.slice(-20).map(({ role, content }) => ({ role, content })),
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        // Limit reached, signed out: only the person can fix these, so say which it is.
        const own = `failures.${data.code as "chatgpt_limit"}` as const;
        setMessages((prev) => [...prev, { role: "assistant", content: tPlan.has(own) ? tPlan(own) : t("errorGeneric") }]);
        return;
      }

      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: data.text || "",
          actions: data.actions?.length ? data.actions : undefined,
          tasks: data.tasks?.length ? data.tasks : undefined,
          pendingDelete: data.pendingDelete,
        },
      ]);
    } catch {
      setMessages((prev) => [...prev, { role: "assistant", content: t(controller.signal.aborted ? "stopped" : "errorGeneric") }]);
    } finally {
      if (activeRequest.current === controller) activeRequest.current = null;
      setIsLoading(false);
    }
  }

  async function handleConfirmDelete(index: number, taskId: string, title: string) {
    setConfirmingIndex(index);
    const clearPending = (m: Message, idx: number) => (idx === index ? { ...m, pendingDelete: undefined } : m);
    try {
      const res = await fetch("/api/ai/chat/confirm-delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, taskId }),
      });
      const data = await res.json();
      setMessages((prev) => [
        ...prev.map(clearPending),
        {
          role: "assistant",
          content: res.ok ? t("deletedConfirmation", { title }) : data.error || t("deleteFailed"),
        },
      ]);
    } catch {
      setMessages((prev) => [...prev.map(clearPending), { role: "assistant", content: t("deleteFailed") }]);
    } finally {
      setConfirmingIndex(null);
    }
  }

  function handleCancelDelete(index: number) {
    setMessages((prev) => prev.map((m, idx) => (idx === index ? { ...m, pendingDelete: undefined } : m)));
  }

  return (
    <>
      <Sheet open={isOpen} onOpenChange={changeOpen}>
        <SheetContent
          className="w-full max-w-full sm:w-[540px] flex flex-col p-0"
          onCloseAutoFocus={(event) => {
            // The button that opened the chat lived in Gido's bubble, which is gone: focus Gido instead.
            if (!returnFocusRef.current) return;
            event.preventDefault();
            returnFocusRef.current.focus();
          }}
        >
          <SheetHeader className="p-4 pr-14 border-b">
            <SheetTitle className="flex items-center gap-2">
              <Gido className="size-7" />
              {t("title")}
            </SheetTitle>
          </SheetHeader>

          <div ref={scrollRef} role="log" aria-label={t("title")} aria-live="polite" aria-relevant="additions" className="min-h-0 flex-1 overflow-y-auto p-4 space-y-4">
            {messages.length === 0 && (
              <div className="text-center text-muted-foreground mt-10 space-y-2">
                <Gido className="mx-auto size-16" />
                <p>{t("emptyTitle")}</p>
                <p className="text-xs">{t("emptyHint")}</p>
              </div>
            )}
            {messages.map((m, i) => (
              <div key={i} className={cn("flex gap-3", m.role === "user" ? "flex-row-reverse" : "flex-row")}>
                <div
                  className={cn(
                    "h-8 w-8 rounded-full flex items-center justify-center shrink-0",
                    m.role === "user" ? "bg-primary text-primary-foreground" : "bg-muted"
                  )}
                >
                  {m.role === "user" ? <User className="h-4 w-4" /> : <Gido className="size-7" />}
                </div>
                <div className="max-w-[80%] space-y-1.5">
                  {m.actions?.map((action, actionIndex) => (
                    <div key={actionIndex} className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <Check className="h-3 w-3 shrink-0 text-success" aria-hidden />
                      {action}
                    </div>
                  ))}
                  {m.content && (
                    <div
                      className={cn(
                        "p-3 rounded-lg text-sm",
                        m.role === "user" ? "bg-primary/10 text-foreground" : "bg-muted text-foreground"
                      )}
                    >
                      {m.content}
                    </div>
                  )}
                  {m.tasks && (
                    <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card text-sm">
                      {m.tasks.map((task) => {
                        const column = BOARD_COLUMNS.find((c) => c.status === task.status);
                        return (
                          <li key={task.id}>
                            <Link
                              href={`/projects/${projectId}/work?openTask=${task.id}`}
                              onClick={() => changeOpen(false)}
                              className="flex items-center gap-2 px-3 py-2 hover:bg-accent"
                            >
                              <span
                                className={cn("h-2 w-2 shrink-0 rounded-full", column?.accentClass ?? "bg-muted-foreground")}
                                aria-hidden
                              />
                              <span className="min-w-0 flex-1 truncate">{task.title}</span>
                              <span className="shrink-0 text-xs text-muted-foreground">{column?.label ?? task.status}</span>
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {m.pendingDelete && (
                    <div className="flex items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-2 text-xs">
                      <span className="flex-1">{t("deletePrompt", { title: m.pendingDelete.title })}</span>
                      <Button
                        size="sm"
                        variant="destructive"
                        className="h-7 px-2"
                        disabled={confirmingIndex === i}
                        onClick={() => m.pendingDelete && handleConfirmDelete(i, m.pendingDelete.taskId, m.pendingDelete.title)}
                      >
                        {confirmingIndex === i ? <Loader2 className="h-3 w-3 animate-spin" /> : t("confirmDelete")}
                      </Button>
                      <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => handleCancelDelete(i)}>
                        <X className="h-3 w-3" />
                        {t("cancel")}
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            ))}
            {isLoading && (
              <div className="flex gap-3">
                <div className="h-8 w-8 rounded-full bg-muted flex items-center justify-center shrink-0">
                  <Loader2 className="h-4 w-4 animate-spin" />
                </div>
                <div className="bg-muted p-3 rounded-lg text-sm italic text-muted-foreground">{t("thinking")}</div>
              </div>
            )}
          </div>

          <div className="p-4 pb-[max(1rem,env(safe-area-inset-bottom))] border-t bg-background">
            <form onSubmit={(e) => { e.preventDefault(); handleSend(); }} className="flex gap-2">
              <Textarea
                aria-label={t("placeholder")}
                maxLength={8000}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={t("placeholder")}
                className="min-h-0 h-10 resize-none py-2"
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                    e.preventDefault();
                    handleSend();
                  }
                }}
              />
              {isLoading ? <Button type="button" variant="outline" onClick={() => activeRequest.current?.abort()} className="h-11 shrink-0">{t("stop")}</Button> : <Button aria-label={t("sendMessage")} type="submit" disabled={!input.trim()} size="icon" className="h-11 w-11 shrink-0">
                <Send className="h-4 w-4" />
              </Button>}
            </form>
            {ownPlan && (
              <p className="mt-2 text-xs text-muted-foreground">
                {tPlan("usingPlan")} <a href={USAGE_URL} target="_blank" rel="noreferrer" className="text-primary underline-offset-4 hover:underline">{tPlan("manageUsage")}</a>
              </p>
            )}
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
