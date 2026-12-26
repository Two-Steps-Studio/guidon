import type { User } from "@supabase/supabase-js";

/**
 * Supabase sessions: signed in with the password (or Google/Discord), but the
 * person has two-step sign-in on and this session hasn't had the code yet.
 * `accessToken` must be the one `user` was just verified with. Used by the
 * proxy too, so no Node-only imports.
 */
export function isSecondFactorPending(user: Pick<User, "factors">, accessToken: string | undefined): boolean {
  if (!user.factors?.some((factor) => factor.status === "verified")) return false;
  try {
    const payload = accessToken!.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(payload)).aal !== "aal2";
  } catch {
    return true;
  }
}
