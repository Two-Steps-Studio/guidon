import "server-only";

import type { AICompletionInput, AICompletionResult, AIProvider } from "../provider";
import { completionSignal } from "../provider";
import { captureAIGeneration } from "../posthog-ai";
import { API_URL, ChatGptPlanError, errorCode, planFailure, readStream, responsesBody } from "../chatgpt/chatgpt-core";

/** The person's own ChatGPT plan (chatgpt/session.ts), through the Responses API. */
export class ChatGptProvider implements AIProvider {
  readonly name = "chatgpt" as const;
  readonly model: string;
  private readonly token: (rejected?: string) => Promise<string>;

  constructor(model: string, token: (rejected?: string) => Promise<string>) {
    this.model = model;
    this.token = token;
  }

  async complete(input: AICompletionInput): Promise<AICompletionResult> {
    const startedAt = Date.now();
    const body = JSON.stringify(responsesBody(this.model, input));
    const signal = completionSignal(input);
    const send = (token: string) =>
      fetch(`${API_URL}/responses`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body, signal });

    const token = await this.token();
    let response = await send(token);
    if (response.status === 401) response = await send(await this.token(token));
    if (!response.ok) throw failure(response.status, errorCode(await response.json().catch(() => null)));

    const answer = readStream(await response.text());
    if ("failed" in answer) throw failure(502, answer.failed);
    const result = { ...answer, model: this.model, provider: this.name };
    await captureAIGeneration(input, result, (Date.now() - startedAt) / 1000);
    return result;
  }
}

function failure(status: number, code: string | null): Error {
  const reason = planFailure(status, code);
  return reason ? new ChatGptPlanError(reason) : new Error(`chatgpt request failed: ${status}`);
}
