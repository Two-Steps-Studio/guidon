"use client";

import { useState } from "react";
import { CtaLink } from "@/components/landing/cta-link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { BILLING_INTERVALS, type BillingInterval } from "@/lib/billing/billing-core";
import { publicPlanPrice, yearlyFreeMonths, type PublicPlanPrice } from "@/lib/billing/public-pricing";
import { RevealGroup } from "@/components/landing/reveal-group";
import { Check } from "lucide-react";
import { SELF_HOSTING_DOCS_URL } from "@/lib/project-links";

import styles from "@/components/landing/landing.module.css";
import { RollingNumber } from "@/components/ui/rolling-number";

export interface PlanRow {
  id: string;
  name: string;
  /** null means custom/"contact us" pricing (034_enterprise_plan.sql) - never a stand-in for 0 (Free). */
  price_cents: number | null;
  price_pln_cents: number | null;
  project_limit: number | null;
  task_limit_per_project: number | null;
  /** Absent until migration 049 has run. */
  member_limit_per_project?: number | null;
  storage_limit_bytes: number | null;
  /** Seats (049). Absent until that migration runs - the landing page selects `*`. */
  member_limit?: number | null;
  has_ai_features: boolean;
  has_github_integration: boolean;
  has_advanced_analytics: boolean;
  has_team_roles: boolean;
  has_audit_logs: boolean;
  has_priority_support: boolean;
}

type Currency = "EUR" | "PLN";

type PricingTranslator = ReturnType<typeof useTranslations>;

function formatBytes(bytes: number | null, t: PricingTranslator): string {
  if (bytes === null) return t("unlimitedStorage");
  if (bytes >= 1024 * 1024 * 1024) return t("gbStorage", { count: Math.round(bytes / (1024 * 1024 * 1024)) });
  return t("mbStorage", { count: Math.round(bytes / (1024 * 1024)) });
}

function formatPrice({ cents, currency }: { cents: number | null | undefined; currency: Currency }, t: PricingTranslator): string {
  if (cents === undefined) return t("unavailable");
  if (cents === null) return t("contactUs");
  if (cents === 0) return "€0";
  const amount = (cents / 100).toFixed(2);
  return currency === "EUR" ? `€${amount}` : `${amount} zł`;
}

function planFeatures(plan: PlanRow, t: PricingTranslator): string[] {
  const features = [
    plan.project_limit === null ? t("unlimitedProjects") : t("projectsCount", { count: plan.project_limit }),
    ...(plan.member_limit === undefined
      ? []
      : [plan.member_limit === null ? t("unlimitedMembers") : t("membersCount", { count: plan.member_limit })]),
    plan.task_limit_per_project === null
      ? t("unlimitedTasksPerProject")
      : t("tasksPerProjectCount", { count: plan.task_limit_per_project }),
  ];
  if (plan.member_limit_per_project !== undefined) {
    features.push(
      plan.member_limit_per_project === null
        ? t("unlimitedMembersPerProject")
        : t("membersPerProjectCount", { count: plan.member_limit_per_project })
    );
  }
  features.push(formatBytes(plan.storage_limit_bytes, t));
  if (plan.has_ai_features) features.push(t("aiTaskApi"));
  if (plan.has_github_integration) features.push(t("githubIntegration"));
  if (plan.has_advanced_analytics) features.push(t("advancedAnalytics"));
  if (plan.has_team_roles) features.push(t("teamRoles"));
  if (plan.has_audit_logs) features.push(t("auditLogs"));
  if (plan.has_priority_support) features.push(t("prioritySupport"));
  return features;
}

