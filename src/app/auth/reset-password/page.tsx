import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { hasDirectDatabase } from "@/lib/db/pool";
import { getAuthUser } from "@/lib/data/auth-user";
import { ResetPasswordForm } from "./reset-password-form";

export const metadata: Metadata = {
  title: "Set a new Guidon password",
  description: "Choose a new password for your Guidon account.",
};

// Same reasoning as forgot-password/page.tsx and login/page.tsx.
export const dynamic = "force-dynamic";

export default async function ResetPasswordPage() {
  // Self-hosted has no email-sending capability at all - this feature
  // doesn't exist there, same as OAuth doesn't.
  if (hasDirectDatabase()) {
    redirect("/auth/login");
  }

  // auth/reset-password/verify/route.ts already verified the recovery
  // token and established a real session (a page component can't persist
  // cookies itself - see that route's own comment) before redirecting
  // here - no session means the link was invalid, expired, or already
  // used.
  if (!(await getAuthUser())) {
    redirect("/auth/login");
  }

  return <ResetPasswordForm />;
}
