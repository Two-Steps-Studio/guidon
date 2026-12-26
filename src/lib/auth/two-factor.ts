import "server-only";

import { cookies } from "next/headers";
import { renderSVG } from "uqr";
import { createLocalSession, getLocalSessionUserId, setAuthCookie } from "@/lib/auth/local-auth";
import { clearAttempts, isLockedOut, recordFailedAttempt } from "@/lib/auth/rate-limit";
import { PENDING_COOKIE_NAME, signPendingSession, verifyPendingCookie } from "@/lib/auth/session-cookie";
import { hashRecoveryCode, matchTotp, newRecoveryCode, newTotpSecret, totpUri } from "@/lib/auth/totp-core";
import { decryptSecret, encryptSecret } from "@/lib/crypto/secret-box";
import { serviceDataClient } from "@/lib/data-client";
import { getAuthSession } from "@/lib/data/auth-user";
import { hasDirectDatabase } from "@/lib/db/pool";
import { createClient, createServiceClient } from "@/lib/supabase-server";

/**
 * Two-step sign-in with an authenticator app, off until a person turns it on
 * in Profile.
 *
 * - Supabase: Supabase Auth keeps the secret and checks codes; a session that
 *   still owes one is `aal1`. getAuthUser() and the proxy treat it as not
 *   signed in, and the database refuses it too (migration 131).
 * - Self-hosted: the secret is in `two_factor`, encrypted, and there is no
 *   session at all until the code is right - only a ten-minute cookie saying
 *   whose password was correct.
 *
 * API keys (plugins, MCP, the mobile app, Guidon Desktop) don't ask for a
 * code: each was issued from a session that had passed this.
 *
 * One recovery code per person; using it turns two-step sign-in off.
 *
 * Service role for `two_factor`: nobody else has grants on it. Every user id
 * comes from a verified session or a signed cookie, never from input.
 */

type Row = { secret_encrypted: string | null; enabled_at: string | Date | null; last_step: number | string; recovery_hash: string | null };

export type TwoFactorError = { error: "wrongCode" | "tooManyAttempts" | "expired" | "unavailable" };
export type TwoFactorSetup = { secret: string; qr: string };

const SECRET_INFO = "two-factor-v1";

async function readRow(userId: string): Promise<Row | null> {
  const { data, error } = await serviceDataClient()
    .from<Row>("two_factor")
    .select("secret_encrypted, enabled_at, last_step, recovery_hash")
    .eq("user_id", userId)
    .maybeSingle();
  // Migration 131 hasn't run yet, so nobody can have it on: an update must not lock everyone out.
  if (error?.code === "42P01") return null;
  // Fail closed: an unreadable row must not turn into a sign-in without a code.
  if (error) throw new Error(`Could not read two-step sign-in: ${error.message}`);
  return data;
}

/** Runs one guess, at most five wrong ones per person in 15 minutes. Counted before checking, so parallel guesses count too. */
async function guarded(userId: string, check: () => Promise<boolean>): Promise<TwoFactorError | null> {
  const key = `two-factor:${userId}`;
  if (isLockedOut(key)) return { error: "tooManyAttempts" };
  recordFailedAttempt(key);
  if (!(await check())) return { error: "wrongCode" };
  clearAttempts(key);
  return null;
}

async function checkLocalCode(userId: string, code: string): Promise<boolean> {
  const row = await readRow(userId);
  if (!row?.secret_encrypted) return false;
  const step = matchTotp(decryptSecret(row.secret_encrypted, SECRET_INFO), code, Number(row.last_step));
  if (step === null) return false;
  // Two requests with the same code: only one moves last_step forward.
  const { data } = await serviceDataClient().from("two_factor").update({ last_step: step }).eq("user_id", userId).lt("last_step", step).select("user_id");
  return data.length === 1;
}

/** Tries the code on the person's authenticator apps; right means this session is now `aal2`. */
async function checkSupabaseCode(code: string, status: "verified" | "unverified"): Promise<boolean> {
  const supabase = await createClient();
  const { data } = await supabase.auth.mfa.listFactors();
  for (const factor of data?.all ?? []) {
    if (factor.factor_type !== "totp" || factor.status !== status) continue;
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
    if (!error) return true;
  }
  return false;
}

/** Whether the signed-in person has it on. */
export async function isTwoFactorOn(userId: string): Promise<boolean> {
  if (hasDirectDatabase()) return Boolean((await readRow(userId))?.enabled_at);
  return (await getAuthSession())?.user.factors?.some((factor) => factor.status === "verified") ?? false;
}