/** `checkoutAvailable` false (Stripe not configured yet): paid plans start free instead of ending at a checkout error. */
export function PricingSection({ plans, prices = [], checkoutAvailable = true }: { plans: PlanRow[]; prices?: PublicPlanPrice[]; checkoutAvailable?: boolean }) {
  const t = useTranslations("landing.pricing");
  const [interval, setInterval] = useState<BillingInterval>("month");
  // Paid plans are listed once they have a Stripe price (offeredPlans, page.tsx); until then Free only, no periods to pick.
  const paidShown = plans.some((plan) => plan.price_cents !== 0);
  // Only promised above the cards when every paid plan gives at least that much.
  const paidPlans = plans.filter((plan) => plan.price_cents);
  const freeMonths = paidPlans.length ? Math.min(...paidPlans.map((plan) => yearlyFreeMonths(plan, prices))) : 0;
  const periods = () => <div role="group" aria-label={t("intervalLabel")} className="inline-flex max-w-full flex-wrap justify-center gap-1 rounded-xl border border-border bg-background p-1">
    {BILLING_INTERVALS.map(option => <button key={option} type="button" aria-pressed={interval === option}
      onClick={() => setInterval(option)}
      className={`min-h-11 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${interval === option ? "bg-primary text-primary-foreground" : "text-text-secondary hover:bg-muted"}`}>
      {t(`interval_${option}`)}
    </button>)}
  </div>;

  return (
    <section tabIndex={-1} id="pricing" className={`${styles.landing} ${styles.pricing}`}>
      <div className={styles.container}>
        <div className={styles.pricingHeader}>
          <h2>{t(paidShown ? "paidTitle" : "title")}</h2>
          <p className="text-text-secondary">{t(paidShown ? "paidSubtitle" : "subtitle")}</p>
          {paidShown ? (
            <>
              {!checkoutAvailable && <p className="text-sm text-text-secondary" role="note">{t("paidSoon")}</p>}
              <div>{periods()}</div>
              {freeMonths > 0 && <p className="text-sm font-medium text-primary">{t("yearlySaving", { count: freeMonths })}</p>}
              <p className="text-xs text-text-muted">{t("actualPrices")}</p>
            </>
          ) : (
            <p className="text-sm text-text-secondary" role="note">{t.rich("cloudFreeNote", { link: (chunks) => <a href="/contact" className="text-primary underline underline-offset-2">{chunks}</a> })}</p>
          )}
        </div>

        <RevealGroup className={paidShown ? styles.pricingGrid : `${styles.pricingGrid} ${styles.pricingGridNarrow}`}>
          {plans.map((plan) => {
            const isRecommended = plan.id === "pro";
            // The Stripe sync and organization checkout use the EUR catalogue.
            const price = publicPlanPrice(plan, prices, interval, "EUR");
            return (
              <Card
                key={plan.id}
                className={`${styles.priceCard} relative flex flex-col ${isRecommended ? "border-primary" : "border-border"}`}
              >
                {isRecommended && (
                  <Badge className="absolute -top-3 left-1/2 -translate-x-1/2">{t("recommended")}</Badge>
                )}
                <CardHeader>
                  <CardTitle as="h3">{paidShown ? plan.name : t("cloudName")}</CardTitle>
                  <div data-price className="font-semibold">
                    <RollingNumber value={formatPrice(price, t)} />
                    {price.cents != null && price.cents > 0 && (
                      <span className="text-sm font-normal text-text-muted">{t(`per_${interval}`)}</span>
                    )}
                  </div>
                </CardHeader>
                <CardContent className="flex flex-1 flex-col">
                  <ul className="flex-1 space-y-2 text-sm text-text-secondary">
                    {planFeatures(plan, t).map((feature) => (
                      <li key={feature} className="flex items-center gap-2">
                        <Check className="h-4 w-4 shrink-0 text-primary" />
                        {feature}
                      </li>
                    ))}
                  </ul>
                  <Button className="mt-6 w-full" variant={isRecommended ? "default" : "outline"} asChild>
                    {/* landing.pricing.getStarted is a separate key from the
                        hero CTA (landing.getStarted in page.tsx) - they read
                        identically in English today, but are independently
                        translatable so a locale can word the pricing-card
                        CTA differently from the hero without touching both. */}
                    {/* A paid plan goes on to /upgrade after signing up (or
                        straight there for someone already signed in - see
                        redirectSignedIn in proxy.ts), which opens the
                        organization's billing page with this plan picked. */}
                    <CtaLink
                      cta={price.cents ? "pricing-paid" : "pricing-free"}
                      href={
                        price.cents != null && price.cents > 0 && checkoutAvailable
                          ? `/auth/signup?redirect=${encodeURIComponent(`/upgrade?plan=${encodeURIComponent(plan.id)}&interval=${interval}`)}`
                          : price.cents == null ? "/contact" : "/start"
                      }
                    >
                      {t(price.cents === undefined || price.cents === null ? "contactUs" : "getStarted")}
                    </CtaLink>
                  </Button>
                </CardContent>
              </Card>
            );
          })}
          <Card className={`${styles.priceCard} relative flex flex-col ${paidShown ? "border-border" : "border-primary"}`}>
            {/* One recommendation at a time: Pro next to paid plans, self-hosted when there are none. */}
            {!paidShown && <Badge className="absolute -top-3 left-1/2 -translate-x-1/2">{t("recommended")}</Badge>}
            <CardHeader>
              <CardTitle as="h3">{t("selfHostedName")}</CardTitle>
              <div data-price className="font-semibold">{t("free")}</div>
            </CardHeader>
            <CardContent className="flex flex-1 flex-col">
              <ul className="flex-1 space-y-2 text-sm text-text-secondary">
                {(["selfHostedF1", "selfHostedF2", "selfHostedF3", "selfHostedF4"] as const).map((key) => (
                  <li key={key} className="flex items-center gap-2">
                    <Check className="h-4 w-4 shrink-0 text-primary" />
                    {t(key)}
                  </li>
                ))}
              </ul>
              <Button className="mt-6 w-full" asChild>
                <a href={SELF_HOSTING_DOCS_URL}>{t("selfHostedCta")}</a>
              </Button>
            </CardContent>
          </Card>
        </RevealGroup>
      </div>

    </section>
  );
}
