import { MARKDOWN_CONTENT_TYPE, pricingMarkdown, withFrontmatter, type PricingPlan } from "@/lib/agent-web";
import { hasDirectDatabase } from "@/lib/db/pool";
import { createServiceClient } from "@/lib/supabase-server";
import { offeredPlans, withMonthlyPrice, type PublicPlanPrice } from "@/lib/billing/public-pricing";
import { SITE_URL } from "@/lib/site-url";

// Read deployment-specific prices at request time. Prerendering this route
// makes builds require a production service key and contact the live database.
// The public response retains the one-hour CDN freshness below.
export const dynamic = "force-dynamic";

/**
 * Guidon Cloud's plans as Markdown, for agents comparing products. Read with
 * the service client for the same reason as the landing page: `plans` has no
 * anon grant, and this is public price copy, nothing user-scoped. Self-hosted
 * installs have no billing, so they list no plans.
 */
export async function GET() {
  const supabase = hasDirectDatabase() ? null : createServiceClient();
  const prices = supabase
    ? ((await supabase.from("plan_prices").select("plan_id, billing_interval, amount_cents").eq("active", true)).data as PublicPlanPrice[] | null) ?? []
    : [];
  // The same plans as the landing page, priced as Checkout charges them.
  const plans = supabase
    ? offeredPlans(((await supabase.from("plans").select("*").order("sort_order")).data as (PricingPlan & { id: string })[] | null) ?? [], prices).map((plan) => withMonthlyPrice(plan, prices))
    : [];
  const body = withFrontmatter(pricingMarkdown(plans, SITE_URL), {
    title: "Guidon pricing",
    description: "Guidon Cloud plans: prices, limits and features.",
    canonical: `${SITE_URL}/#pricing`,
  });
  return new Response(body, { headers: {
    "Content-Type": MARKDOWN_CONTENT_TYPE,
    "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
  } });
}
