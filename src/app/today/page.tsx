import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { FolderKanban } from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { getCurrentUser } from "@/lib/data/current-user";
import { loadMorningReview } from "@/lib/data/morning-review";
import { reviewSince } from "@/lib/work/morning-review-core";
import { REVIEW_COOKIE } from "./review-cookie";
import { MorningReview } from "./morning-review";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("today"))("title") };
}

/** The day in a minute or two: decide what waits, one card at a time, then pick up to three tasks. */
export default async function TodayPage({ searchParams }: { searchParams: Promise<{ request?: string }> }) {
  const [user, t, jar, { request }] = await Promise.all([getCurrentUser(), getTranslations("today"), cookies(), searchParams]);
  const since = reviewSince(jar.get(REVIEW_COOKIE)?.value);
  const review = await loadMorningReview(user.id, since);

  return (
    <AppShell user={user}>
      <div className="container mx-auto max-w-2xl px-4 py-8 sm:px-6">
        {review ? (
          // Keyed: a notification about a new request opens a fresh deck even when the review is already on screen.
          <MorningReview key={request} userId={user.id} since={since.toISOString()} {...review} />
        ) : (
          <EmptyState
            icon={FolderKanban}
            title={t("noProjectsTitle")}
            description={t("noProjectsDescription")}
            action={<Button asChild><Link href="/organizations">{t("noProjectsAction")}</Link></Button>}
          />
        )}
      </div>
    </AppShell>
  );
}
