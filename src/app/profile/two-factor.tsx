"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { TotpInput } from "@/components/auth/totp-input";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import type { TwoFactorError, TwoFactorSetup } from "@/lib/auth/two-factor";
import { beginTwoFactorAction, confirmTwoFactorAction, disableTwoFactorAction } from "./two-factor-actions";

type Step = { name: "idle" } | ({ name: "scan" } & TwoFactorSetup) | { name: "recovery"; code: string } | { name: "disable" };

/** Two-step sign-in: turn on (scan, confirm, keep the recovery code) or off. */
export function TwoFactorSection({ enabled }: { enabled: boolean }) {
  const t = useTranslations("profile.twoFactor");
  const tErrors = useTranslations("auth.twoFactor.errors");
  const router = useRouter();
  const [step, setStep] = useState<Step>({ name: "idle" });
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const go = (next: Step) => {
    setStep(next);
    setCode("");
    setError(null);
  };
  /** Runs an action; a failed one shows its reason and stays on the step. */
  const run = <T,>(action: () => Promise<T | TwoFactorError>, done: (result: T) => void) => {
    setError(null);
    startTransition(async () => {
      const result = await action().catch((): TwoFactorError => ({ error: "unavailable" }));
      if (result && typeof result === "object" && "error" in result) {
        setCode("");
        setError(tErrors((result as TwoFactorError).error));
      } else done(result as T);
    });
  };
  const copy = (text: string) =>
    navigator.clipboard.writeText(text).then(
      () => toast.success(t("copied")),
      () => toast.error(t("copyFailed"))
    );

  const codeForm = (onSubmit: () => void, label: string, variant?: "destructive") => (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <Label htmlFor="profile-two-factor-code">{t("codeLabel")}</Label>
      <TotpInput id="profile-two-factor-code" value={code} onChange={setCode} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant={variant} disabled={pending}>{label}</Button>
        <Button type="button" variant="outline" disabled={pending} onClick={() => go({ name: "idle" })}>{t("cancel")}</Button>
      </div>
    </form>
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5" aria-hidden />
          {t("title")}
        </CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {step.name === "idle" && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className={enabled ? "font-medium text-success" : "text-muted-foreground"}>{t(enabled ? "on" : "off")}</p>
            {enabled ? (
              <Button variant="outline" onClick={() => go({ name: "disable" })}>{t("turnOff")}</Button>
            ) : (
              <Button disabled={pending} onClick={() => run(beginTwoFactorAction, (setup) => go({ name: "scan", ...setup }))}>{t("turnOn")}</Button>
            )}
          </div>
        )}

        {step.name === "scan" && (
          <>
            <p>{t("scan")}</p>
            {/* eslint-disable-next-line @next/next/no-img-element -- an inline data: SVG, nothing to optimize */}
            <img src={step.qr} alt={t("qrAlt")} width={192} height={192} className="rounded-md border border-border bg-white p-2" />
            <div>
              <p className="text-muted-foreground">{t("manual")}</p>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <code className="break-all rounded bg-muted px-2 py-1 font-mono">{step.secret}</code>
                <Button type="button" size="sm" variant="outline" onClick={() => copy(step.secret)}>{t("copy")}</Button>
              </div>
            </div>
            {codeForm(() => run(() => confirmTwoFactorAction(code), ({ recoveryCode }) => go({ name: "recovery", code: recoveryCode })), t("confirm"))}
          </>
        )}

        {step.name === "recovery" && (
          <div className="space-y-3 rounded-lg border border-warning/40 bg-warning/5 p-4">
            <p className="font-medium">{t("recoveryTitle")}</p>
            <p>{t("recoveryDescription")}</p>
            <code data-testid="recovery-code" className="block break-all rounded bg-muted px-3 py-2 text-base font-mono">{step.code}</code>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={() => copy(step.code)}>{t("copy")}</Button>
              <Button type="button" onClick={() => { go({ name: "idle" }); router.refresh(); }}>{t("saved")}</Button>
            </div>
          </div>
        )}

        {step.name === "disable" && (
          <>
            <p>{t("disableDescription")}</p>
            {codeForm(() => run(() => disableTwoFactorAction(code), () => { go({ name: "idle" }); toast.success(t("disabled")); }), t("turnOff"), "destructive")}
          </>
        )}

        {error && <p role="alert" className="text-destructive">{error}</p>}
      </CardContent>
    </Card>
  );
}
