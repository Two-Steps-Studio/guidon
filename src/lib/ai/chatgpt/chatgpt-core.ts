import type { AICompletionInput, AICompletionResult, AIMessage } from "../provider";

/**
 * "Sign in with ChatGPT" with plan usage, for apps that run on the user's own
 * computer (developers.openai.com/siwc/token-sharing-open-source): the OAuth
 * requests, the Responses API's shapes and its errors. Pure, no I/O -
 * tests/ai/chatgpt.test.mjs runs it directly; session.ts does the talking.
 */

export const ISSUER = "https://auth.openai.com";
export const AUTHORIZE_URL = `${ISSUER}/api/accounts/authorize`;
export const TOKEN_URL = `${ISSUER}/api/accounts/oauth/token`;
export const JWKS_URL = `${ISSUER}/.well-known/jwks.json`;
export const API_URL = "https://api.openai.com/v1";
export const USAGE_URL = "https://chatgpt.com/settings/usage";
/** Stands in for a client id until the first sign-in returns this install's own. */
export const NEW_CLIENT = "dynamic_agent_client";
const PLAN_SCOPE = "chatgpt.tokens.use.direct";
const SCOPES = `openid profile email offline_access resource.invoke ${PLAN_SCOPE}`;
const APP_NAME = "Guidon";

export interface Attempt {
  state: string;
  nonce: string;
  verifier: string;
  challenge: string;
  redirectUri: string;
}

/** Where the browser goes. A known install sends its own client id and, when it has one, the last ID token. */
export function authorizeUrl(attempt: Attempt, hostId: string, known?: { clientId: string; idToken?: string }): string {
  return `${AUTHORIZE_URL}?${new URLSearchParams({
    client_id: known?.clientId ?? NEW_CLIENT,
    ...(known ? {} : { agent_name_hint: APP_NAME }),
    ...(known?.idToken ? { id_token_hint: known.idToken } : {}),
    ext_agent_host_id: hostId,
    response_type: "code",
    redirect_uri: attempt.redirectUri,
    scope: SCOPES,
    resource: API_URL,
    state: attempt.state,
    nonce: attempt.nonce,
    code_challenge_method: "S256",
    code_challenge: attempt.challenge,
  })}`;
}

/** The answer in the browser's callback. A client id other than the one asked for is refused. */
export function readCallback(params: URLSearchParams, state: string, knownClientId?: string): { code: string; clientId: string } | { error: "expired" | "denied" | "failed" } {
  if (params.get("state") !== state) return { error: "expired" };
  if (params.get("error")) return { error: params.get("error") === "access_denied" ? "denied" : "failed" };
  const code = params.get("code");
  const issued = params.get("client_id");
  if (knownClientId && issued && issued !== knownClientId) return { error: "failed" };
  const clientId = knownClientId ?? issued;
  return code && clientId && clientId !== NEW_CLIENT ? { code, clientId } : { error: "failed" };
}

export const grantsPlan = (scope: string | undefined) => (scope ?? "").split(" ").includes(PLAN_SCOPE);

/** Errors after which only signing in again helps. */
const DEAD_REFRESH = new Set(["invalid_grant", "invalid_refresh_token", "token_expired", "refresh_token_expired", "refresh_token_invalidated", "refresh_token_reused"]);

/** The code in an error body, whichever of OpenAI's shapes it has. */
export function errorCode(body: unknown): string | null {
  const error = (body as { error?: unknown } | null)?.error;
  if (typeof error === "string") return error;
  const code = (error as { code?: unknown } | null | undefined)?.code;
  return typeof code === "string" ? code : null;
}
export const refreshIsDead = (body: unknown) => DEAD_REFRESH.has(errorCode(body) ?? "");

export type PlanFailure = "sign_in" | "limit" | "not_eligible";

/** What the person has to do, or null for a failure that is just a failure. */
export function planFailure(status: number, code: string | null): PlanFailure | null {
  if (code === "subscription_sharing_usage_limit_exceeded") return "limit";
  if (code === "subscription_sharing_user_not_eligible") return "not_eligible";
  if (code === "subscription_sharing_invalid_user" || (status === 401 && !code)) return "sign_in";
  return null;
}

