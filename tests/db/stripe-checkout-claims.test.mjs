import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { test } from "node:test";

const db = new PGlite();
const sql = async path => (await readFile(new URL(path, import.meta.url), "utf8")).replace(/CREATE EXTENSION IF NOT EXISTS pgcrypto;/g, "SELECT 1;");
await db.exec(await sql("../../src/db/bootstrap/000_auth_compat.sql"));
for (const file of (await readdir(new URL("../../src/db/migrations/", import.meta.url))).filter(name => /^\d{3}_.*\.sql$/.test(name)).sort()) {
  await db.exec(await sql(`../../src/db/migrations/${file}`));
}
const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const USER = "33333333-3333-4333-8333-333333333333";
await db.query("INSERT INTO auth.users(id,email) VALUES ($1,'billing@example.test')", [USER]);
await db.exec("BEGIN");
await db.query("SELECT set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: USER, role: "authenticated" })]);
await db.exec("SET LOCAL ROLE authenticated");
await db.query("INSERT INTO public.organizations(id,name,slug) VALUES ($1,'Billing A','billing-a'),($2,'Billing B','billing-b')", [ORG_A, ORG_B]);
await db.exec("COMMIT; SET ROLE service_role; SELECT set_config('request.jwt.claims','{\"role\":\"service_role\"}',false)");
const claim = async (org, token, minutes = 20) => (await db.query(
  "SELECT public.platform_stripe_claim_checkout($1,$2,now()+($3::text || ' minutes')::interval) AS ok",
  [org, token, minutes],
)).rows[0].ok;

await test("checkout claims serialize attempts per organization and allow independent organizations", async () => {
  assert.equal(await claim(ORG_A, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"), true);
  assert.equal(await claim(ORG_A, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"), false);
  assert.equal(await claim(ORG_B, "cccccccc-cccc-4ccc-8ccc-cccccccccccc"), true);
});

await test("only the matching token or bound Checkout Session releases its claim", async () => {
  assert.equal((await db.query("SELECT public.platform_stripe_bind_checkout($1,$2,'cs_live_GuidonSession123') AS ok", [ORG_A, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"])).rows[0].ok, false);
  assert.equal((await db.query("SELECT public.platform_stripe_bind_checkout($1,$2,'cs_live_GuidonSession123') AS ok", [ORG_A, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"])).rows[0].ok, true);
  assert.equal((await db.query("SELECT public.platform_stripe_release_checkout_session('cs_live_OtherSession123') AS ok")).rows[0].ok, false);
  assert.equal((await db.query("SELECT public.platform_stripe_release_checkout_session('cs_live_GuidonSession123') AS ok")).rows[0].ok, true);
  assert.equal(await claim(ORG_A, "dddddddd-dddd-4ddd-8ddd-dddddddddddd"), true);
});

await test("expired claims can be replaced; invalid long-lived locks are rejected", async () => {
  await db.query("UPDATE public.stripe_checkout_claims SET expires_at=now()-interval '1 second' WHERE organization_id=$1", [ORG_A]);
  assert.equal(await claim(ORG_A, "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"), true);
  await assert.rejects(db.query("SELECT public.platform_stripe_claim_checkout($1,$2,now()+interval '2 hours')", [ORG_B, "ffffffff-ffff-4fff-8fff-ffffffffffff"]), /Invalid Stripe checkout claim expiry/);
});

await test("untrusted application roles cannot inspect claims or execute claim functions", async () => {
  await db.exec("RESET ROLE; SET ROLE authenticated");
  await assert.rejects(db.query("SELECT * FROM public.stripe_checkout_claims"), /permission denied/);
  await assert.rejects(db.query("SELECT public.platform_stripe_claim_checkout($1,$2,now()+interval '10 minutes')", [ORG_B, "12121212-1212-4121-8121-121212121212"]), /permission denied/);
});

await db.close();
