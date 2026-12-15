import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import {
  DESKTOP_CLOUD_STATE,
  OAUTH_STATE_TTL_SECONDS,
  codeChallengeFor,
  createCodeVerifier,
  signOAuthState,
} from "@/lib/auth/oauth-local-core";
import { DESKTOP_CALLBACK_PATH } from "@/lib/auth/mobile-login-core";
import { cloudServerUrl, isDesktopLocal } from "@/lib/desktop-sync/desktop";
import { CLOUD_LINK_COOKIE, CLOUD_LINK_PATH, localOrigin } from "./cloud-link";

/**
 * Guidon Desktop's local server, "Connect to Guidon Cloud", step 1: send the
 * window to the cloud's /auth/desktop-login with a PKCE challenge. The cloud
 * hands a one-time code back to /auth/cloud/callback on this computer.
 */
export async function GET() {
  const secret = process.env.AUTH_SECRET;
  if (!isDesktopLocal() || !secret) return new NextResponse("Not found", { status: 404 });

  const state = randomBytes(16).toString("base64url");
  const verifier = createCodeVerifier();
  const target = new URL(`${cloudServerUrl()}/auth/desktop-login`);
  target.search = new URLSearchParams({
    code_challenge: codeChallengeFor(verifier),
    code_challenge_method: "S256",
    state,
    redirect_uri: new URL(DESKTOP_CALLBACK_PATH, localOrigin()).toString(),
  }).toString();

  const response = NextResponse.redirect(target);
  response.cookies.set(
    CLOUD_LINK_COOKIE,
    signOAuthState(
      {
        provider: DESKTOP_CLOUD_STATE,
        state,
        verifier,
        redirect: "/desktop/cloud",
        exp: Math.floor(Date.now() / 1000) + OAUTH_STATE_TTL_SECONDS,
      },
      secret
    ),
    // Plain http on 127.0.0.1: the local server never has TLS.
    { httpOnly: true, sameSite: "lax", secure: false, path: CLOUD_LINK_PATH, maxAge: OAUTH_STATE_TTL_SECONDS }
  );
  return response;
}
