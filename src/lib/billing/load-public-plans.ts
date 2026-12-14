import type { PlanRow } from "@/app/pricing-section";
import { hasDirectDatabase } from "@/lib/db/pool";
import { createServiceClient } from "@/lib/supabase-server";
import { offeredPlans, type PublicPlanPrice } from "@/lib/billing/public-pricing";

/**
 * The plans the public pages (home, /pricing, /pricing.md) show: Free plus
 * each paid plan with an active Stripe price. Self-hosted installs have no
 * billing, so they get none. `plans` has no anon grant (015_subscriptions.sql),
 * so this reads with the service client - safe because it is public price
 * copy, nothing user-scoped.
 */
export async function loadPublicPlans(): Promise<{ plans: PlanRow[]; prices: PublicPlanPrice[] }> {
  if (hasDirectDatabase()) return { plans: [], prices: [] };
  const supabase = createServiceClient();
  const prices = ((await supabase.from("plan_prices").select("plan_id, billing_interval, amount_cents").eq("active", true)).data as PublicPlanPrice[] | null) ?? [];
  const plans = ((await supabase.from("plans").select("*").order("sort_order")).data as PlanRow[] | null) ?? [];
  return { plans: offeredPlans(plans, prices), prices };
}