/** Thrown to the AI features; chat-safety.ts turns `reason` into words. */
export class ChatGptPlanError extends Error {
  readonly reason: PlanFailure;
  constructor(reason: PlanFailure) {
    super(`chatgpt request failed: ${reason}`);
    this.name = "ChatGptPlanError";
    this.reason = reason;
  }
}

export interface ChatGptModel {
  slug: string;
  name: string;
}

/** The models this account may pick, in OpenAI's order. */
export function readModels(body: unknown): ChatGptModel[] {
  const models = (body as { models?: unknown } | null)?.models;
  if (!Array.isArray(models)) return [];
  return models.flatMap((model: { slug?: unknown; display_name?: unknown; visibility?: unknown } | null) =>
    model?.visibility === "list" && typeof model.slug === "string" ? [{ slug: model.slug, name: typeof model.display_name === "string" ? model.display_name : model.slug }] : []
  );
}

// ------------------------------------------------------------ Responses API

function toInput(messages: AIMessage[]): Record<string, unknown>[] {
  return messages.flatMap((message): Record<string, unknown>[] => {
    if (message.role === "tool") return [{ type: "function_call_output", call_id: message.tool_call_id ?? "", output: message.content }];
    const calls = (message.tool_calls ?? []).map((call) => ({ type: "function_call", call_id: call.id, name: call.name, arguments: JSON.stringify(call.args ?? {}) }));
    // Plan usage refuses the system role.
    const said = message.content ? [{ role: message.role === "system" ? "developer" : message.role, content: message.content }] : [];
    return [...said, ...calls];
  });
}

/** The request body. Plan usage requires store: false and stream: true, and refuses token limits and temperature. */
export function responsesBody(model: string, input: AICompletionInput): Record<string, unknown> {
  return {
    model,
    store: false,
    stream: true,
    ...(input.system ? { instructions: input.system } : {}),
    input: toInput(input.messages),
    ...(input.tools?.length
      ? { tools: input.tools.map((tool) => ({ type: "function", name: tool.name, description: tool.description, parameters: tool.input_schema, strict: false })) }
      : {}),
  };
}

interface OutputItem {
  type?: string;
  content?: { type?: string; text?: string }[];
  call_id?: string;
  name?: string;
  arguments?: string;
}

function parseArguments(raw: string | undefined): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** A finished event stream as one answer. Only `response.completed` counts as success; anything else is `{ failed }`. */
export function readStream(text: string): Pick<AICompletionResult, "text" | "tool_calls" | "stop_reason"> | { failed: string | null } {
  const items: OutputItem[] = [];
  let completed = false;
  for (const block of text.split(/\r?\n\r?\n/)) {
    const data = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .join("\n");
    if (!data || data === "[DONE]") continue;
    let event: { type?: string; item?: OutputItem; code?: string; response?: { error?: unknown } };
    try {
      event = JSON.parse(data);
    } catch {
      return { failed: null };
    }
    if (event.type === "response.output_item.done" && event.item) items.push(event.item);
    if (event.type === "response.completed") completed = true;
    if (event.type === "error") return { failed: event.code ?? errorCode(event) };
    if (event.type === "response.failed" || event.type === "response.incomplete") return { failed: errorCode(event.response) };
  }
  if (!completed) return { failed: null };
  const calls = items.filter((item) => item.type === "function_call" && item.call_id && item.name);
  return {
    text: items.flatMap((item) => (item.type === "message" ? (item.content ?? []) : [])).map((part) => (part.type === "output_text" ? (part.text ?? "") : "")).join(""),
    tool_calls: calls.length ? calls.map((item) => ({ id: item.call_id as string, name: item.name as string, args: parseArguments(item.arguments) })) : undefined,
    stop_reason: calls.length ? "tool_use" : "stop",
  };
}
