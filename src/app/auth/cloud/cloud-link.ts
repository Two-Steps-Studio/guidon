/** The signed state + PKCE verifier between /auth/cloud and its callback. */
export const CLOUD_LINK_COOKIE = "guidon-cloud-link";
export const CLOUD_LINK_PATH = "/auth/cloud";

/** This local server's own address (launch.mjs sets APP_URL); the request's Host can read "localhost". */
export function localOrigin(): string {
  return new URL(process.env.APP_URL ?? "http://127.0.0.1").origin;
}
