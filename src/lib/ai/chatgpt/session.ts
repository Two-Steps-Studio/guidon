import "server-only";

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { isDesktopLocal } from "@/lib/desktop-sync/desktop";
import { API_URL, ChatGptPlanError, ISSUER, JWKS_URL, TOKEN_URL, authorizeUrl, grantsPlan, readCallback, readModels, refreshIsDead, type Attempt, type ChatGptModel } from "./chatgpt-core";

/**
 * The person's own ChatGPT sign-in on Guidon Desktop's local server. The
 * tokens live in one file in the app's data folder, readable only by this
 * computer's user: never in the database (which is copied and synced), never
 * in the browser, never on a Guidon server.
 */

const TIMEOUT_MS = 30_000;
const ATTEMPT_MS = 30 * 60_000;
/** Refresh this long before the hour is up, so a long answer doesn't outlive its token. */
const EARLY_MS = 5 * 60_000;
export const CALLBACK_PATH = "/auth/chatgpt/callback";

interface Tokens {
  access: string;
  refresh: string;
  id: string;
  expiresAt: number;
}

interface Saved {
  /** This computer, to OpenAI: made once, kept through sign-outs like the client id. */
  hostId: string;
  clientId?: string;
  /** The Guidon account that signed in - another one on this computer doesn't get to use it. */
  userId?: string;
  subject?: string;
  email?: string | null;
  model?: string;
  tokens?: Tokens;
}

interface TokenBody {
  access_token?: string;
  refresh_token?: string;
  id_token?: string;
  expires_in?: number;
  scope?: string;
}

// Pages, actions and routes are separate bundles with their own module state.
const shared = globalThis as typeof globalThis & {
  __guidonChatGpt?: { attempt?: Attempt & { userId: string; startedAt: number }; refreshing?: Promise<string> };
};
const memory = (shared.__guidonChatGpt ??= {});

const file = () => path.join(process.env.GUIDON_DATA_DIR ?? "", "chatgpt.json");

