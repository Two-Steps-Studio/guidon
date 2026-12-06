#!/usr/bin/env node
import { spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const configPath = path.join(root, ".env.stripe-sandbox.local");
const composePath = path.join(root, "compose.stripe-sandbox.yml");
const catalogPath = path.join(root, ".stripe-sandbox-catalog.json");
const intervals = {
  pro: { week: 249, month: 899, year: 8990 },
  team: { week: 499, month: 1999, year: 19990 },
  business: { week: 1199, month: 4999, year: 49990 },
};

function parseEnv(contents) {
  const values = {};
  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = line.match(/^([A-Z][A-Z0-9_]*)=(.*)$/);
    if (!match) throw new Error("Invalid .env.stripe-sandbox.local line");
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    values[match[1]] = value;
  }
  return values;
}

async function loadConfig({ requirePortal = false } = {}) {
  let contents;
  try {
    contents = await readFile(configPath, "utf8");
  } catch {
    throw new Error("Copy .env.stripe-sandbox.example to .env.stripe-sandbox.local and fill in a Stripe test secret key.");
  }
  const config = parseEnv(contents);
  const key = config.STRIPE_SECRET_KEY ?? "";
  if (!/^sk_test_[A-Za-z0-9]+$/.test(key)) {
    throw new Error("STRIPE_SECRET_KEY must be a Stripe test-mode secret beginning sk_test_. Live and restricted keys are rejected.");
  }
  if (config.STRIPE_PORTAL_CONFIGURATION_ID && !/^bpc_[A-Za-z0-9]+$/.test(config.STRIPE_PORTAL_CONFIGURATION_ID)) {
    throw new Error("STRIPE_PORTAL_CONFIGURATION_ID must be a Customer Portal configuration ID from this Stripe test sandbox.");
  }
  if (requirePortal && !config.STRIPE_PORTAL_CONFIGURATION_ID) {
    throw new Error("Run `npm run stripe:sandbox:catalog` first. It creates a test-only Customer Portal configuration for plan changes and writes its ID to .env.stripe-sandbox.local.");
  }
  if (!config.STRIPE_SANDBOX_DB_PASSWORD || !config.AUTH_SECRET) {
    throw new Error("STRIPE_SANDBOX_DB_PASSWORD and AUTH_SECRET must be set in .env.stripe-sandbox.local.");
  }
  const databaseUrl = new URL(config.DATABASE_URL ?? "");
  if (!/^(localhost|127\.0\.0\.1|\[::1\])$/.test(databaseUrl.hostname) || databaseUrl.port !== "55432" || databaseUrl.pathname !== "/guidon_sandbox") {
    throw new Error("DATABASE_URL must point only to localhost:55432/guidon_sandbox; production or remote databases are blocked.");
  }
  return config;
}

function makeRuntimeEnv(config) {
  return {
    ...process.env,
    ...config,
    DATABASE_URL: config.DATABASE_URL,
    STRIPE_SECRET_KEY: config.STRIPE_SECRET_KEY,
    STRIPE_WEBHOOK_SECRET: config.STRIPE_WEBHOOK_SECRET ?? "",
    STRIPE_PORTAL_CONFIGURATION_ID: config.STRIPE_PORTAL_CONFIGURATION_ID ?? "",
    APP_URL: "http://localhost:5803",
    NEXT_PUBLIC_APP_URL: "http://localhost:5803",
    NEXT_PUBLIC_APP_NAME: "Guidon Stripe Sandbox",
    // DATABASE_URL selects isolated local auth and direct PostgreSQL access.
    // Explicit empty values override any cloud values from developer .env files.
    NEXT_PUBLIC_SUPABASE_URL: "",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "",
    SUPABASE_SERVICE_ROLE_KEY: "",
  };
}

function run(command, args, env = process.env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, env, stdio: "inherit", shell: process.platform === "win32" });
    child.once("error", reject);
    child.once("exit", (code) => code === 0 ? resolve() : reject(new Error(`${command} exited with code ${code}`)));
  });
}

