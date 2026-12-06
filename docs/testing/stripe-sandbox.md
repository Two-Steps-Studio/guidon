# Stripe subscription sandbox

This procedure uses Stripe test-mode objects and a dedicated local PostgreSQL
database. It never uses the production Supabase project or Live Stripe prices.

## Prerequisites

- Docker Desktop running.
- A Stripe **test-mode** secret key (`sk_test_...`) from a Stripe sandbox.
- Stripe CLI installed from the official [Stripe CLI instructions](https://docs.stripe.com/stripe-cli).
- A sandbox separate from Live. Stripe sandboxes isolate test data and settings
  from the live account; see [Stripe sandboxes](https://docs.stripe.com/sandboxes).

## Start the isolated app database

In PowerShell from the repository root:

```powershell
Copy-Item .env.stripe-sandbox.example .env.stripe-sandbox.local
```

Edit `.env.stripe-sandbox.local` and put in the Stripe test key. Do not copy a
`sk_live_...` key here. The runner rejects Live keys and any database URL
except `localhost:55432/guidon_sandbox`.

```powershell
npm run stripe:sandbox:check
npm run stripe:sandbox:setup
npm run stripe:sandbox:catalog
```

`setup` starts a PostgreSQL container bound only to loopback and applies the
Guidon migrations. `catalog` creates/reuses nine EUR test prices (Pro, Team,
Business × week/month/year) and a Customer Portal configuration with plan
changes, payment-method updates, invoice history, and end-of-period cancellation.
It writes the test price IDs only to the isolated local database and the
test-only portal ID to `.env.stripe-sandbox.local`. A local state file prevents
duplicate test products if catalog setup is rerun. No Live catalog is accessed.

## Run and exercise checkout

```powershell
npm run stripe:sandbox:dev
```

Open `http://localhost:5803`, create a local sandbox account and organization,
then open that organization's Billing page. Test weekly/monthly/yearly plans,
Checkout cancellation, successful test-mode Checkout, and Customer Portal plan
changes. Use Stripe's documented [test card numbers](https://docs.stripe.com/testing)
only; never enter a real payment method. Checkout changes in this environment
affect only the sandbox.

For local webhook forwarding, run this in another terminal:

```powershell
stripe listen --forward-to localhost:5803/api/stripe/webhook
```

Copy the printed `whsec_...` into `STRIPE_WEBHOOK_SECRET` in
`.env.stripe-sandbox.local`, then restart the app. Keep the signing secret
private. Stripe CLI forwards test events to localhost; it does not change the
production webhook endpoint.

## Stop

```powershell
npm run stripe:sandbox:down
```

This stops the container and preserves local sandbox data. The test database
volume is named `guidon_stripe_sandbox_db`; remove that volume only when you
intentionally want to discard all local sandbox data.

## Important

- This is a separate local environment, not a production deployment.
- It needs its own Stripe sandbox API key and a Stripe CLI webhook signing
  secret. Do not add either value to Git, Vercel, or `.env.local`.
- The app verifies access from Stripe webhooks. A success redirect alone does
  not grant a plan.
- Review tax collection separately before accepting real EUR payments; Stripe
  Tax requires account registrations and product tax settings before automatic
  tax collection is meaningful. See [Stripe Tax for subscriptions](https://docs.stripe.com/billing/taxes/collect-taxes).
