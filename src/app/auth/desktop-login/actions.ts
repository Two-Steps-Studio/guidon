"use server";

import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/data/current-user";
import { createMobileAuthCode } from "@/lib/auth/mobile-login";
import { desktopCallback, isValidCodeChallenge, mobileRedirect } from "@/lib/auth/mobile-login-core";

/**
 * "Allow" on /auth/desktop-login: a one-time code for the signed-in browser
 * session, handed back to Guidon Desktop's local server on this computer.
 * Worthless without the PKCE verifier the desktop kept - see
 * lib/auth/mobile-login.ts.
 */
export async function authorizeDesktopLogin(codeChallenge: string, state: string, redirectUri: string): Promise<void> {
  const callback = desktopCallback(redirectUri);
  if (!isValidCodeChallenge(codeChallenge) || !state || state.length > 200 || !callback) {
    throw new Error("Invalid desktop sign-in request.");
  }
  const user = await getCurrentUser();
  const code = await createMobileAuthCode(user.id, codeChallenge, "desktop");
  redirect(mobileRedirect(code, state, callback));
}