async function dbReady(databaseUrl) {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 1, connectionTimeoutMillis: 1000 });
  try {
    await pool.query("SELECT 1");
  } finally {
    await pool.end();
  }
}

async function waitForDb(databaseUrl) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    try { await dbReady(databaseUrl); return; } catch { await new Promise((resolve) => setTimeout(resolve, 1000)); }
  }
  throw new Error("Local PostgreSQL did not become ready. Start Docker Desktop and run `npm run stripe:sandbox:up` again.");
}

async function up(config, env) {
  await run("docker", ["volume", "create", "guidon_stripe_sandbox_db"], env);
  await run("docker", ["compose", "-p", "guidon-stripe-sandbox", "--env-file", ".env.stripe-sandbox.local", "-f", path.basename(composePath), "up", "-d", "stripe-sandbox-db"], env);
  await waitForDb(config.DATABASE_URL);
  console.log("Local sandbox database is ready at 127.0.0.1:55432 (isolated from Supabase/production).");
}

async function migrate(config, env) {
  await waitForDb(config.DATABASE_URL);
  await run(process.execPath, ["scripts/migrate.mjs"], env);
}

async function loadCatalogState() {
  try { return JSON.parse(await readFile(catalogPath, "utf8")); } catch { return { products: {}, prices: {} }; }
}

async function saveLocalEnvValue(name, value) {
  const contents = await readFile(configPath, "utf8");
  const pattern = new RegExp(`^${name}=.*$`, "m");
  const next = pattern.test(contents)
    ? contents.replace(pattern, `${name}=${value}`)
    : `${contents.trimEnd()}\n${name}=${value}\n`;
  await writeFile(configPath, next, "utf8");
}

