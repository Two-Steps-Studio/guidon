# Configuration

`.env.example` is the source of truth for every environment variable Guidon
reads. This file explains what each section means and how the pieces fit
together; if the two ever disagree, trust `.env.example` and treat this page
as stale.

Copy it to `.env.local` for development, or to `.env` for `docker compose`
(see [self-hosting.md](./self-hosting.md)):

```bash
cp .env.example .env.local
```

Only the **REQUIRED** section must be filled in. Everything else has a
working default or is optional.

---

## REQUIRED

| Variable | Meaning |
|---|---|
| `NEXT_PUBLIC_APP_URL` | The URL the app is served from. Sent to the browser. |
| `APP_URL` | The canonical public origin used by OAuth discovery and authorization responses. |
| `NEXT_PUBLIC_APP_NAME` | Display name, sent to the browser. |
| `AUTH_SECRET` | Signs local-storage download URLs (`src/lib/storage/providers/local.ts`) and, on the self-hosted path, self-hosted auth's session cookies (`src/lib/auth/session-cookie.ts`). Generate with `openssl rand -hex 32`. |

`NEXT_PUBLIC_*` variables are compiled into the client bundle at **build**
time (see `next.config.ts` / `Dockerfile`), not read at container runtime -
that's why the Dockerfile takes them as build args.

Set `APP_URL` to the HTTPS origin users use to reach this deployment, such as
`https://useguidon.com`. A trailing slash is normalized; paths, queries, and
fragments are rejected because Guidon is served from the origin root. Behind
Vercel, Cloudflare, or another reverse proxy, use the stable public origin
here. OAuth issuer values deliberately come from this setting rather than
request `Host` or forwarded headers, which may differ between proxy hops.

---

## ADMIN (TODO.md §25)

| Variable | Meaning |
|---|---|
| `ADMIN_EMAILS` | Comma-separated emails allowed into `/admin`, matched case-insensitively. |
| `PLATFORM_ADMIN_ACCESS` | Unset or `legacy` uses the email allowlist. `grants` adds the UUID role grant for RBAC testing. `sso` adds SAML, TOTP and a separate admin session. Unknown values deny access. |
| `PLATFORM_ADMIN_SSO_PROVIDER_ID` | UUID of the trusted Supabase Auth SAML provider for `sso` mode. |

An empty `ADMIN_EMAILS` closes `/admin` in both modes. The check uses the
authenticated account's email. In grants mode, apply migration 108 and have
the database operator assign a role to the verified account UUID. Missing,
revoked or invalid grants deny access. A grant does not bypass the allowlist.

Support can read accounts, organizations and feedback. Finance can manage
billing prices, organization plans and promotions. Engineering can access
diagnostics and moderate modules. Read-only sees aggregate counts and the
funnel. Super admins also manage project limits. Each page and Server Action
checks its own permission. Use `npm run test:admin` for the role matrix and
`node tests/e2e/run.mjs --admin-rbac --browser=chromium` for local enforcement.

To enable `sso`, apply migrations 108 and 109, configure a Supabase SAML identity
provider and enroll a verified TOTP factor for the intended administrator.
Use the UUID of that SAML-authenticated account for its role grant. Add the
canonical HTTPS callback `/auth/callback?redirect=%2Fauth%2Fadmin` to the Auth
redirect allowlist and start at `/auth/admin`. The allowlist still applies.
The admin session expires after 30 minutes without an admin request or after
eight hours total. A fresh TOTP challenge is required to open it again.
Ending the admin session revokes it independently of the application login.
Direct-Postgres installations have no Supabase Auth session to verify. Setting
`sso` on such an installation denies admin access.

