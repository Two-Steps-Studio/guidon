// "Sign in with ChatGPT" on Guidon Desktop: the real session, provider and
// core against a fake OpenAI (globalThis.fetch). No network, no account.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { register } from "node:module";
import os from "node:os";
import path from "node:path";
import { SignJWT, exportJWK, generateKeyPair } from "jose";

const root = new URL("../../src/", import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`
export async function resolve(specifier, context, next) {
  if (specifier === "@/lib/desktop-sync/desktop") return { url: "data:text/javascript,export const isDesktopLocal=()=>true", shortCircuit: true };
  if (specifier.startsWith("@/")) return next(${JSON.stringify(root)} + specifier.slice(2) + ".ts", context);
  if (context.parentURL?.includes("/src/lib/ai/") && specifier.startsWith(".") && !specifier.endsWith(".ts")) return next(specifier + ".ts", context);
  return next(specifier, context);
}`)}`, import.meta.url);

const dir = mkdtempSync(path.join(os.tmpdir(), "guidon-chatgpt-"));
Object.assign(process.env, { GUIDON_DATA_DIR: dir, APP_URL: "http://127.0.0.1:47803" });
const session = await import("../../src/lib/ai/chatgpt/session.ts");
const core = await import("../../src/lib/ai/chatgpt/chatgpt-core.ts");
const { ChatGptProvider } = await import("../../src/lib/ai/providers/chatgpt.ts");
const { safeChatFailure } = await import("../../src/lib/ai/chat-safety.ts");

const { publicKey, privateKey } = await generateKeyPair("RS256");
const other = await generateKeyPair("RS256");
const jwk = { ...(await exportJWK(publicKey)), kid: "k", alg: "RS256", use: "sig" };
const FULL = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
let ai = { scope: FULL, key: privateKey, nonce: null, answers: [], refreshes: 0, refreshError: null, revoked: [], requests: [], sub: "user-1" };
const sse = (...events) => new Response(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""));

const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = String(input.url ?? input);
  if (url === core.JWKS_URL) return Response.json({ keys: [jwk] });
  if (url === core.TOKEN_URL) {
    const form = init.body;
    assert.equal(form.get("resource"), core.API_URL);
    if (form.get("grant_type") === "refresh_token") {
      ai.refreshes++;
      await new Promise((resolve) => setTimeout(resolve, 10));
      if (ai.refreshError) return Response.json({ error: ai.refreshError }, { status: 400 });
      return Response.json({ access_token: `access-${ai.refreshes + 1}`, refresh_token: `refresh-${ai.refreshes + 1}`, expires_in: 3600 });
    }
    assert.equal(form.get("client_id"), "oaiapp_1");
    assert.equal(form.get("redirect_uri"), "http://127.0.0.1:47803/auth/chatgpt/callback");
    const id_token = await new SignJWT({ nonce: ai.nonce, email: "maya@example.test" }).setProtectedHeader({ alg: "RS256", kid: "k" }).setIssuer(core.ISSUER).setAudience("oaiapp_1").setSubject(ai.sub).setExpirationTime("1h").sign(ai.key);
    return Response.json({ access_token: "access-1", refresh_token: "refresh-1", id_token, expires_in: ai.expiresIn ?? 3600, scope: ai.scope });
  }
  if (url.endsWith("/.well-known/openid-configuration")) return Response.json({ revocation_endpoint: `${core.ISSUER}/revoke` });
  if (url === `${core.ISSUER}/revoke`) return ai.revoked.push(init.body.get("token")), new Response("");
  if (url === `${core.API_URL}/models`) return Response.json({ models: [{ slug: "big", display_name: "Big", visibility: "list" }, { slug: "hidden", visibility: "hide" }, { slug: "small", visibility: "list" }] });
  if (url === `${core.API_URL}/responses`) {
    ai.requests.push({ token: init.headers.authorization, body: JSON.parse(init.body) });
    return ai.answers.shift();
  }
  throw new Error(`Unexpected request: ${url}`);
};

async function signIn(change = {}, callback = {}) {
  ai = { ...ai, scope: FULL, key: privateKey, expiresIn: 3600, ...change };
  const url = new URL(await session.signInUrl("maya"));
  ai.nonce = change.nonce ?? url.searchParams.get("nonce");
  return { url, result: await session.finishSignIn(new URLSearchParams({ state: url.searchParams.get("state"), code: "c", client_id: "oaiapp_1", ...callback })) };
}
const stored = () => JSON.parse(readFileSync(path.join(dir, "chatgpt.json"), "utf8"));
const provider = new ChatGptProvider("big", session.accessToken);
const ask = () => provider.complete({ system: "Be brief", messages: [{ role: "user", content: "Hi" }], maxTokens: 50, temperature: 1 });
const said = (text) => sse({ type: "response.output_item.done", item: { type: "message", content: [{ type: "output_text", text }] } }, { type: "response.completed", response: {} });

try {
  // Sign-in: the first asks for a new client, a forged or refused callback connects nothing.
  assert.equal(await session.signInUrl("maya"), await session.signInUrl("maya"), "one attempt until it is used");
  assert.equal((await signIn({}, { state: "forged" })).result.error, "expired");
  assert.equal((await signIn({}, { error: "access_denied" })).result.error, "denied");
  assert.equal((await signIn({ nonce: "other" })).result.error, "failed");
  await assert.rejects(signIn({ key: other.privateKey }), "an ID token OpenAI did not sign");
  assert.equal(await session.chatGptConnection("maya"), null);
  assert.equal((await signIn({ scope: "openid email" })).result.error, "no_plan");
  assert.equal(await session.chatGptConnection("maya"), null, "no plan permission, no use of it");
  rmSync(path.join(dir, "chatgpt.json"));

  const first = await signIn();
  assert.deepEqual(first.result, { error: null, userId: "maya" });
  const asked = Object.fromEntries(first.url.searchParams);
  assert.deepEqual([asked.client_id, asked.agent_name_hint, asked.scope, asked.code_challenge_method], ["dynamic_agent_client", "Guidon", FULL, "S256"]);
  assert.match(asked.ext_agent_host_id, /^urn:uuid:/);
  assert.equal(await session.chatGptConnection("someone-else"), null, "only the person who signed in");
  assert.equal(statSync(path.join(dir, "chatgpt.json")).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(dir), ["chatgpt.json"]);
  assert.deepEqual((await session.chatGptModels()).map((model) => model.name), ["Big", "small"]);
  await session.chooseModel("maya", "big");
  assert.deepEqual(await session.chatGptConnection("maya"), { email: "maya@example.test", model: "big" });

  // Requests: what plan usage requires and refuses, tools both ways.
  ai.answers = [said("Hello")];
  assert.equal((await ask()).text, "Hello");
  assert.deepEqual(ai.requests.at(-1), { token: "Bearer access-1", body: { model: "big", store: false, stream: true, instructions: "Be brief", input: [{ role: "user", content: "Hi" }] } });
  ai.answers = [sse({ type: "response.output_item.done", item: { type: "function_call", call_id: "c1", name: "create_task", arguments: '{"title":"Jump"}' } }, { type: "response.completed" })];
  const tool = await provider.complete({ messages: [{ role: "system", content: "s" }, { role: "assistant", content: "", tool_calls: [{ id: "a", name: "x", args: {} }] }, { role: "tool", tool_call_id: "a", content: "ok" }], tools: [{ name: "create_task", description: "d", input_schema: { type: "object" } }] });
  assert.deepEqual([tool.stop_reason, tool.tool_calls], ["tool_use", [{ id: "c1", name: "create_task", args: { title: "Jump" } }]]);
  assert.deepEqual(ai.requests.at(-1).body.input, [{ role: "developer", content: "s" }, { type: "function_call", call_id: "a", name: "x", arguments: "{}" }, { type: "function_call_output", call_id: "a", output: "ok" }]);

  // A refused token is refreshed once, however many ask at the same time.
  ai.answers = [new Response("{}", { status: 401 }), new Response("{}", { status: 401 }), said("a"), said("b")];
  assert.deepEqual((await Promise.all([ask(), ask()])).map((answer) => answer.text).sort(), ["a", "b"]);
  assert.equal(ai.refreshes, 1);
  assert.equal(stored().tokens.refresh, "refresh-2", "the refresh token is replaced");

  assert.deepEqual(await Promise.all([session.accessToken(), session.accessToken("access-2")]), ["access-2", "access-3"], "a refused token is never handed out again");
  await session.accessToken("access-3");

  // Failures: what the person can do, never a half answer.
  const failing = async (answer) => { ai.answers = [answer]; return safeChatFailure(await ask().then(() => assert.fail("should fail"), (error) => error)).code; };
  assert.equal(await failing(Response.json({ error: { code: "subscription_sharing_usage_limit_exceeded" } }, { status: 429 })), "chatgpt_limit");
  assert.equal(await failing(sse({ type: "response.output_text.delta", delta: "Hel" }, { type: "response.failed", response: { error: { code: "subscription_sharing_usage_limit_exceeded" } } })), "chatgpt_limit");
  assert.equal(await failing(Response.json({ error: { code: "subscription_sharing_user_not_eligible" } }, { status: 403 })), "chatgpt_not_eligible");
  assert.equal(await failing(sse({ type: "response.output_text.delta", delta: "Hel" })), "ai_unavailable");
  assert.equal(await failing(new Response("SECRET", { status: 503 })), "ai_unavailable");

  // Signing in again names the known install; signing out tells OpenAI and keeps it.
  assert.deepEqual(await session.signOut("someone-else"), { revoked: true });
  assert.ok(await session.chatGptConnection("maya"));
  const refreshing = session.accessToken("access-4");
  assert.deepEqual(await session.signOut("maya"), { revoked: true }, "a refresh under way does not undo it");
  await refreshing;
  assert.deepEqual([ai.revoked, stored().clientId, stored().tokens], [["refresh-5"], "oaiapp_1", undefined]);
  const again = await signIn({ expiresIn: 60 });
  assert.deepEqual([again.url.searchParams.get("client_id"), again.url.searchParams.get("ext_agent_host_id"), again.url.searchParams.has("agent_name_hint")], ["oaiapp_1", asked.ext_agent_host_id, false]);
  assert.equal((await session.chatGptConnection("maya")).model, "big", "the same account keeps its model");

  // A temporary refresh failure keeps the sign-in, a dead one ends it.
  ai.refreshError = "temporarily_unavailable";
  await assert.rejects(ask(), /request failed: 400/);
  assert.ok(await session.chatGptConnection("maya"));
  ai.refreshError = "refresh_token_reused";
  assert.equal(safeChatFailure(await ask().catch((error) => error)).code, "chatgpt_sign_in");
  assert.equal(await session.chatGptConnection("maya"), null);
} finally {
  globalThis.fetch = originalFetch;
  rmSync(dir, { recursive: true, force: true });
}
console.log("pass ChatGPT plan: sign-in, refusals, tokens on disk, one refresh at a time, requests, tools, limits, sign-out");
