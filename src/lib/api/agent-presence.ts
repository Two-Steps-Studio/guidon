import "server-only";

import { after } from "next/server";
import { serviceDataClient } from "@/lib/data-client";
import { presenceTarget } from "@/lib/work/agent-presence-core";
import type { ApiKeyIdentity } from "./api-key-auth";

/** The same agent doing the same thing on the same task is written at most this often. */
const REPEAT_MS = 15_000;
const lastWritten = new Map<string, { target: string; at: number }>();

/** Messages waiting for a key in the project of its last call, as counted then. */
export type WaitingMessages = { projectId: string; unread: number };
const waiting = new Map<string, WaitingMessages>();

/**
 * What the key's previous call found. One call late on purpose: the count
 * comes with the presence write after a response, so it costs no request any
 * time - an agent makes several calls per task anyway.
 */
export function waitingMessages(apiKeyId: string): WaitingMessages | null {
  return waiting.get(apiKeyId) ?? null;
}

/**
 * Notes where the agent behind a successful call is (migration 128), after
 * the response is sent. Best-effort: a missing table or a failed write only
 * means no cursor. Editor plugins and the mobile app are people, and a
 * reports-only key is a game build - neither is an agent.
 */
export function recordAgentPresence(identity: ApiKeyIdentity, method: string, pathname: string): void {
  if (identity.humanClient || identity.scopes.every((scope) => scope === "reports:write")) return;
  const target = presenceTarget(method, pathname);
  if (!target) return;

  const now = Date.now();
  const signature = `${target.taskId ?? target.projectId}:${target.activity}`;
  const last = lastWritten.get(identity.apiKeyId);
  // A write always counts: it is what tells an open board to refresh.
  if (target.activity === "reading" && last?.target === signature && now - last.at < REPEAT_MS) return;
  if (lastWritten.size > 5000) {
    lastWritten.clear();
    waiting.clear();
  }
  lastWritten.set(identity.apiKeyId, { target: signature, at: now });

  after(async () => {
    try {
      // Service role: nobody else may write presence; the call itself was already authorized.
      const { data, error } = await serviceDataClient().rpcRows<{ project_id: string; unread: number }>("touch_agent_presence", {
        p_key_id: identity.apiKeyId,
        p_label: identity.botLabel ?? identity.keyName,
        p_activity: target.activity,
        p_task_id: target.taskId,
        p_project_id: target.projectId,
      });
      if (error) console.error("[api] agent presence not stored:", error.message);
      else if (data[0]?.unread) waiting.set(identity.apiKeyId, { projectId: data[0].project_id, unread: data[0].unread });
      else waiting.delete(identity.apiKeyId);
    } catch (error) {
      console.error("[api] agent presence not stored:", error);
    }
  });
}