**Docker Compose note:** `docker-compose.yml`'s `app` service forwards
the admin environment variables through to the container. See
[self-hosting.md](./self-hosting.md#admin-panel-access).

---

## TWO-STEP SIGN-IN

Each person can turn it on in Profile: after the password (or a provider's
sign-in) Guidon asks for a code from an authenticator app. It needs no
settings, only migration 131. Self-hosted, the app's secret is stored
encrypted like the other secrets. On Supabase it is Supabase Auth's own TOTP,
which must stay enabled under Authentication > Multi-Factor, and the database
itself refuses a session that hasn't had the code.

- The recovery code is shown once and turns two-step sign-in off when used.
- API keys, connected apps, plugins and the mobile app aren't asked for a code
  again; revoke them in Profile if a device is lost.
- Self-hosted, browsers already signed in stay signed in when it is turned on.
- Someone who lost both the phone and the recovery code: self-hosted, delete
  their row from `public.two_factor`; on Supabase, remove the factor of that
  user in the Authentication panel.

## SIGN-IN PROVIDERS

Password sign-in always works. "Sign in with ..." buttons are opt-in, and
how they are switched on depends on the install's mode
(`src/lib/auth/oauth-providers.ts`); a provider that isn't configured gets
no button rather than one that fails on click.

### Guidon Cloud / Supabase mode

| Variable | Meaning |
|---|---|
| `NEXT_PUBLIC_AUTH_PROVIDERS` | Comma-separated: `google`, `github`, `discord`, `gitlab`. Each must also be enabled in the Supabase project - see [auth-setup.md](./auth-setup.md). Build-time (`NEXT_PUBLIC_`). |

### Self-hosted mode (`DATABASE_URL` set)

Guidon's own OAuth 2.0 / OpenID Connect client (`src/lib/auth/oauth-local*.ts`,
`src/app/auth/oauth/`). Each provider is on when both of its keys are set -
read at runtime, so one Docker image works for any combination. The
callback URL to register with the provider is
`<APP_URL>/auth/oauth/<provider>/callback`, so set `APP_URL`.

| Variables | Provider (callback `<provider>`) |
|---|---|
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google (`google`) |
| `GITHUB_OAUTH_CLIENT_ID`, `GITHUB_OAUTH_CLIENT_SECRET` | GitHub OAuth App (`github`) - separate from the `GITHUB_APP_*` repository connection below |
| `DISCORD_OAUTH_CLIENT_ID`, `DISCORD_OAUTH_CLIENT_SECRET` | Discord (`discord`) |
| `GITLAB_CLIENT_ID`, `GITLAB_CLIENT_SECRET`, optional `GITLAB_URL` | GitLab.com or a self-managed GitLab (`gitlab`) |
| `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_NAME` | Any OpenID Connect issuer - Keycloak, Authentik, Entra ID, a Two Steps Studio account (`oidc`); `OIDC_NAME` is the button's label |

Only a **verified** email is accepted. It signs in to the Guidon account
with that email when that account was created through a provider, or
creates one without a password. An account that signs in with a password is never
linked: self-hosted signup doesn't prove the address, so that person keeps
using the password. A provider that doesn't vouch for the
address - e.g. an OIDC issuer that sends no `email_verified: true` - can't
be used to sign in.

A Two Steps Studio account is just the `oidc` provider pointed at TSS's
issuer once TSS runs one. It is never required: self-hosted Guidon has to
work with no TSS account and with TSS unreachable (TODO.md §1).

---|---|
| `NEXT_PUBLIC_AUTH_PROVIDERS` | Comma-separated: `google`, `discord`, `tss`. Controls which OAuth buttons render. |

Only listed providers get a button (`src/lib/auth/oauth-providers.ts`), so an
install with nothing configured stays password-only instead of showing
buttons that fail on click. Leaving it unset is a valid, fully-functional
state.

- `google` / `discord` - require the corresponding provider enabled in your
  Supabase project. See [auth-setup.md](./auth-setup.md) for the full Google
  Cloud / Discord Developer Portal / Supabase steps - that guide is the
  authoritative source, not repeated here.
- `tss` - sign in with a Two Steps Studio account. It routes to `/auth/tss`,
  which **does not exist yet** (`docs/auth-setup.md` says so explicitly).
  Listing `tss` today gives users a button that leads nowhere. `tss` must
  never be the only entry regardless - self-hosted Guidon has to work with
  no TSS account and with TSS unreachable (TODO.md §1).

---

## DATABASE

Guidon can read/write through two different backends, chosen per request by
`hasDirectDatabase()` - see the callout at the end of this section.

### Cloud (Supabase)

| Variable | Meaning |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Your Supabase project URL. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public anon key - safe to ship to the browser, RLS is the actual boundary. |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only. Bypasses RLS. Used for cross-tenant reads (admin panel) and `/api/health`'s database check. Never expose this to the client. |
| `SUPABASE_SESSION_EXPIRY` | Access-token lifetime hint, hours. Default `24`. |

### Self-hosted PostgreSQL

| Variable | Meaning |
|---|---|
| `DATABASE_URL` | `postgresql://user:pass@host:5432/db`. Talks to PostgreSQL directly instead of through Supabase's REST layer. |
| `DATABASE_POOL_MAX` | Max pooled connections. Default `10`. |

