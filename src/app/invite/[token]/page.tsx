import Link from "next/link";
import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import { MailX, Users } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { getOptionalCurrentUser } from "@/lib/data/current-user";
import { getInvitationByToken } from "@/lib/data/invitation-preview";
import { AcceptInvitationButton } from "./accept-button";

export const metadata: Metadata = {
  title: "Invitation",
  robots: { index: false, follow: false },
};

/**
 * /invite/<token> - an invitation link from an email (migration 091). Public
 * (proxy.ts): a signed-out visitor first sees who invited them and where,
 * then creates an account or signs in and comes back here. Accepting is
 * public.accept_invitation.
 */
export default async function InvitationPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const t = await getTranslations("invitation");
  const tRole = await getTranslations("organizations.common");
  const format = await getFormatter();

  const [user, invitation] = await Promise.all([getOptionalCurrentUser(), getInvitationByToken(token)]);
  const comeBack = `?redirect=${encodeURIComponent(`/invite/${token}`)}`;

  const problem = !invitation
    ? t("invalid")
    : invitation.status === "expired"
      ? t("expired")
      : invitation.status !== "pending"
        ? t("used")
        : null;
  const emailMatches = !!invitation && (user?.email ?? "").toLowerCase() === invitation.email.toLowerCase();

  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-4 py-12">
      <Card className="w-full max-w-md">
        {problem || !invitation ? (
          <>
            <CardHeader>
              <MailX className="mb-2 h-8 w-8 text-muted-foreground" aria-hidden="true" />
              <CardTitle>{t("unavailableTitle")}</CardTitle>
              <CardDescription>{problem}</CardDescription>
            </CardHeader>
            <CardContent>
              <Button asChild variant="outline" className="w-full">
                <Link href="/dashboard">{t("toDashboard")}</Link>
              </Button>
            </CardContent>
          </>
        ) : (
          <>
            <CardHeader>
              <Users className="mb-2 h-8 w-8 text-primary" aria-hidden="true" />
              <CardTitle>{t("title", { name: invitation.target_name ?? "" })}</CardTitle>
              <CardDescription>
                {t("description", {
                  inviter: invitation.inviter_name ?? t("someone"),
                  name: invitation.target_name ?? "",
                  role: tRole("role", { role: invitation.role }),
                })}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="text-sm text-muted-foreground">
                {t("expires", { date: format.dateTime(new Date(invitation.expires_at), { dateStyle: "medium" }) })}
              </p>
              {!user ? (
                <div className="space-y-2">
                  <Button asChild className="w-full">
                    <Link href={`/auth/signup${comeBack}`}>{t("signUp")}</Link>
                  </Button>
                  <Button asChild variant="outline" className="w-full">
                    <Link href={`/auth/login${comeBack}`}>{t("signIn")}</Link>
                  </Button>
                </div>
              ) : emailMatches ? (
                <AcceptInvitationButton token={token} />
              ) : (
                <div className="space-y-3">
                  <p role="alert" className="rounded-md border border-warning/40 bg-warning/5 p-3 text-sm">
                    {t("wrongAccount", { invited: invitation.email, current: user.email ?? "" })}
                  </p>
                  <Button asChild variant="outline" className="w-full">
                    <Link href="/auth/logout">{t("signOut")}</Link>
                  </Button>
                </div>
              )}
            </CardContent>
          </>
        )}
      </Card>
    </main>
  );
}
