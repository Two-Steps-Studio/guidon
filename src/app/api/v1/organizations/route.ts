import { NextRequest, NextResponse } from "next/server";
import { guardApiRequest, isGuardError } from "@/lib/api/route-guard";
import { apiDataClient } from "@/lib/api/api-data-client";
import { apiRoute } from "@/lib/api/api-route";

/** The organizations the key's user belongs to, with their role (`tasks:read`). A key bound to one project can't list them. */
async function handleGET(request: NextRequest) {
  const guard = await guardApiRequest(request, "tasks:read");
  if (isGuardError(guard)) return guard;

  const db = apiDataClient(guard.userId);
  const { data: memberships, error } = await db
    .from<{ organization_id: string; role: string }>("organization_members")
    .select("organization_id, role")
    .eq("user_id", guard.userId)
    .limit(200);
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  if (memberships.length === 0) return NextResponse.json({ organizations: [] });

  const { data: organizations } = await db
    .from<{ id: string; name: string; description: string | null }>("organizations")
    .select("id, name, description")
    .in("id", memberships.map((row) => row.organization_id))
    .order("name", { ascending: true });
  return NextResponse.json({
    organizations: organizations.map((organization) => ({ ...organization, role: memberships.find((row) => row.organization_id === organization.id)?.role })),
  });
}

export const GET = apiRoute(handleGET);
