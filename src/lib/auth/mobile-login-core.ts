import { createHash, randomBytes } from "node:crypto";

/**
 * Mobile app sign-in (migration 068) - the parts with no I/O, tested in
 * tests/auth/mobile-login.test.mjs. mobile-login.ts stores and redeems.
 */

/** The only place a code is ever sent: the app's own scheme. */
export const MOBILE_REDIRECT_URI = "guidon://auth";
export const MOBILE_CODE_TTL_MS = 5 * 60 * 1000;
export const MOBILE_KEY_NAME = "Mobile App";
export const MOBILE_KEY_SCOPES = [
  "tasks:read",
  "tasks:write",
  "tasks:status",
  "comments:write",
  "project:read",
  "project:write",
] as const;

/**
 * Guidon Desktop signs in the same way (migration 126), back to its local
 * server's callback on this computer: the key syncs a project both ways, so it
 * gets every scope a person's own client can use - not reports:write (a game
 * build's key) and never the mobile app's name, so it can't delete the account.
 */
export const DESKTOP_KEY_NAME = "Guidon Desktop";
export const DESKTOP_KEY_SCOPES = [
  "tasks:read",
  "tasks:write",
  "tasks:status",
  "comments:write",
  "attempts:write",
  "project:read",
  "project:write",
] as const;
export type LoginClient = "mobile" | "desktop";
/** The only path a desktop code is sent to (src/app/auth/cloud/callback). */
export const DESKTOP_CALLBACK_PATH = "/auth/cloud/callback";

/**
 * Where a desktop code may go: the desktop's own local server, which listens
 * on 127.0.0.1 only (desktop/local-server/launch.mjs) - plain http, any port,
 * this exact path, nothing else in the URL. Returns the normalized URL or null.
 */
export function desktopCallback(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 200) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const plain = !url.username && !url.password && !url.search && !url.hash;
  const ok = url.protocol === "http:" && url.hostname === "127.0.0.1" && url.pathname === DESKTOP_CALLBACK_PATH && plain;
  return ok ? url.toString() : null;
}

/** The key a redeemed code becomes, by the app that asked for it. */
export function keyFor(client: LoginClient): { name: string; scopes: readonly string[] } {
  return client === "desktop"
    ? { name: DESKTOP_KEY_NAME, scopes: DESKTOP_KEY_SCOPES }
    : { name: MOBILE_KEY_NAME, scopes: MOBILE_KEY_SCOPES };
}

/**
 * The mobile app's own key: the only API credential that may delete the
 * account (DELETE /api/v1/account). human_client is set by the server alone,
 * and the full app scope set rules out the other human_client keys - the
 * Discord bot's and the editor plugins' task-only keys - even if one were
 * given the app's name, so a leaked narrow key can't erase the account.
 */
export function isMobileAppKey(identity: { humanClient: boolean; keyName: string | null; scopes: readonly string[] }): boolean {
  return identity.humanClient && identity.keyName === MOBILE_KEY_NAME && MOBILE_KEY_SCOPES.every((scope) => identity.scopes.includes(scope));
}

const CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/;
// RFC 7636: 43-128 characters of [A-Z a-z 0-9 - . _ ~].
const VERIFIER_RE = /^[A-Za-z0-9._~-]{43,128}$/;

export function isValidCodeChallenge(value: unknown): value is string {
  return typeof value === "string" && CHALLENGE_RE.test(value);
}

export function isValidCodeVerifier(value: unknown): value is string {
  return typeof value === "string" && VERIFIER_RE.test(value);
}

/** S256: BASE64URL(SHA256(verifier)), no padding. */
export function challengeFromVerifier(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

export function verifierMatches(verifier: string, challenge: string): boolean {
  return isValidCodeVerifier(verifier) && isValidCodeChallenge(challenge) && challengeFromVerifier(verifier) === challenge;
}

export function newAuthCode(): string {
  return randomBytes(32).toString("base64url");
}

/** Only this hash is stored - a leaked table row can't be redeemed. */
export function hashAuthCode(code: string): string {
  return createHash("sha256").update(code).digest("hex");
}

/** The redirect back into the app, with the one-time code and the app's own state. */
export function mobileRedirect(code: string, state: string, redirectUri: string = MOBILE_REDIRECT_URI): string {
  const url = new URL(redirectUri);
  url.searchParams.set("code", code);
  url.searchParams.set("state", state);
  return url.toString();
}
