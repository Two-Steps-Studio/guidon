import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { Cloud, RefreshCw } from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { getCurrentUser } from "@/lib/data/current-user";
import { dataClient } from "@/lib/data-client";
import {
  cloudFetch,
  cloudServerUrl,
  getCloudAccount,
  isDesktopLocal,
  listSyncIssues,
  listSyncedProjects,
  pendingCounts,
} from "@/lib/desktop-sync/desktop";
import { clearSyncIssues, setCloudProjectKept, syncCloudNow } from "./actions";

export const metadata: Metadata = { title: "Cloud projects" };

interface CloudProject {
  id: string;
  name: string;
}

const LINK_ERRORS = ["link_expired", "link_failed", "offline"] as const;

/**
 * Guidon Desktop's local server only: which cloud projects this computer
 * keeps a copy of (docs/desktop-offline.md). The list comes from the cloud
 * when it answers, else from the copies already here.
 */
export default async function DesktopCloudPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (!isDesktopLocal()) notFound();
  const [user, account, synced, pending, issues, t, format, { error }] = await Promise.all([
    getCurrentUser(),
    getCloudAccount(),
    listSyncedProjects(),
    pendingCounts(),
    listSyncIssues(),
    getTranslations("desktopCloud"),
    getFormatter(),
    searchParams,
  ]);
  const linked = account?.user_id === user.id ? account : null;

  let projects: CloudProject[] | null = null;
  if (linked && !linked.needs_login) {
    try {
      const response = await cloudFetch(linked, "/api/v1/projects");
      if (response.ok) projects = ((await response.json()) as { projects: CloudProject[] }).projects;
    } catch {
      // Offline: fall back to the copies below.
    }
  }
  const kept = new Map(synced.map((row) => [row.project_id, row]));
  if (!projects && kept.size) {
    const { data } = await dataClient(user.id).from<CloudProject>("projects").select("id, name").in("id", [...kept.keys()]);
    projects = data ?? [];
  }
  const linkError = LINK_ERRORS.find((code) => code === error);

  return (
    <AppShell user={user}>
      <div className="container mx-auto max-w-3xl px-6 py-8">
        <div className="mb-6 flex items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
            <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
          </div>
          {linked && (
            <div className="flex gap-2">
              <form action={syncCloudNow}>
                <Button type="submit" variant="outline">
                  <RefreshCw />
                  {t("syncNow")}
                </Button>
              </form>
              {/* Guidon Desktop takes it from here (menu.rs "online"): back to Guidon Cloud, or this computer's dashboard when it always works here. */}
              <Button asChild>
                <a href="/_desktop/online">{t("done")}</a>
              </Button>
            </div>
          )}
        </div>

        {linkError && <p className="mb-4 rounded-lg bg-destructive/10 px-4 py-3 text-sm text-destructive">{t(`errors.${linkError}`)}</p>}

        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4">
          <div className="flex items-center gap-3 text-sm">
            <Cloud className="size-5 text-muted-foreground" />
            {linked ? (
              <span>{linked.needs_login ? t("needsLogin") : t("connectedAs", { email: linked.email ?? linked.server_url })}</span>
            ) : (
              <span>{t("notConnected", { server: cloudServerUrl() })}</span>
            )}
          </div>
          {(!linked || linked.needs_login) && (
            <Button asChild>
              <a href="/auth/cloud">{linked ? t("reconnect") : t("connect")}</a>
            </Button>
          )}
        </div>

        {linked && (
          <ul className="divide-y rounded-xl border">
            {!projects?.length && <li className="p-4 text-sm text-muted-foreground">{projects ? t("noProjects") : t("offline")}</li>}
            {projects?.map((project) => {
              const row = kept.get(project.id);
              return (
                <li key={project.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{project.name}</p>
                    {(pending.get(project.id) ?? 0) > 0 && (
                      <p className="text-xs text-muted-foreground">{t("pending", { count: pending.get(project.id) ?? 0 })}</p>
                    )}
                    {row && (
                      <p className={row.last_error && row.last_error !== "offline" ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
                        {row.last_error === "offline"
                          ? t("offline")
                          : row.last_error
                          ? t("lastError", { message: row.last_error })
                          : row.last_now
                            ? t("lastSync", { time: format.dateTime(new Date(row.last_now), { dateStyle: "medium", timeStyle: "short" }) })
                            : t("waiting")}
                      </p>
                    )}
                  </div>
                  <form action={setCloudProjectKept}>
                    <input type="hidden" name="project_id" value={project.id} />
                    <input type="hidden" name="keep" value={row ? "0" : "1"} />
                    <Button type="submit" size="sm" variant={row ? "outline" : "default"}>
                      {row ? t("remove") : t("keep")}
                    </Button>
                  </form>
                </li>
              );
            })}
          </ul>
        )}

        {linked && issues.length > 0 && (
          <section className="mt-8">
            <div className="mb-2 flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold">{t("issuesTitle")}</h2>
              <form action={clearSyncIssues}>
                <Button type="submit" size="sm" variant="ghost">
                  {t("issuesClear")}
                </Button>
              </form>
            </div>
            <p className="mb-3 text-xs text-muted-foreground">{t("issuesHint")}</p>
            <ul className="divide-y rounded-xl border text-sm">
              {issues.map((issue) => (
                <li key={issue.id} className="p-4">
                  <p className="font-medium">{issue.title ?? t("issueUntitled")}</p>
                  <p className="text-xs text-muted-foreground">
                    {issue.kind === "conflict"
                      ? t("issueConflict", { fields: issue.message })
                      : issue.kind === "deleted"
                        ? t("issueDeleted")
                        : t("issueRejected", { message: issue.message })}
                  </p>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </AppShell>
  );
}
