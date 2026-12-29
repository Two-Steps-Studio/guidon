import "server-only";

import { serviceDataClient } from "@/lib/data-client";
import { invitationTokenHash, isWellFormedInvitationToken } from "@/lib/invitations";

export interface InvitationPreview {
  status: string;
  email: string;
  role: string;
  target_name: string | null;
  inviter_name: string | null;
  expires_at: string | Date;
}

/**
 * What an invitation link is for, before anyone has signed in. Service
 * client: there is no user for RLS to check yet, and the unguessable token
 * is the permission - its holder sees the same as public.invitation_preview
 * shows any signed-in account. Accepting still needs the invited account.
 */
export async function getInvitationByToken(token: string): Promise<InvitationPreview | null> {
  if (!isWellFormedInvitationToken(token)) return null;
  const db = serviceDataClient();
  const { data: row } = await db
    .from<Pick<InvitationPreview, "status" | "email" | "role" | "expires_at"> & Record<"organization_id" | "project_id" | "invited_by", string | null>>("invitations")
    .select("status, email, role, expires_at, organization_id, project_id, invited_by")
    .eq("token_hash", invitationTokenHash(token))
    .maybeSingle();
  if (!row) return null;
  const [target, inviter] = await Promise.all([
    db.from<{ name: string }>(row.organization_id ? "organizations" : "projects").select("name").eq("id", row.organization_id ?? row.project_id).maybeSingle(),
    row.invited_by ? db.from<{ full_name: string | null; email: string | null }>("profiles").select("full_name, email").eq("id", row.invited_by).maybeSingle() : null,
  ]);
  return {
    status: row.status === "pending" && new Date(row.expires_at) <= new Date() ? "expired" : row.status,
    email: row.email,
    role: row.role,
    target_name: target.data?.name ?? null,
    inviter_name: inviter?.data?.full_name || inviter?.data?.email || null,
    expires_at: row.expires_at,
  };
}

/** The open invitation a sign-in or sign-up page was opened from (?redirect=/invite/<token>). */
export async function getInvitationFromRedirect(redirect: string | string[] | undefined): Promise<{ email: string; name: string } | null> {
  const token = typeof redirect === "string" ? /^\/invite\/([^/?#]+)$/.exec(redirect)?.[1] : undefined;
  const invitation = token ? await getInvitationByToken(token) : null;
  return invitation?.status === "pending" ? { email: invitation.email, name: invitation.target_name ?? "" } : null;
}