**What `DATABASE_URL` is used for:** every request path branches on
`hasDirectDatabase()` (`src/lib/db/pool.ts`, true iff `DATABASE_URL` is
set) and, when it's set, runs its query as plain SQL under
`src/lib/db/session.ts`'s `withUser()` / `withServiceRole()` instead of
going through the Supabase client. That covers authentication
(`src/proxy.ts`, `src/lib/auth/local-auth.ts`), the signed-in user
(`src/lib/data/current-user.ts`), organization/project access checks,
every Server Action, `/api/v1/search`, `/api/health`'s database check, and
the admin panel. `src/db/bootstrap/000_auth_compat.sql` recreates
Supabase's `auth` schema, `auth.uid()`, and the `anon`/`authenticated`/
`service_role` roles the schema's 70+ RLS policies depend on, so the same
policies apply unchanged whether a request went through PostgREST or a
direct `pg` connection. This is verified by `npm run test:db` against a
real PostgreSQL (PGlite, no Docker, no Supabase) and live against a
`docker compose up` stack with zero Supabase software running. See
`src/db/migrations/README.md` for the full per-migration reference and
[architecture.md](./architecture.md#database) for more detail.

In short: setting only `DATABASE_URL` (no Supabase project) is a fully
supported, independently-verified deployment path - this is what Docker
Compose self-hosting uses by default.

---

## STORAGE

| Variable | Meaning |
|---|---|
| `STORAGE_PROVIDER` | `supabase` (default) - managed bucket. `local` - filesystem under `STORAGE_PATH`, served via `/api/storage`. `s3` - any S3-compatible store (AWS S3, Cloudflare R2, MinIO, Backblaze B2, Wasabi), also served via `/api/storage`. |
| `S3_ENDPOINT` | `STORAGE_PROVIDER=s3` only. The store's API URL, e.g. `https://s3.eu-central-1.amazonaws.com`, `https://<account>.r2.cloudflarestorage.com`, `http://minio:9000`. Path-style requests (`<endpoint>/<bucket>/<key>`). |
| `S3_REGION` | `STORAGE_PROVIDER=s3` only. Default `us-east-1`; R2 uses `auto`. |
| `S3_BUCKET` | `STORAGE_PROVIDER=s3` only. One private bucket you create; Guidon's own buckets become key prefixes in it. No public access or CORS needed. |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | `STORAGE_PROVIDER=s3` only. A key limited to that bucket (read, write, delete, list). |
| `STORAGE_PATH` | Only used when `STORAGE_PROVIDER=local`. Must be a persistent volume in Docker or uploads vanish on container restart. |
| `STORAGE_SIGNING_SECRET` | Optional. Signs local-storage URLs instead of reusing `AUTH_SECRET`. |

Unlike the database, storage genuinely is decoupled today: uploads go
through the `StorageProvider` abstraction (`src/lib/storage/provider.ts`)
via a Server Action (`src/app/projects/[id]/files/actions.ts`), and the
`supabase`, `local` and `s3` implementations exist and are wired in. `local`
and `s3` resolve the signing secret as `AUTH_SECRET ?? STORAGE_SIGNING_SECRET`, so
in most setups `STORAGE_SIGNING_SECRET` doesn't need to be set separately.

---

## AI (TODO.md §6/§7)

Optional. Guidon runs fine with no AI provider configured. `src/lib/ai/provider.ts`
is the abstraction two features build on today: the Memory page's "Generate
Insight" button and the Work board's AI task assistant (chat that turns a
description into proposed tasks) - both call `.complete()` and both simply
render "no AI provider configured" when `AI_PROVIDER` is unset. `/api/health`
also constructs the configured provider (proving the config is valid)
without spending a completion. Leave `AI_PROVIDER` unset to disable AI
entirely - `/api/health` reports `ai: not_configured`, a normal, expected
state.

| Variable | Meaning |
|---|---|
| `AI_PROVIDER` | `anthropic`, `openai`, `openrouter`, `groq`, `ollama`, `azure-openai`, or `custom`. |
| `AI_MODEL` | Required for every provider except `azure-openai` (which uses `AZURE_OPENAI_DEPLOYMENT` instead). No default - a wrong guessed model name fails more confusingly than an explicit error. |
| `AI_BASE_URL` | Used by `ollama` and `custom` only. Ollama default is `http://localhost:11434` - its OpenAI-compatible surface is served under `/v1`, appended automatically, so set this to the plain host. |
| `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`, `GROQ_API_KEY` | Per-provider keys. |
| `AI_API_KEY` | Only used when `AI_PROVIDER=custom` and the endpoint needs bearer-token auth. |
| `AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_DEPLOYMENT`, `AZURE_OPENAI_API_VERSION`, `AZURE_OPENAI_API_KEY` | All four required together when `AI_PROVIDER=azure-openai`. Endpoint is the bare resource URL - the deployment path and `api-version` query param are added automatically. |

Provider notes:

