"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { TotpInput } from "@/components/auth/totp-input";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { finishSignInAction } from "./actions";

export function TwoFactorForm({ redirectTo }: { redirectTo: string }) {
  const t = useTranslations("auth.twoFactor");
  const [recovery, setRecovery] = useState(false);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      const result = await finishSignInAction(value, recovery).catch(() => ({ error: "unavailable" as const }));
      if (result) {
        setValue("");
        setError(t(`errors.${result.error}`));
        return;
      }
      // A full load: everything rendered so far was rendered for someone not signed in.
      window.location.assign(redirectTo);
    });
  };

  return (
    <Card className="w-full max-w-md">
      <CardHeader className="space-y-1">
        <CardTitle as="h1" className="text-2xl font-bold">{t("title")}</CardTitle>
        <CardDescription>{t(recovery ? "recoveryDescription" : "description")}</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="two-factor-code">{t(recovery ? "recoveryLabel" : "codeLabel")}</Label>
            {recovery ? (
              <Input id="two-factor-code" key="recovery" value={value} onChange={(event) => setValue(event.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="XXXXX-XXXXX-XXXXX-XXXXX" className="font-mono" autoFocus required />
            ) : (
              <TotpInput id="two-factor-code" value={value} onChange={setValue} />
            )}
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <Button type="submit" className="w-full" disabled={pending}>{t(pending ? "checking" : "submit")}</Button>
        </form>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-x-4 text-sm">
          <button type="button" className="touch-target text-primary underline underline-offset-2" onClick={() => { setRecovery(!recovery); setValue(""); setError(null); }}>
            {t(recovery ? "useApp" : "useRecovery")}
          </button>
          <Link href="/auth/logout" prefetch={false} className="touch-target inline-flex items-center text-muted-foreground underline underline-offset-2">{t("otherAccount")}</Link>
        </div>
      </CardContent>
    </Card>
  );
}
