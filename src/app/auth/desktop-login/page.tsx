import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Monitor } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getCurrentUser } from "@/lib/data/current-user";
import { hasDirectDatabase } from "@/lib/db/pool";
import { getLocalSessionUserId } from "@/lib/auth/local-auth";
import { createClient } from "@/lib/supabase-server";
import { desktopCallback, isValidCodeChallenge } from "@/lib/auth/mobile-login-core";
import { authorizeDesktopLogin } from "./actions";

/**
 * Opened by Guidon Desktop's local server (src/app/auth/cloud) to keep a copy
 * of this account's projects on the computer. Same as /auth/mobile-login,
 * except the one-time code goes back to the desktop's own callback on
 * 127.0.0.1 (desktopCallback checks it) and becomes a Guidon Desktop key.
 */

async function isSignedIn(): Promise<boolean> {
  if (hasDirectDatabase()) return (await getLocalSessionUserId()) !== null;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user !== null;
}

export default async function DesktopLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ code_challenge?: string; code_challenge_method?: string; state?: string; redirect_uri?: string }>;
}) {
  const { code_challenge: challenge, code_challenge_method: method, state, redirect_uri: redirectUri } = await searchParams;
  const t = await getTranslations("auth.desktopLogin");
  const callback = desktopCallback(redirectUri);

  if (!isValidCodeChallenge(challenge) || method !== "S256" || !state || state.length > 200 || !callback) {
    return (
      <div className="flex min-h-screen items-center justify-center p-4">
        <Card className="w-full max-w-md">
          <CardHeader>
            <CardTitle as="h1">{t("invalidTitle")}</CardTitle>
            <CardDescription>{t("invalidDescription")}</CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  const query = new URLSearchParams({ code_challenge: challenge, code_challenge_method: "S256", state, redirect_uri: callback });
  if (!(await isSignedIn())) {
    redirect(`/auth/login?redirect=${encodeURIComponent(`/auth/desktop-login?${query}`)}`);
  }

  const user = await getCurrentUser();
  const authorize = authorizeDesktopLogin.bind(null, challenge, state, callback);

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle as="h1" className="flex items-center gap-2">
            <Monitor className="h-5 w-5" />
            {t("title")}
          </CardTitle>
          <CardDescription>{t.rich("description", { email: user.email ?? "", b: (chunks) => <strong>{chunks}</strong> })}</CardDescription>
        </CardHeader>
        <CardContent>
          <form action={authorize}>
            <Button type="submit" className="w-full">
              {t("allow")}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
