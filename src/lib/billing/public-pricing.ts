import type { BillingInterval } from "./billing-core";

/** Only public price fields; Stripe identifiers never cross the client boundary. */
export interface PublicPlanPrice {
  plan_id: string;
  billing_interval: BillingInterval;
  amount_cents: number;
}

export function publicPlanPrice(
  plan: { id: string; price_cents: number | null; price_pln_cents: number | null },
  prices: PublicPlanPrice[],
  interval: BillingInterval,
  currency: "EUR" | "PLN",
): { cents: number | null | undefined; currency: "EUR" | "PLN" } {
  if (plan.price_cents === null || plan.price_cents === 0) return { cents: plan.price_cents, currency };
  // plan_prices is the EUR catalogue used by Checkout, not an exchange-rate table.
  const configured = prices.find(price => price.plan_id === plan.id && price.billing_interval === interval);
  if (configured) return { cents: configured.amount_cents, currency: "EUR" };
  if (interval !== "month") return { cents: undefined, currency };
  return currency === "PLN" && plan.price_pln_cents !== null
    ? { cents: plan.price_pln_cents, currency: "PLN" }
    : { cents: plan.price_cents, currency: "EUR" };
}

/**
 * The plans the public site offers: Free, plus each paid plan that has an
 * active Stripe price (synced in /admin/billing). Until prices are synced
 * the site shows Free only, so it never offers a plan nobody can buy.
 */
export function offeredPlans<T extends { id: string; price_cents: number | null }>(plans: T[], prices: PublicPlanPrice[]): T[] {
  return plans.filter((plan) => plan.price_cents === 0 || prices.some((price) => price.plan_id === plan.id));
}

/** A plan with its monthly Stripe price as `price_cents` (the legacy column may differ from what Checkout charges). */
export function withMonthlyPrice<T extends { id: string; price_cents: number | null }>(plan: T, prices: PublicPlanPrice[]): T {
  const monthly = prices.find((price) => price.plan_id === plan.id && price.billing_interval === "month");
  return monthly && plan.price_cents !== 0 ? { ...plan, price_cents: monthly.amount_cents } : plan;
}
