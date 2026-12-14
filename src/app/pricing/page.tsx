import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { MarkdownPage } from "@/components/layout/markdown-page";
import { pricingMarkdown } from "@/lib/agent-web";
import { isBillingConfigured } from "@/lib/billing/stripe";
import { loadPublicPlans } from "@/lib/billing/load-public-plans";
import { hasDirectDatabase } from "@/lib/db/pool";
import { publicOpenGraph } from "@/lib/public-open-graph";
import { SITE_URL } from "@/lib/site-url";
import { PricingSection } from "../pricing-section";

// Prices change rarely; the same hourly freshness as the landing page.
export const revalidate = 3600;

export const metadata: Metadata = {
  title: { absolute: "Guidon pricing: free plan, paid plans and self-hosting" },
  description: "Start on Guidon Cloud's free plan; paid plans raise the limits and start with a 14-day free trial. Self-hosted Guidon has every feature and no plan limits.",
  alternates: { canonical: "/pricing", types: { "text/markdown": "/pricing.md" } },
  openGraph: publicOpenGraph("/pricing"),
};

/** The landing page's pricing section on its own URL, so "Guidon pricing" has a page to land on. */
export default async function PricingPage() {
  const { plans, prices } = await loadPublicPlans();
  const t = await getTranslations("landing.design");
  // Self-hosted installs have no plans: say so in text instead of an empty section.
  if (!plans.length) return <MarkdownPage markdown={pricingMarkdown([], SITE_URL)} />;
  return (
    <MarkdownPage markdown={`# ${t("navPricing")}`}>
      <PricingSection plans={plans} prices={prices} checkoutAvailable={!hasDirectDatabase() && isBillingConfigured()} />
    </MarkdownPage>
  );
}
