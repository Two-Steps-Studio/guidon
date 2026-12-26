import type { Metadata } from "next";
import Image from "next/image";
import { redirect } from "next/navigation";
import { getPendingUserId } from "@/lib/auth/two-factor";
import { safeRedirect } from "@/lib/auth/safe-redirect";
import { TwoFactorForm } from "./two-factor-form";

export const metadata: Metadata = { title: "Two-step sign-in" };

/** Second step of signing in: the password was right, now the authenticator app's code. */
export default async function TwoFactorPage({ searchParams }: { searchParams: Promise<{ redirect?: string }> }) {
  const target = safeRedirect((await searchParams).redirect);
  // Nobody halfway through: the login page also sends people already signed in on to `target`.
  if (!(await getPendingUserId())) redirect(`/auth/login?redirect=${encodeURIComponent(target)}`);
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 bg-gradient-to-br from-background-secondary/70 to-background-tertiary/40 p-4 dark:to-background/30">
      <Image src="/assets/guidon-wordmark.png" alt="Guidon" width={769} height={285} priority className="h-8 w-auto dark:invert" />
      <TwoFactorForm redirectTo={target} />
    </div>
  );
}
