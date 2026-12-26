"use server";

import { finishSignIn, type TwoFactorError } from "@/lib/auth/two-factor";

export async function finishSignInAction(input: string, recovery: boolean): Promise<TwoFactorError | null> {
  return finishSignIn(String(input).trim().slice(0, 100), recovery === true);
}