/** A new secret for the authenticator app; nothing changes for the account until confirmTwoFactor(). */
export async function beginTwoFactor(userId: string, email: string): Promise<TwoFactorSetup | TwoFactorError> {
  if (await isTwoFactorOn(userId)) return { error: "unavailable" };

  if (hasDirectDatabase()) {
    const secret = newTotpSecret();
    const { error } = await serviceDataClient().upsertRow("two_factor", {
      key: { user_id: userId },
      set: { secret_encrypted: encryptSecret(secret, SECRET_INFO), last_step: 0 },
    });
    return error ? { error: "unavailable" } : { secret, qr: qrImage(totpUri(secret, email)) };
  }

  const supabase = await createClient();
  const { data: existing } = await supabase.auth.mfa.listFactors();
  // Left over from a setup that was never finished.
  for (const factor of existing?.all ?? []) if (factor.status === "unverified") await supabase.auth.mfa.unenroll({ factorId: factor.id });
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", issuer: "Guidon" });
  return error ? { error: "unavailable" } : { secret: data.totp.secret, qr: qrImage(data.totp.uri) };
}

const qrImage = (uri: string) => `data:image/svg+xml,${encodeURIComponent(renderSVG(uri))}`;

/** Turns it on once the app shows the right code. The recovery code is returned only here. */
export async function confirmTwoFactor(userId: string, code: string): Promise<{ recoveryCode: string } | TwoFactorError> {
  if (await isTwoFactorOn(userId)) return { error: "unavailable" };
  const recoveryCode = newRecoveryCode();
  // Saved first: nobody ends up with two-step sign-in on and no way back in.
  const { error } = await serviceDataClient().upsertRow("two_factor", { key: { user_id: userId }, set: { recovery_hash: hashRecoveryCode(recoveryCode) } });
  if (error) return { error: "unavailable" };

  const local = hasDirectDatabase();
  const failed = await guarded(userId, () => (local ? checkLocalCode(userId, code) : checkSupabaseCode(code, "unverified")));
  if (failed) return failed;
  if (local) {
    const saved = await serviceDataClient().from("two_factor").update({ enabled_at: new Date().toISOString() }).eq("user_id", userId).select("user_id");
    if (saved.error || saved.data.length === 0) return { error: "unavailable" };
  }
  return { recoveryCode };
}

/** Turns it off; the current code proves it's still the person at the keyboard. */
export async function disableTwoFactor(userId: string, code: string): Promise<TwoFactorError | null> {
  const failed = await guarded(userId, () => (hasDirectDatabase() ? checkLocalCode(userId, code) : checkSupabaseCode(code, "verified")));
  return failed ?? ((await removeTwoFactor(userId)) ? null : { error: "unavailable" });
}

async function removeTwoFactor(userId: string): Promise<boolean> {
  if (!hasDirectDatabase()) {
    // Service role: with the recovery code the session is still `aal1`, which may not remove a factor itself.
    const { mfa } = createServiceClient().auth.admin;
    const { data, error } = await mfa.listFactors({ userId });
    if (error) return false;
    for (const factor of data.factors) if ((await mfa.deleteFactor({ id: factor.id, userId })).error) return false;
  }
  const { error } = await serviceDataClient().from("two_factor").delete().eq("user_id", userId);
  return !error;
}

/**
 * Self-hosted, after the password or the OAuth provider: a session, or - with
 * two-step sign-in on - only the cookie /auth/two-factor needs.
 */
export async function startLocalSession(userId: string): Promise<{ codeNeeded: boolean }> {
  const codeNeeded = await isTwoFactorOn(userId);
  if (codeNeeded) await setAuthCookie(PENDING_COOKIE_NAME, await signPendingSession(userId));
  else await createLocalSession(userId);
  return { codeNeeded };
}

/** Who has given the password but not the code yet. */
export async function getPendingUserId(): Promise<string | null> {
  if (hasDirectDatabase()) {
    return (await getLocalSessionUserId()) ? null : verifyPendingCookie((await cookies()).get(PENDING_COOKIE_NAME)?.value);
  }
  const session = await getAuthSession();
  return session?.pending ? session.user.id : null;
}

/** Second step of signing in: the app's code, or the recovery code, which also turns two-step sign-in off. */
export async function finishSignIn(input: string, recovery: boolean): Promise<TwoFactorError | null> {
  const userId = await getPendingUserId();
  if (!userId) return { error: "expired" };
  const local = hasDirectDatabase();

  const failed = await guarded(userId, async () => {
    if (recovery) return (await readRow(userId))?.recovery_hash === hashRecoveryCode(input);
    return local ? checkLocalCode(userId, input) : checkSupabaseCode(input, "verified");
  });
  if (failed) return failed;
  if (recovery && !(await removeTwoFactor(userId))) return { error: "unavailable" };

  if (local) {
    (await cookies()).delete(PENDING_COOKIE_NAME);
    await createLocalSession(userId);
  }
  return null;
}
