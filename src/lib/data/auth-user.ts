import "server-only";

import { cache } from "react";
import type { User } from "@supabase/supabase-js";
import { isSecondFactorPending } from "@/lib/auth/second-factor";
import { createClient } from "@/lib/supabase-server";

/**
 * Who this request's Supabase session belongs to (hosted mode), and whether
 * it still waits for the two-step code. getUser() revalidates the token with
 * Supabase Auth - a network round trip - and one page render used to make it
 * five or six times over: the locale lookup (i18n/request.ts),
 * getCurrentUser, and the org/project access helpers each asked on their
 * own. React's cache() makes it once per request.
 */
export const getAuthSession = cache(async function getAuthSession(): Promise<{ user: User; pending: boolean } | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const { data } = await supabase.auth.getSession();
  return { user, pending: isSecondFactorPending(user, data.session?.access_token) };
});

/**
 * The signed-in person, or null - also while the two-step code is missing, so
 * nothing outside /auth/two-factor treats half a sign-in as one.
 *
 * Self-hosted mode doesn't come here: it reads the signed session cookie
 * (getLocalSessionUserId), which is a local HMAC check and is only set once
 * the code was right.
 */
export async function getAuthUser(): Promise<User | null> {
  const session = await getAuthSession();
  return session && !session.pending ? session.user : null;
}