- Six of the seven backends (`openai`, `openrouter`, `groq`, `ollama`,
  `azure-openai`, `custom`) speak the same OpenAI-compatible
  chat-completions shape; `openai`/`openrouter`/`groq`/`ollama`/`custom`
  share one implementation file (`src/lib/ai/providers/openai-compatible.ts`),
  `azure-openai` gets its own file for its URL/auth conventions
  (`src/lib/ai/providers/azure-openai.ts`). `anthropic` has a genuinely
  different wire format and its own file (`src/lib/ai/providers/anthropic.ts`).
- Guidon Desktop's local server can also run on the person's own ChatGPT plan
  ("Your own AI" in the account menu). There is nothing to configure: the
  sign-in is kept in `chatgpt.json` in the app's data folder, readable only by
  that computer's user, and comes before the settings above for that person.
  Hosted and self-hosted servers don't offer it.
- `ollama` is the provider for a fully local install where no project data
  leaves the machine - no API key needed, just a reachable `AI_BASE_URL`.
- **Docker Compose:** `docker-compose.yml`'s `app` service passes through
  every one of the variables above (`AI_PROVIDER`/`AI_BASE_URL`/`AI_MODEL`
  plus all per-provider keys) - set them in `.env` and `docker compose up`
  picks them up for any provider, not just `ollama`.

---

## ERROR TRACKING

Optional, same "unset = fully inert" philosophy as AI above. `src/instrumentation.ts`
(server/edge) and `src/instrumentation-client.ts` (browser) only call
`Sentry.init()` when a DSN is present - an instance that never sets these
sends nothing to Sentry, or anywhere else. Server errors are still visible
in the container's own logs (`docker compose logs app`) either way; this is
for aggregation/alerting across many errors, not a replacement for that.

