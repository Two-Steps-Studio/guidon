import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { AppShell } from "@/components/layout/app-shell";
import { chatGptConnection, chatGptModels, signInUrl } from "@/lib/ai/chatgpt/session";
import { ChatGptPlanError, type ChatGptModel } from "@/lib/ai/chatgpt/chatgpt-core";
import { getCurrentUser } from "@/lib/data/current-user";
import { isDesktopLocal } from "@/lib/desktop-sync/desktop";
import { ChatGptCard } from "./chatgpt-card";

export const metadata: Metadata = { title: "Your own AI" };

/** Guidon Desktop's local server only: AI on the plan the person already pays for. */
export default async function DesktopAiPage() {
  if (!isDesktopLocal()) notFound();
  const [user, t] = await Promise.all([getCurrentUser(), getTranslations("desktopAi")]);
  let connection = await chatGptConnection(user.id);
  let models: ChatGptModel[] | null = null;
  if (connection) {
    try {
      models = await chatGptModels();
    } catch (error) {
      // Offline keeps the connection; a dead sign-in shows the button again.
      if (error instanceof ChatGptPlanError) connection = null;
    }
  }
  return (
    <AppShell user={user}>
      <div className="container mx-auto max-w-3xl px-6 py-8">
        <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="mb-6 text-sm text-muted-foreground">{t("subtitle")}</p>
        <ChatGptCard connection={connection} models={models} signInUrl={connection ? null : await signInUrl(user.id)} />
      </div>
    </AppShell>
  );
}
