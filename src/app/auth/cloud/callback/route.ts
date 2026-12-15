import { NextResponse, type NextRequest } from "next/server";
import { DESKTOP_CLOUD_STATE, verifyOAuthState } from "@/lib/auth/oauth-local-core";
import { createLocalSession, getLocalSessionUserId } from "@/lib/auth/local-auth";
import { cloudServerUrl, isDesktopLocal, linkCloudAccount, pullAll } from "@/lib/desktop-sync/desktop";
import { CLOUD_LINK_COOKIE, CLOUD_LINK_PATH, localOrigin } from "../cloud-link";

interface TokenBody {
  api_key?: string;
  error?: string;
}
interface MeBody {
  user?: { id: string; email: string | null; name: string | null } | null;
}

/**
 * "Connect to Guidon Cloud", step 2: swap the cloud's one-time code (plus the
 * verifier only this computer has) for a Guidon Desktop key, link the local
 * account to that cloud account and sign in as it.
 */
export async function GET(request: NextRequest) {
  const secret = process.env.AUTH_SECRET;
  if (!isDesktopLocal() || !secret) return new NextResponse("Not found", { status: 404 });

  const back = (error?: string) => {
    const url = new URL("/desktop/cloud", localOrigin());
    if (error) url.searchParams.set("error", error);
    const response = NextResponse.redirect(url);
    response.cookies.delete({ name: CLOUD_LINK_COOKIE, path: CLOUD_LINK_PATH });
    return response;
  };

  const saved = verifyOAuthState(request.cookies.get(CLOUD_LINK_COOKIE)?.value, secret);
  const code = request.nextUrl.searchParams.get("code");
  if (saved?.provider !== DESKTOP_CLOUD_STATE || !code || request.nextUrl.searchParams.get("state") !== saved.state) {
    return back("link_expired");
  }

  const server = cloudServerUrl();
  let apiKey: string;
  let user: NonNullable<MeBody["user"]>;
  try {
    const tokenResponse = await fetch(`${server}/api/v1/auth/mobile/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, code_verifier: saved.verifier }),
      signal: AbortSignal.timeout(30_000),
    });
    const token = (await tokenResponse.json()) as TokenBody;
    if (!tokenResponse.ok || !token.api_key) return back("link_failed");

    const meResponse = await fetch(`${server}/api/v1/me`, {
      headers: { Authorization: `Bearer ${token.api_key}` },
      signal: AbortSignal.timeout(30_000),
    });
    const me = meResponse.ok ? ((await meResponse.json()) as MeBody).user : null;
    if (!me) return back("link_failed");
    apiKey = token.api_key;
    user = me;
  } catch {
    return back("offline");
  }
  await linkCloudAccount(
    { server_url: server, user_id: user.id, api_key: apiKey, email: user.email, name: user.name },
    await getLocalSessionUserId()
  );
  await createLocalSession(user.id);
  void pullAll();
  return back();
}
