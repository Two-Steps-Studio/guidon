"use server";

import { redirect } from "next/navigation";
import { randomUUID } from "node:crypto";
import { getOrgAccess, canManageOrg } from "@/lib/data/org-access";
import { getCurrentUser } from "@/lib/data/current-user";
import { serviceDataClient } from "@/lib/data-client";
import { hasDirectDatabase } from "@/lib/db/pool";
import { createServiceClient } from "@/lib/supabase-server";
import { getStripe, isBillingConfigured, STRIPE_PORTAL_CONFIGURATION_ID } from "@/lib/billing/stripe";
import { checkoutExpiry, replaceableCheckout, stripeSubscriptionBlocksCheckout } from "@/lib/billing/checkout-core";
import { SITE_URL } from "@/lib/site-url";
import { tr } from "@/lib/i18n/server-errors";
import { TRIAL_PERIOD_DAYS, canStartTrial, isBillingInterval, type BillingInterval } from "@/lib/billing/billing-core";

type BillingGuard = { organizationId: string; userEmail: string | undefined } | { error: string };

async function requireBillingManager(organizationId: string): Promise<BillingGuard> {
  if (hasDirectDatabase()) {
    return { error: await tr("Billing is not available for self-hosted installations.") };
  }
  if (!isBillingConfigured()) {
    return { error: await tr("Billing is not configured on this server yet.") };
  }
  const access = await getOrgAccess(organizationId);
  if (!access || !canManageOrg(access.role)) {
    return { error: await tr("You do not have permission to manage billing for this organization.") };
  }
  const user = await getCurrentUser();
  return { organizationId, userEmail: user.email };
}

/** Redirects to Stripe Checkout on success - only ever returns on failure. */
/**
 * Someone who opened Checkout, went back and picks again (another plan or
 * period) replaces their unpaid session instead of waiting ~40 minutes for
 * it to expire (replaceableCheckout says which sessions may be replaced).
 */
async function abandonOpenCheckout(
  stripe: ReturnType<typeof getStripe>,
  claimDb: ReturnType<typeof serviceDataClient>,
  organizationId: string,
): Promise<boolean> {
  const { data: held } = await claimDb.from<{ checkout_session_id: string | null }>("stripe_checkout_claims")
    .select("checkout_session_id").eq("organization_id", organizationId).maybeSingle();
  // No session yet: another request is creating one right now.
  if (!held?.checkout_session_id) return false;
  try {
    const session = await stripe.checkout.sessions.retrieve(held.checkout_session_id);
    const action = replaceableCheckout(session.status);
    if (action === "keep") return false;
    if (action === "expire") await stripe.checkout.sessions.expire(session.id);
  } catch (error) {
    console.error("[Stripe checkout] could not replace the open checkout", error instanceof Error ? error.message : error);
    return false;
  }
  const released = await claimDb.rpc<boolean>("platform_stripe_release_checkout_session", { p_checkout_session_id: held.checkout_session_id });
  return released.data === true;
}

