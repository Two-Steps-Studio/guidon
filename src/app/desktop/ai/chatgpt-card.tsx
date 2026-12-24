"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { USAGE_URL, type ChatGptModel } from "@/lib/ai/chatgpt/chatgpt-core";
import type { ChatGptConnection } from "@/lib/ai/chatgpt/session";
import { disconnectChatGpt, isChatGptConnected, setChatGptModel } from "./actions";

const CHECK_MS = 2000;

export function ChatGptCard({ connection, models, signInUrl }: { connection: ChatGptConnection | null; models: ChatGptModel[] | null; signInUrl: string | null }) {
  const t = useTranslations("desktopAi");
  const router = useRouter();
  const [waiting, setWaiting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();

  // The sign-in happens in the system browser, which can't tell this window.
  useEffect(() => {
    if (!waiting || connection) return;
    const timer = setInterval(() => {
      isChatGptConnected().then(
        (connected) => connected && router.refresh(),
        () => {}
      );
    }, CHECK_MS);
    return () => clearInterval(timer);
  }, [waiting, connection, router]);

  const run = (work: () => Promise<void>) =>
    start(async () => {
      setMessage(null);
      try {
        await work();
      } catch {
        setMessage(t("offline"));
      }
    });

  return (
    <section className="rounded-xl border bg-card p-5" aria-labelledby="chatgpt-title">
      <h2 id="chatgpt-title" className="font-semibold">ChatGPT</h2>
      {connection ? (
        <>
          <p className="mt-1 text-sm text-muted-foreground">
            {connection.email ? t("usingPlanAs", { email: connection.email }) : t("usingPlan")}{" "}
            <a href={USAGE_URL} target="_blank" rel="noreferrer" className="font-medium text-primary underline-offset-4 hover:underline">{t("manageUsage")}</a>
          </p>
          <div className="mt-4 flex flex-wrap items-end justify-between gap-3">
            {models?.length ? (
              <label className="grid gap-1.5 text-sm font-medium">
                {t("model")}
                <select
                  className="h-9 min-w-56 rounded-md border bg-background px-3 text-sm font-normal"
                  value={connection.model ?? ""}
                  disabled={pending}
                  onChange={(event) => { const { value } = event.target; run(() => setChatGptModel(value)); }}
                >
                  {!models.some((model) => model.slug === connection.model) && <option value={connection.model ?? ""} disabled>{connection.model ?? t("chooseModel")}</option>}
                  {models.map((model) => <option key={model.slug} value={model.slug}>{model.name}</option>)}
                </select>
              </label>
            ) : (
              <p className="text-sm text-muted-foreground">{t("offline")}</p>
            )}
            <Button variant="outline" disabled={pending} onClick={() => run(async () => { setWaiting(false); if (!(await disconnectChatGpt()).revoked) setMessage(t("notRevoked")); })}>{t("disconnect")}</Button>
          </div>
        </>
      ) : (
        <>
          <p className="mt-1 text-sm text-muted-foreground">{t("explain")}</p>
          <Button asChild className="mt-4">
            <a href={signInUrl ?? undefined} target="_blank" rel="noreferrer" onClick={() => setWaiting(true)}>{t("connect")}</a>
          </Button>
          {waiting && <p role="status" className="mt-3 text-sm text-muted-foreground">{t("waiting")}</p>}
        </>
      )}
      {message && <p role="status" className="mt-3 text-sm text-muted-foreground">{message}</p>}
      <p className="mt-5 border-t pt-4 text-xs text-muted-foreground">{t("privacy")}</p>
    </section>
  );
}