| Variable | Meaning |
|---|---|
| `SENTRY_DSN` | Server + edge runtime. Enables `src/instrumentation.ts`'s `register()`. |
| `NEXT_PUBLIC_SENTRY_DSN` | Browser runtime. Build-time embedded like `NEXT_PUBLIC_SUPABASE_URL` - a Sentry DSN is meant to be public (it can only submit events, not read them). Usually the same value as `SENTRY_DSN`. |
| `SENTRY_ORG`, `SENTRY_PROJECT`, `SENTRY_AUTH_TOKEN` | Optional, build-time only (not needed at runtime, so not in `docker-compose.yml`'s `app.environment`). Lets Sentry's build plugin upload source maps so stack traces show your actual source instead of minified output. Without them the build silently skips source map upload - `next.config.ts` passes `silent: true` so this doesn't print a warning on every build for the common case of not using them. |

---

## BILLING (Guidon Cloud only)

Optional, same philosophy again. Billing for Guidon Cloud uses Stripe
Checkout, the Customer Portal and signed webhooks. Self-hosted installs (`hasDirectDatabase()`) have no
plan limits at all (`src/lib/limits.ts` exempts them everywhere) and the
billing page shows a fixed "self-hosted" notice regardless of these
variables - billing is a Guidon Cloud concept, not something a self-hoster
needs.

| Variable | Meaning |
|---|---|
| `STRIPE_SECRET_KEY` | Enables `src/lib/billing/stripe.ts`'s `getStripe()`. Without it, `isBillingConfigured()` is false and the billing page's Upgrade/Manage billing buttons don't render - a read-only plan table, same as before this existed. |
| `STRIPE_PORTAL_CONFIGURATION_ID` | Optional override for the existing Customer Portal configuration. Production defaults to Guidon's existing `bpc_1UjQLEQenpdRk8HYLqoCADtR`; set a test-mode configuration ID only in a test deployment. |

Before enabling production billing, apply pending database migrations through
`125_stripe_checkout_claims.sql`. Set `STRIPE_SECRET_KEY` and
`STRIPE_WEBHOOK_SECRET` as server-only Vercel Production variables; never use
`NEXT_PUBLIC_` names or commit their values. Prefer a restricted Stripe key
with only the API permissions Guidon uses. Add the endpoint
`https://useguidon.com/api/stripe/webhook` in Stripe and subscribe it to:

`customer.subscription.created`, `customer.subscription.updated`,
`customer.subscription.deleted`, `checkout.session.expired`,
`invoice.finalized`, `invoice.updated`, `invoice.paid`,
`invoice.payment_failed`, `invoice.voided`, `invoice.marked_uncollectible`,
and `invoice_payment.paid`.

Copy that endpoint's signing secret to `STRIPE_WEBHOOK_SECRET`, then use
Admin → Billing → Sync prices from Stripe. The sync reads existing active
recurring prices; it does not create, delete or reprice Stripe products.
Confirm Pro, Team and Business each have active weekly, monthly and yearly
prices before turning on checkout. `enterprise` is never sold through
Checkout. Existing prices remain available for existing subscriptions after
they are archived in Stripe.

For staging, use a separate Stripe sandbox and its own API key, webhook
signing secret, test prices and (if needed) test Portal configuration ID.
Never send production credentials to a staging deployment.

**Free trial.** An organization's first subscription gets
`TRIAL_PERIOD_DAYS` (14, `src/lib/billing/billing-core.ts`) without a card:
Checkout asks for one only if something is due today, and a trial that ends
with no card on file is cancelled (back to Free). Once an organization has
trialed (`subscriptions.trial_used_at`), later checkouts charge from day one.

**Failed payments.** Stripe retries the card and emails the customer - turn on
Smart Retries and "Send emails when card payments fail" under Settings ->
Billing -> Subscriptions and emails, and set "If all retries fail" to cancel
the subscription. Meanwhile the subscription is `past_due`: Guidon keeps the
plan for `GRACE_PERIOD_DAYS` (7) after the first failure and shows a banner
on the organization and billing pages, then applies Free's limits until a
payment goes through (nothing is deleted). "Update payment method" opens the
Customer Portal - enable updating payment methods there.

**Taxes.** Checkout does not currently set `automatic_tax`. Before taking
production payments, determine the seller's VAT/tax registration obligations
and configure Stripe Tax only after valid registrations are in place. Stripe
does not collect tax in a jurisdiction until it has an active registration
there. The code must be explicitly updated to enable automatic tax after the
catalog's product tax codes and price tax behavior are verified.

**Promo codes.** Two kinds, for two jobs:

- *A discount on a paid plan* (e.g. 50% off for 3 months): create a coupon and
  a promotion code in the Stripe Dashboard (Products -> Coupons). Checkout
  shows an "Add promotion code" field, Stripe applies it. Nothing to set up in
  Guidon.
- *A paid plan for free for a while* (e.g. Pro for 30 days, for a game jam or
  a partner): an instance admin creates the code at `/admin/promo-codes`
  (needs `ADMIN_EMAILS`), the organization's owner/admin redeems it on its
  Billing page. No card, no Stripe involved - it works even when Stripe isn't
  configured. When the period ends the organization is back on its own plan;
  nothing is deleted (over a limit, it just can't add more). Migration 062.

---

## INTEGRATIONS

| Variable | Meaning |
|---|---|
| `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`, `GITHUB_APP_SLUG` | Optional. A GitHub **App** (not an OAuth App) used by the "Connect repository" button on a project's Files page - lets a project owner/admin link one GitHub repo per project and edit its code in-app (Monaco). Separate from `NEXT_PUBLIC_AUTH_PROVIDERS`: this authorizes repo access for an already-signed-in user, it is not a login provider. A GitHub App is required (rather than a classic OAuth App) so organizations work without a manual "Grant" step per org - an org owner installs the app once instead. Create it at `github.com/settings/apps/new` (or an org's equivalent) with Callback URL `<origin>/api/github/callback`, Setup URL `<origin>/api/github/setup`, repository permissions Contents (read & write) and Pull requests (read & write), and "Any account" install access if other people/orgs will use this Guidon instance. `GITHUB_APP_SLUG` is the app's URL slug (`github.com/apps/<slug>`). Without these set, the Files page behaves exactly as before (uploaded documents only). |
| `GITHUB_APP_WEBHOOK_SECRET` | Optional. Turns on **GitHub → task automation** for repositories connected with the App above. In the App's settings, activate the webhook with URL `<origin>/api/github/webhook` and this value as its secret, and subscribe to the **Push** and **Pull request** events (the permissions listed above already cover them). A commit, PR title/body or branch name that mentions a task as `guidon#<first 8 characters of its id>` (the task dialog and every editor plugin copy this) then comments on the task with a link and moves it: a commit starts it (Backlog/Todo → In Progress), an opened PR moves it to Review (a draft PR only to In Progress), and a PR merged into the repository's default branch moves it to Done. Changes are written as the person who connected the repository, labelled "GitHub", under RLS; a status is only changed into a column that's visible on the project's board. Unset: `/api/github/webhook` answers 503 and nothing happens. |

---

## Related

- [self-hosting.md](./self-hosting.md) - how these variables come together for a self-hosted deployment.
- [architecture.md](./architecture.md) - why the provider abstractions and the compatibility layer exist.
- [auth-setup.md](./auth-setup.md) - Google/Discord OAuth setup steps.
- `src/db/migrations/README.md` - per-migration reference.