async function seedCatalog(config) {
  await waitForDb(config.DATABASE_URL);
  const { default: Stripe } = await import("stripe");
  const stripe = new Stripe(config.STRIPE_SECRET_KEY);
  const state = await loadCatalogState();
  const planNames = { pro: "Pro", team: "Team", business: "Business" };
  const priceRows = [];

  for (const [plan, productName] of Object.entries(planNames)) {
    let product = state.products[plan] ? await stripe.products.retrieve(state.products[plan]).catch(() => null) : null;
    if (!product || product.deleted) {
      const matches = await stripe.products.search({
        query: `active:'true' AND metadata['guidon_sandbox_catalog']:'true' AND metadata['guidon_plan']:'${plan}'`,
        limit: 10,
      });
      if (matches.data.length > 1) throw new Error(`More than one sandbox test product matches plan ${plan}; clean up duplicates in Stripe test mode first.`);
      product = matches.data[0] ?? await stripe.products.create({
        name: productName,
        metadata: { guidon_sandbox_catalog: "true", guidon_plan: plan },
      }, { idempotencyKey: `guidon-sandbox-product-${plan}-v1` });
      state.products[plan] = product.id;
      await writeFile(catalogPath, `${JSON.stringify(state, null, 2)}\n`, "utf8");
    }

    for (const [interval, amount] of Object.entries(intervals[plan])) {
      const stateKey = `${plan}_${interval}`;
      let price = state.prices[stateKey] ? await stripe.prices.retrieve(state.prices[stateKey]).catch(() => null) : null;
      if (!price || !price.active) {
        const existing = await stripe.prices.list({ product: product.id, active: true, limit: 100 });
        price = existing.data.find((candidate) => candidate.currency === "eur" && candidate.unit_amount === amount && candidate.recurring?.interval === interval && candidate.recurring?.interval_count === 1);
      }
      if (!price) {
        price = await stripe.prices.create({
          product: product.id,
          currency: "eur",
          unit_amount: amount,
          recurring: { interval, interval_count: 1 },
          metadata: { guidon_sandbox_catalog: "true", guidon_plan: plan, guidon_interval: interval },
        }, { idempotencyKey: `guidon-sandbox-price-${plan}-${interval}-v1` });
      }
      state.prices[stateKey] = price.id;
      priceRows.push({ id: price.id, plan, interval, amount });
      await writeFile(catalogPath, `${JSON.stringify(state, null, 2)}\n`, "utf8");
    }
  }

  const portalFeatures = {
    invoice_history: { enabled: true },
    payment_method_update: { enabled: true },
    subscription_cancel: {
      enabled: true,
      mode: "at_period_end",
      cancellation_reason: { enabled: true, options: ["too_expensive", "missing_features", "unused", "other"] },
    },
    subscription_update: {
      enabled: true,
      default_allowed_updates: ["price", "promotion_code"],
      proration_behavior: "create_prorations",
      products: Object.entries(planNames).map(([plan]) => ({
        product: state.products[plan],
        prices: Object.entries(state.prices)
          .filter(([key]) => key.startsWith(`${plan}_`))
          .map(([, priceId]) => priceId),
      })),
    },
  };
  let portal = state.portalConfigurationId
    ? await stripe.billingPortal.configurations.retrieve(state.portalConfigurationId).catch(() => null)
    : null;
  if (portal) {
    portal = await stripe.billingPortal.configurations.update(portal.id, { features: portalFeatures });
  } else {
    const matches = await stripe.billingPortal.configurations.list({ limit: 100 });
    portal = matches.data.find((item) => item.metadata?.guidon_sandbox_catalog === "true") ?? null;
    portal = portal
      ? await stripe.billingPortal.configurations.update(portal.id, { features: portalFeatures })
      : await stripe.billingPortal.configurations.create({
          business_profile: { headline: "Guidon test subscriptions" },
          features: portalFeatures,
          metadata: { guidon_sandbox_catalog: "true" },
        }, { idempotencyKey: "guidon-sandbox-customer-portal-v1" });
  }
  state.portalConfigurationId = portal.id;
  await writeFile(catalogPath, `${JSON.stringify(state, null, 2)}\n`, "utf8");
  await saveLocalEnvValue("STRIPE_PORTAL_CONFIGURATION_ID", portal.id);

  const pool = new pg.Pool({ connectionString: config.DATABASE_URL, max: 1 });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("UPDATE public.plan_prices SET active = false WHERE plan_id = ANY($1::text[])", [["pro", "team", "business"]]);
    for (const row of priceRows) {
      await client.query(
        `INSERT INTO public.plan_prices (stripe_price_id, plan_id, billing_interval, amount_cents, active)
         VALUES ($1, $2, $3, $4, true)
         ON CONFLICT (stripe_price_id) DO UPDATE SET plan_id = EXCLUDED.plan_id,
           billing_interval = EXCLUDED.billing_interval, amount_cents = EXCLUDED.amount_cents, active = true`,
        [row.id, row.plan, row.interval, row.amount],
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
    await pool.end();
  }

  console.log(`Seeded ${priceRows.length} EUR test prices and a test-only Customer Portal configuration (${portal.id}). No Live products, prices, or portal settings were read or changed.`);
}

const command = process.argv[2] ?? "help";
if (command === "help" || command === "--help") {
  console.log("Stripe sandbox commands: setup, catalog, dev, down, check");
  process.exit(0);
}

try {
  const config = await loadConfig({ requirePortal: command === "dev" });
  const env = makeRuntimeEnv(config);
  if (command === "check") {
    console.log("Sandbox config is valid: Stripe test key format and isolated localhost database verified.");
  } else if (command === "setup") {
    await up(config, env);
    await migrate(config, env);
    console.log("Sandbox schema is migrated. Run `npm run stripe:sandbox:catalog` to add test-mode prices.");
  } else if (command === "catalog") {
    await seedCatalog(config);
  } else if (command === "dev") {
    await waitForDb(config.DATABASE_URL);
    await run("npm", ["run", "dev"], env);
  } else if (command === "down") {
    await run("docker", ["compose", "-p", "guidon-stripe-sandbox", "--env-file", ".env.stripe-sandbox.local", "-f", path.basename(composePath), "down"], env);
    console.log("Sandbox database stopped. Its local test data volume is preserved.");
  } else {
    throw new Error(`Unknown command: ${command}`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : "Stripe sandbox command failed.");
  process.exitCode = 1;
}
