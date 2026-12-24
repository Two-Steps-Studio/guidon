"use client"

import { useState, useSyncExternalStore } from "react"
import Image from "next/image"
import { useTranslations } from "next-intl"
import { AlertCircle } from "lucide-react"
import { createClient } from "@/lib/supabase"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { PasswordInput } from "@/components/ui/password-input"
import { Label } from "@/components/ui/label"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { OAuthButtons } from "@/components/auth/oauth-buttons"
import { useAuthFieldErrors } from "@/components/auth/use-auth-field-errors"
import type { OAuthSetup } from "@/lib/auth/oauth-providers"
import { safeRedirect } from "@/lib/auth/safe-redirect"
import { loginLocalAction } from "./actions"
import { BetaBadge } from "@/components/layout/beta-badge"
import posthog from "posthog-js"
import { GidoGuide } from "@/components/companion/gido-guide"

// The server HTML is visible before React attaches controlled-input handlers.
// Prevent early typing from being discarded when hydration initializes state.
const subscribeHydration = () => () => {}
const clientHydrated = () => true
const serverHydrated = () => false

/**
 * `local` is decided server-side (hasDirectDatabase(), see page.tsx) since it
 * depends on DATABASE_URL, which a client component cannot read. In local
 * mode there is no GoTrue to hand the browser a session, so login goes
 * through a Server Action (loginLocalAction) instead of the Supabase SDK's
 * client-side signInWithPassword - and the OAuth buttons go through
 * Guidon's own OAuth client (/auth/oauth/<provider>) instead of Supabase.
 */
export function LoginForm({ local, oauth, invitation }: { local: boolean; oauth: OAuthSetup; invitation: { email: string; name: string } | null }) {
  const hydrated = useSyncExternalStore(subscribeHydration, clientHydrated, serverHydrated)
  const t = useTranslations("auth.login")
  const tGuide = useTranslations("companion.guide")
  const tCommon = useTranslations("auth.common")
  const tSignup = useTranslations("auth.signup")
  const { errors, fieldProps } = useAuthFieldErrors()
  const [email, setEmail] = useState(invitation?.email ?? "")
  const [password, setPassword] = useState("")
  const [loading, setLoading] = useState(false)
  const router = useRouter()
  const searchParams = useSearchParams()
  const message = searchParams.get("message")
  // auth/callback/route.ts redirects OAuth failures here as ?error=... -
  // seeded into the same state a failed submit sets, so it renders through
  // the existing destructive-styled error box below instead of being
  // silently dropped (nothing previously read this param at all).
  const [error, setError] = useState<string | null>(() => searchParams.get("error"))
  const redirectTarget = safeRedirect(searchParams.get("redirect"))

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError(null)

    try {
      if (local) {
        const result = await loginLocalAction(email, password)
        if ("error" in result) {
          setError(tCommon(result.error === "Invalid email or password." ? "invalidCredentials" : "tryAgainLater"))
          return
        }
        if (posthog.get_property("$user_id") && posthog.get_distinct_id() !== result.userId) posthog.reset()
        posthog.identify(result.userId, { email: email.trim().toLowerCase() })
        posthog.capture("login_completed", { method: "local_password" })
        router.push(redirectTarget)
        return
      }

      const supabase = createClient()

      const { data, error: signInError } = await supabase.auth.signInWithPassword({
        email,
        password,
      })

      if (signInError) {
        if (signInError.code === "email_not_confirmed") setError(tSignup("confirmEmailMessage"))
        else setError(tCommon(signInError.code === "invalid_credentials" ? "invalidCredentials" : "tryAgainLater"))
        return
      }
      if (data.user) {
        if (posthog.get_property("$user_id") && posthog.get_distinct_id() !== data.user.id) posthog.reset()
        posthog.identify(data.user.id, { email: data.user.email ?? email.trim().toLowerCase() })
        posthog.capture("login_completed", { method: "supabase_password" })
      }

      router.push(redirectTarget)
    } catch {
      setError(tCommon("tryAgainLater"))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-background-secondary/70 to-background-tertiary/40 dark:from-background-secondary/70 dark:to-background/30 flex flex-col items-center justify-center gap-6 p-4">
      <div className="flex items-center gap-3"><Image
        src="/assets/guidon-wordmark.png"
        alt="Guidon"
        width={769}
        height={285}
        priority
        className="h-8 w-auto dark:invert"
      /><BetaBadge /></div>
      <GidoGuide message={invitation ? tGuide("invited", { name: invitation.name }) : tGuide("login")} />
      <Card className="w-full max-w-md">
        <CardHeader className="space-y-1">
          <CardTitle as="h1" className="text-2xl font-bold">{t("title")}</CardTitle>
          <CardDescription>
            {t("description")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {message && (
            <div className="mb-4 p-3 bg-success/10 dark:bg-success/20 text-success dark:text-success text-sm rounded-md">
              {message}
            </div>
          )}
          <form onSubmit={handleLogin} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="email">{t("emailLabel")}</Label>
              <Input
                {...fieldProps("email")}
                id="email"
                disabled={!hydrated || loading}
                type="email"
                placeholder="john@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                autoFocus
                required
              />
              {errors.email && <p id="auth-error-email" role="alert" className="text-sm text-destructive">{errors.email}</p>}
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="password">{t("passwordLabel")}</Label>
                {!local && (
                  <Link href="/auth/forgot-password" className="text-sm text-primary hover:underline">
                    {t("forgotPassword")}
                  </Link>
                )}
              </div>
              <PasswordInput
                {...fieldProps("password")}
                id="password"
                disabled={!hydrated || loading}
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                showLabel={tCommon("showPassword")}
                hideLabel={tCommon("hidePassword")}
                required
              />
              {errors.password && <p id="auth-error-password" role="alert" className="text-sm text-destructive">{errors.password}</p>}
            </div>
            {error && (
              <div role="alert" className="flex items-center gap-2 text-sm text-destructive">
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden />
                {error}
              </div>
            )}
            <Button type="submit" className="w-full" disabled={!hydrated || loading}>
              {loading ? t("signingIn") : t("signIn")}
            </Button>
          </form>

          {oauth.providers.length > 0 && (
            <div className="mt-4">
              <OAuthButtons setup={oauth} redirectTo={redirectTarget} />
            </div>
          )}

          <div className="mt-4 text-center text-sm">
            {t("noAccount")}{" "}
            {/* Keeps ?redirect= so an invitation link (/invite/<token>) survives creating an account. */}
            <Link
              href={searchParams.get("redirect") ? `/auth/signup?redirect=${encodeURIComponent(redirectTarget)}` : "/auth/signup"}
              className="text-primary underline underline-offset-2"
            >
              {t("signUp")}
            </Link>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
