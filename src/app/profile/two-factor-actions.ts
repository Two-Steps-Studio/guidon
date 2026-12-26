"use server";

import { revalidatePath } from "next/cache";
import { beginTwoFactor, confirmTwoFactor, disableTwoFactor, type TwoFactorError, type TwoFactorSetup } from "@/lib/auth/two-factor";
import { getCurrentUser } from "@/lib/data/current-user";

export async function beginTwoFactorAction(): Promise<TwoFactorSetup | TwoFactorError> {
  const user = await getCurrentUser();
  return beginTwoFactor(user.id, user.email ?? "Guidon");
}

/** Doesn't refresh the page: that would take the recovery code off the screen. */
export async function confirmTwoFactorAction(code: string): Promise<{ recoveryCode: string } | TwoFactorError> {
  return confirmTwoFactor((await getCurrentUser()).id, String(code));
}

export async function disableTwoFactorAction(code: string): Promise<TwoFactorError | null> {
  const failed = await disableTwoFactor((await getCurrentUser()).id, String(code));
  if (!failed) revalidatePath("/profile");
  return failed;
}
