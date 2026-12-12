/** Pure guards shared by the Cloud Checkout action and its offline tests. */

const TERMINAL_SUBSCRIPTION_STATUSES = new Set(["canceled", "incomplete_expired"]);
const MANAGEABLE_SUBSCRIPTION_STATUSES = new Set(["active", "trialing", "past_due"]);

/** Fail closed: only terminal Stripe subscriptions allow another checkout. */
export function stripeSubscriptionBlocksCheckout(status: string): boolean {
  return !TERMINAL_SUBSCRIPTION_STATUSES.has(status);
}

/** A manual plan grant is not a Stripe subscription and must not hide Checkout. */
export function hasManageableStripeSubscription(subscription: {
  status?: string | null;
  stripe_customer_id?: string | null;
  stripe_subscription_id?: string | null;
} | null | undefined): boolean {
  return Boolean(
    subscription?.stripe_customer_id &&
    subscription.stripe_subscription_id &&
    MANAGEABLE_SUBSCRIPTION_STATUSES.has(subscription.status ?? "")
  );
}

/** Checkout is deliberately short-lived; the database claim outlives it slightly for webhook delivery. */
export function checkoutExpiry(now = Date.now()) {
  const checkoutExpiresAt = Math.floor(now / 1000) + 35 * 60;
  return {
    checkoutExpiresAt,
    claimExpiresAt: new Date(checkoutExpiresAt * 1000 + 5 * 60_000).toISOString(),
  };
}

/**
 * What a new checkout does with the organization's earlier, unfinished one:
 * an open session is expired first (so nobody can still pay through it), an
 * expired one is just let go. A complete one keeps its claim until its
 * webhook runs, so a paid checkout is never doubled.
 */
export function replaceableCheckout(status: string | null): "expire" | "release" | "keep" {
  return status === "open" ? "expire" : status === "expired" ? "release" : "keep";
}
