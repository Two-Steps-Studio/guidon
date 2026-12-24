"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import posthog from "posthog-js";
import { useTranslations } from "next-intl";
import { ArrowRight, CodeXml, Gamepad2, House, LifeBuoy, Megaphone, Palette, type LucideIcon } from "lucide-react";
import { GidoGuide } from "@/components/companion/gido-guide";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { readStoredOnboarding, storeOnboarding } from "@/lib/onboarding";
import { cn } from "@/lib/utils";
import type { ProjectTemplate } from "@/lib/work/project-modules";

const KINDS: [ProjectTemplate, LucideIcon][] = [
  ["gamedev", Gamepad2],
  ["software", CodeXml],
  ["design", Palette],
  ["marketing", Megaphone],
  ["support", LifeBuoy],
  ["personal", House],
];

const FINISH_HREF = "/start/finish";

/**
 * /start: one screen - the project's name and, if you like, what it's for -
 * then the account. The answers wait in this browser, so signing up (or an
 * OAuth round trip) doesn't lose them.
 */
export function StartWizard({ signedIn }: { signedIn: boolean }) {
  const t = useTranslations("onboarding");
  const tGuide = useTranslations("companion.guide");
  const tSettings = useTranslations("settings");
  const tLanding = useTranslations("landing.design");
  const router = useRouter();
  const [restored, setRestored] = useState(false);
  const [projectName, setProjectName] = useState("");
  const [template, setTemplate] = useState<ProjectTemplate | null>(null);

  useEffect(() => {
    const saved = readStoredOnboarding();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- browser storage is only readable after hydration
    setRestored(true);
    if (saved) {
      setProjectName(saved.projectName);
      setTemplate(saved.template);
    }
    posthog.capture("onboarding_step_viewed", { step: "project", index: 0 });
  }, []);

  const ready = Boolean(projectName.trim());

  return (
    <form
      aria-busy={!restored}
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready) return;
        storeOnboarding({ projectName, template });
        router.push(signedIn ? FINISH_HREF : `/auth/signup?redirect=${encodeURIComponent(FINISH_HREF)}`);
      }}
      className="mx-auto flex w-full max-w-xl flex-col gap-6 px-4 py-6 sm:py-14"
    >
      <GidoGuide message={tGuide("start")} />
      <div className="space-y-1.5">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t("nameTitle")}</h1>
        <p className="text-muted-foreground">{t("nameDescription")}</p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="onboarding-project">{t("projectNameLabel")}</Label>
        <Input
          id="onboarding-project"
          autoFocus
          required
          disabled={!restored}
          value={projectName}
          maxLength={100}
          placeholder={t("projectNamePlaceholder")}
          onChange={(event) => setProjectName(event.target.value)}
        />
      </div>

      <div className="space-y-2">
        <p id="onboarding-kind" className="text-sm font-medium">{t("kindLabel")}</p>
        <div role="group" aria-labelledby="onboarding-kind" className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {KINDS.map(([kind, Icon]) => (
            <button
              key={kind}
              type="button"
              disabled={!restored}
              aria-pressed={template === kind}
              onClick={() => setTemplate(template === kind ? null : kind)}
              className={cn(
                "flex min-h-14 cursor-pointer items-center gap-2.5 rounded-xl border bg-card px-3 py-2 text-left text-sm font-medium outline-none transition-colors hover:border-primary/50 focus-visible:ring-2 focus-visible:ring-ring",
                template === kind ? "border-primary bg-primary/5" : "border-border",
              )}
            >
              <Icon className={cn("size-5 shrink-0", template === kind ? "text-primary" : "text-muted-foreground")} aria-hidden />
              {tSettings(`labelStarter.${kind}.title`)}
            </button>
          ))}
        </div>
        {/* Two lines kept free, so picking a kind never moves the button below. */}
        <p aria-live="polite" className="min-h-8 text-xs text-muted-foreground">{template && t(`templateHint.${template}`)}</p>
      </div>

      <div className="space-y-3">
        <Button type="submit" size="lg" className="w-full" disabled={!ready}>
          {signedIn ? t("createWorkspace") : t("createAccount")}
          <ArrowRight className="h-4 w-4" />
        </Button>
        <div className="flex flex-wrap items-center justify-between gap-x-4 text-sm">
          <Link href="/sandbox" className="inline-flex min-h-11 items-center text-primary underline underline-offset-2">
            {tLanding("sandbox")}
          </Link>
          {!signedIn && (
            <p className="text-muted-foreground">
              {t("haveAccount")}{" "}
              <Link href="/auth/login" className="inline-flex min-h-11 items-center text-primary underline underline-offset-2">
                {t("signIn")}
              </Link>
            </p>
          )}
        </div>
      </div>
    </form>
  );
}