export async function createCheckoutSession(
  organizationId: string,
  planId: string,
  interval: BillingInterval = "month"
): Promise<{ error: string | null }> {
  const guard = await requireBillingManager(organizationId);
  if ("error" in guard) return { error: guard.error };
  if (!isBillingInterval(interval)) return { error: await tr("Unknown billing period.") };

  const supabase = createServiceClient();
  const [planResult, priceResult, subscriptionResult] = await Promise.all([
    supabase.from("plans").select("id, stripe_price_id").eq("id", planId).maybeSingle(),
    supabase
      .from("plan_prices")
      .select("stripe_price_id")
      .eq("plan_id", planId)
      .eq("billing_interval", interval)
      .eq("active", true)
      .maybeSingle(),
    // "*": trial_used_at (071) is absent before that migration.
    supabase.from("subscriptions").select("*").eq("organization_id", organizationId).maybeSingle(),
  ]);

  const plan = planResult.data;
  const price = priceResult.data;
  const subscription = subscriptionResult.data;
  if (planResult.error || priceResult.error || subscriptionResult.error) {
    return { error: await tr("Could not verify the current subscription. Try again or contact support.") };
  }

  if (!plan) return { error: await tr("Unknown plan.") };
  // plans.stripe_price_id is the monthly price from before plan_prices (071).
  const priceId = price?.stripe_price_id ?? (interval === "month" ? plan.stripe_price_id : null);
  if (!priceId) {
    return { error: await tr("This plan isn't available for self-serve checkout yet - contact us instead.") };
  }

  const stripe = getStripe();
  const existing = (subscription ?? {}) as {
    stripe_customer_id?: string | null;
    stripe_subscription_id?: string | null;
    trial_used_at?: string | null;
  };
  const existingCustomerId = existing.stripe_customer_id ?? undefined;
  // One free trial per organization, without a card: Checkout only asks for
  // one if the price needs paying today, and a trial that ends with no card
  // on file is cancelled - the webhook then puts the organization back on
  // Free. A second subscription (after cancelling) pays from day one.
  const offerTrial = canStartTrial(existing.trial_used_at);

  const claimToken = randomUUID();
  const { checkoutExpiresAt, claimExpiresAt } = checkoutExpiry();
  const claimDb = serviceDataClient();
  const claimCheckout = () => claimDb.rpc<boolean>("platform_stripe_claim_checkout", {
    p_organization_id: organizationId,
    p_claim_token: claimToken,
    p_expires_at: claimExpiresAt,
  });
  let claim = await claimCheckout();
  if (!claim.error && claim.data !== true && await abandonOpenCheckout(stripe, claimDb, organizationId)) {
    claim = await claimCheckout();
  }
  if (claim.error) {
    console.error("[Stripe checkout] checkout claim unavailable", claim.error.code ?? "database_error");
    return { error: await tr("Billing checkout is temporarily unavailable. Try again shortly.") };
  }
  if (claim.data !== true) {
    return { error: await tr("A checkout is already in progress for this organization. Try again after it completes or expires.") };
  }

  const releaseClaim = async () => {
    const released = await claimDb.rpc<boolean>("platform_stripe_release_checkout_claim", {
      p_organization_id: organizationId,
      p_claim_token: claimToken,
    });
    if (released.error) console.error("[Stripe checkout] could not release checkout claim", released.error.code ?? "database_error");
  };

  let checkoutUrl: string | null;
  try {
    // Checkout can be retried after a network interruption. Refuse to create
    // another session if this Stripe customer already has a non-terminal sub.
    const existingSubscriptions = existingCustomerId
      ? stripe.subscriptions.list({ customer: existingCustomerId, status: "all", limit: 100 })
      : existing.stripe_subscription_id
        ? [await stripe.subscriptions.retrieve(existing.stripe_subscription_id)]
        : [];
    for await (const existingStripeSubscription of existingSubscriptions) {
      if (stripeSubscriptionBlocksCheckout(existingStripeSubscription.status)) {
        await releaseClaim();
        return { error: await tr("An active or pending subscription already exists for this organization. Use Manage billing to change it.") };
      }
    }

    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      expires_at: checkoutExpiresAt,
      customer: existingCustomerId,
      customer_email: existingCustomerId ? undefined : guard.userEmail,
      line_items: [{ price: priceId, quantity: 1 }],
      client_reference_id: organizationId,
      metadata: { organization_id: organizationId, checkout_claim_token: claimToken },
      // Discounts are Stripe's own promotion codes (Dashboard -> Products ->
      // Coupons), typed on the checkout page - Stripe then handles the
      // discount, taxes and renewals. Guidon's own codes (migration 062)
      // grant a plan for free instead, see promo-actions.ts.
      allow_promotion_codes: true,
      ...(offerTrial ? { payment_method_collection: "if_required" as const } : {}),
      subscription_data: {
        ...(offerTrial
          ? {
              trial_period_days: TRIAL_PERIOD_DAYS,
              trial_settings: { end_behavior: { missing_payment_method: "cancel" as const } },
            }
          : {}),
        // The webhook (src/app/api/stripe/webhook/route.ts) has no other way
        // to know which Guidon organization a Stripe subscription belongs
        // to - this metadata travels on the subscription object itself, not
        // just this Checkout Session, so every later
        // customer.subscription.updated/deleted event carries it too.
        metadata: { organization_id: organizationId, checkout_claim_token: claimToken },
      },
      success_url: `${SITE_URL}/organizations/${organizationId}/billing?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${SITE_URL}/organizations/${organizationId}/billing?checkout=cancelled`,
    }, { idempotencyKey: `guidon_checkout_${claimToken}` });
    checkoutUrl = session.url;
    if (!checkoutUrl) {
      await stripe.checkout.sessions.expire(session.id).catch(() => undefined);
      await releaseClaim();
      return { error: await tr("Stripe did not return a checkout URL.") };
    }
    const bound = await claimDb.rpc<boolean>("platform_stripe_bind_checkout", {
      p_organization_id: organizationId,
      p_claim_token: claimToken,
      p_checkout_session_id: session.id,
    });
    if (bound.error || bound.data !== true) {
      await stripe.checkout.sessions.expire(session.id).catch(() => undefined);
      await releaseClaim();
      console.error("[Stripe checkout] could not bind checkout session", bound.error?.code ?? "claim_lost");
      return { error: await tr("Could not reserve this checkout. Try again shortly.") };
    }
  } catch {
    await releaseClaim();
    console.error("[Stripe checkout] session creation or subscription check failed");
    return { error: await tr("Could not start checkout. Try again or contact support.") };
  }

  if (!checkoutUrl) return { error: await tr("Stripe did not return a checkout URL.") };
  // First checkout of the organization, for the funnel (migration 096). Best effort:
  // the column is absent before 096 and counting never blocks paying.
  const { error: funnelError } = await supabase.from("subscriptions").update({ checkout_started_at: new Date().toISOString() })
    .eq("organization_id", organizationId).is("checkout_started_at", null);
  if (funnelError && !/checkout_started_at/.test(funnelError.message)) console.error("[funnel] checkout_started_at", funnelError.message);
  redirect(checkoutUrl);
}

/** Redirects to the Stripe Customer Portal on success - only ever returns on failure. */
export async function createPortalSession(organizationId: string): Promise<{ error: string | null }> {
  const guard = await requireBillingManager(organizationId);
  if ("error" in guard) return { error: guard.error };

  const supabase = createServiceClient();
  const { data: subscription } = await supabase
    .from("subscriptions")
    .select("stripe_customer_id")
    .eq("organization_id", organizationId)
    .maybeSingle();

  if (!subscription?.stripe_customer_id) {
    return { error: await tr("This organization has no billing account yet - upgrade a plan first.") };
  }

  const stripe = getStripe();
  let portalUrl: string;
  try {
    const session = await stripe.billingPortal.sessions.create({
      customer: subscription.stripe_customer_id,
      configuration: STRIPE_PORTAL_CONFIGURATION_ID,
      return_url: `${SITE_URL}/organizations/${organizationId}/billing`,
    });
    portalUrl = session.url;
  } catch {
    console.error("[Stripe billing portal] session creation failed");
    return { error: await tr("Could not open the billing portal. Try again or contact support.") };
  }

  redirect(portalUrl);
}
