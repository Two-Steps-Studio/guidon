import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/auth-helpers";
import { dataClient } from "@/lib/data-client";
import { isValidUuid } from "@/lib/api/validate-id";
import { liveAgents, type ClaimRow, type PresenceRow } from "@/lib/work/agent-presence-core";

const headers = { "Cache-Control": "private, no-store" };

/** Agents at work in the project now, polled by its open pages (agent-presence.tsx). RLS hides other projects' rows. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth();
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404, headers });

  const db = dataClient(auth.userId);
  const [presence, claims] = await Promise.all([
    db.from<PresenceRow>("agent_presence").select("key_id, task_id, label, activity, seen_at, wrote_at").eq("project_id", id).limit(50),
    db.from<ClaimRow>("task_claims").select("task_id, holder_key_id, holder_label, expires_at").eq("project_id", id).limit(50),
  ]);
  if (presence.error || claims.error) return NextResponse.json({ error: "Agents unavailable" }, { status: 503, headers });

  const wrote = presence.data.flatMap((row) => (row.wrote_at ? [new Date(row.wrote_at).getTime()] : []));
  return NextResponse.json({ agents: liveAgents(presence.data, claims.data, Date.now()), wroteAt: wrote.length ? Math.max(...wrote) : 0 }, { headers });
}
