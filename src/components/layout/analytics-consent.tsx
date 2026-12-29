"use client";

import { useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  readAnalyticsConsent,
  setAnalyticsConsent,
  subscribeAnalyticsConsent,
} from "@/lib/analytics-consent";

function useConsent() {
  return useSyncExternalStore(subscribeAnalyticsConsent, readAnalyticsConsent, () => "unavailable" as const);
}

/** Signing up is never interrupted: these pages keep their buttons free, the question waits for the next page. */
const QUIET_PATHS = /^\/(auth|start)(\/|$)/;

/**
 * Asks once, only when PostHog is configured, until the person answers. A
 * thin bar, and the page gets as much room below it (globals.css), so
 * everything it covers can be scrolled into view.
 */
export function AnalyticsConsent() {
  const t = useTranslations("common.analyticsConsent");
  const pathname = usePathname();
  if (useConsent() !== "pending" || QUIET_PATHS.test(pathname)) return null;

  return (
    <section
      aria-label={t("label")}
      data-consent-bar
      className="fixed inset-x-0 bottom-0 z-50 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 border-t bg-popover px-4 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] text-xs text-popover-foreground sm:text-sm"
    >
      <p>
        {t.rich("message", {
          cookies: (chunks) => <Link href="/legal/cookies" className="underline">{chunks}</Link>,
        })}
      </p>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" onClick={() => setAnalyticsConsent("denied")}>
          {t("decline")}
        </Button>
        <Button size="sm" onClick={() => setAnalyticsConsent("granted")}>
          {t("allow")}
        </Button>
      </div>
    </section>
  );
}

/** Withdrawing or changing the choice: analytics stops at once and the question comes back. */
export function AnalyticsChoiceReset() {
  const t = useTranslations("common.analyticsConsent");
  const consent = useConsent();
  if (consent !== "granted" && consent !== "denied") return null;

  return (
    <Button variant="outline" onClick={() => setAnalyticsConsent(null)}>
      {t(consent === "granted" ? "withdraw" : "change")}
    </Button>
  );
}