async function load(): Promise<Saved | null> {
  if (!isDesktopLocal() || !process.env.GUIDON_DATA_DIR) return null;
  try {
    return JSON.parse(await readFile(file(), "utf8")) as Saved;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function save(saved: Saved): Promise<void> {
  await mkdir(path.dirname(file()), { recursive: true });
  const next = `${file()}.${randomUUID()}`;
  await writeFile(next, JSON.stringify(saved), { mode: 0o600 });
  await rename(next, file());
}

const post = (url: string, fields: Record<string, string>) =>
  fetch(url, { method: "POST", body: new URLSearchParams(fields), signal: AbortSignal.timeout(TIMEOUT_MS) });

/** The address that signs this person in; the same one until it is used or half an hour old. */
export async function signInUrl(userId: string): Promise<string> {
  let saved = await load();
  if (!saved) await save((saved = { hostId: `urn:uuid:${randomUUID()}` }));
  if (memory.attempt?.userId !== userId || Date.now() - memory.attempt.startedAt > ATTEMPT_MS) {
    const verifier = randomBytes(64).toString("base64url");
    memory.attempt = {
      userId,
      startedAt: Date.now(),
      state: randomBytes(32).toString("base64url"),
      nonce: randomBytes(32).toString("base64url"),
      verifier,
      challenge: createHash("sha256").update(verifier).digest("base64url"),
      redirectUri: new URL(CALLBACK_PATH, process.env.APP_URL).toString(),
    };
  }
  return authorizeUrl(memory.attempt, saved.hostId, saved.clientId ? { clientId: saved.clientId, idToken: saved.tokens?.id } : undefined);
}

/** The browser came back: swap the code for tokens and keep them. */
export async function finishSignIn(params: URLSearchParams): Promise<{ error: "expired" | "denied" | "failed" | "no_plan"; userId?: undefined } | { error: null; userId: string }> {
  const attempt = memory.attempt;
  const saved = await load();
  if (!attempt || !saved || Date.now() - attempt.startedAt > ATTEMPT_MS) return { error: "expired" };
  const answer = readCallback(params, attempt.state, saved.clientId);
  // A callback with a foreign state must not cancel the real one.
  if ("error" in answer && answer.error === "expired") return answer;
  memory.attempt = undefined;
  if ("error" in answer) return answer;

  const response = await post(TOKEN_URL, { grant_type: "authorization_code", client_id: answer.clientId, code: answer.code, code_verifier: attempt.verifier, redirect_uri: attempt.redirectUri, resource: API_URL });
  const body = (await response.json().catch(() => ({}))) as TokenBody;
  if (!response.ok || !body.access_token || !body.refresh_token || !body.id_token) return { error: "failed" };
  const { payload } = await jwtVerify(body.id_token, createRemoteJWKSet(new URL(JWKS_URL)), { issuer: ISSUER, audience: answer.clientId });
  if (payload.nonce !== attempt.nonce || !payload.sub) return { error: "failed" };

  const identity: Saved = {
    hostId: saved.hostId,
    clientId: answer.clientId,
    userId: attempt.userId,
    subject: payload.sub,
    email: typeof payload.email === "string" ? payload.email : null,
    // Another account may not have the model picked before.
    model: payload.sub === saved.subject ? saved.model : undefined,
  };
  if (!grantsPlan(body.scope)) {
    await save(identity);
    return { error: "no_plan" };
  }
  await save({ ...identity, tokens: { access: body.access_token, refresh: body.refresh_token, id: body.id_token, expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000 } });
  return { error: null, userId: attempt.userId };
}

async function refresh(rejected: string | undefined): Promise<string> {
  const saved = await load();
  if (!saved?.tokens || !saved.clientId) throw new ChatGptPlanError("sign_in");
  if (saved.tokens.access !== rejected && saved.tokens.expiresAt - EARLY_MS > Date.now()) return saved.tokens.access;
  const response = await post(TOKEN_URL, { grant_type: "refresh_token", client_id: saved.clientId, refresh_token: saved.tokens.refresh, resource: API_URL });
  const body = (await response.json().catch(() => ({}))) as TokenBody;
  if (!response.ok || !body.access_token) {
    if (!refreshIsDead(body)) throw new Error(`chatgpt request failed: ${response.status}`);
    await save({ ...saved, tokens: undefined });
    throw new ChatGptPlanError("sign_in");
  }
  await save({
    ...saved,
    tokens: { access: body.access_token, refresh: body.refresh_token ?? saved.tokens.refresh, id: body.id_token ?? saved.tokens.id, expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000 },
  });
  return body.access_token;
}

/** One refresh at a time: each one replaces the refresh token. */
function refreshOnce(rejected?: string): Promise<string> {
  return (memory.refreshing ??= refresh(rejected).finally(() => {
    memory.refreshing = undefined;
  }));
}

/** A token that works now. `rejected`: a token OpenAI just refused. */
export async function accessToken(rejected?: string): Promise<string> {
  const token = await refreshOnce(rejected);
  // Joined a check that didn't know this token was refused: ask once more.
  return token === rejected ? refreshOnce(rejected) : token;
}

export interface ChatGptConnection {
  email: string | null;
  model: string | null;
}

/** This person's working connection on this computer, or null. */
export async function chatGptConnection(userId: string): Promise<ChatGptConnection | null> {
  const saved = await load();
  return saved?.tokens && saved.userId === userId ? { email: saved.email ?? null, model: saved.model ?? null } : null;
}

export async function chatGptModels(): Promise<ChatGptModel[]> {
  const response = await fetch(`${API_URL}/models`, { headers: { Authorization: `Bearer ${await accessToken()}` }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`chatgpt request failed: ${response.status}`);
  return readModels(await response.json());
}

export async function chooseModel(userId: string, model: string): Promise<void> {
  const saved = await load();
  if (saved?.userId === userId) await save({ ...saved, model });
}

/** Signs out here in any case; `revoked` says whether OpenAI confirmed it too. */
export async function signOut(userId: string): Promise<{ revoked: boolean }> {
  // A refresh finishing later would write the tokens back.
  await memory.refreshing?.catch(() => {});
  const saved = await load();
  if (!saved?.tokens || !saved.clientId || saved.userId !== userId) return { revoked: true };
  let revoked = false;
  try {
    const discovery = await fetch(`${ISSUER}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    const { revocation_endpoint: endpoint } = (await discovery.json()) as { revocation_endpoint?: string };
    if (endpoint && new URL(endpoint).origin === ISSUER) {
      revoked = (await post(endpoint, { token: saved.tokens.refresh, token_type_hint: "refresh_token", client_id: saved.clientId })).ok;
    }
  } catch {
    // Offline: the page says it was not confirmed.
  }
  await save({ ...saved, tokens: undefined });
  return { revoked };
}
