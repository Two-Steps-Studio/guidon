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
import { signupLocalAction } from "./actions"
import { isAiAccountEmail } from "@/lib/ai-account-email"
import { BetaBadge } from "@/components/layout/beta-badge"
import posthog from "posthog-js"
import { GidoGuide } from "@/components/companion/gido-guide"

const subscribeHydration = () => () => {}
const clientHydrated = () => true
const serverHydrated = () => false

/** `local` - see login-form.tsx's comment; same reasoning applies here. */
export function SignupForm({ local, oauth, invitation }: { local: boolean; oauth: OAuthSetup; invitation: { email: string; name: string } | null }) {
  const hydrated = useSyncExternalStore(subscribeHydration, clientHydrated, serverHydrated)
  const t = useTranslations("auth.signup")
  const tGuide = useTranslations("companion.guide")
  const tCommon = useTranslations("auth.common")
  const { errors, fieldProps, setFieldError } = useAuthFieldErrors()
  const [email, setEmail] = useState(invitation?.email ?? "")
  const [password, setPassword] = useState("")
  const [fullName, setFullName] = useState("")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const router = useRouter()
  const searchParams = useSearchParams()
  const redirectTarget = safeRedirect(searchParams.get("redirect"))

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError(null)

    try {
      // Reserved for AI accounts; the Supabase path has no server step to refuse it.
      if (isAiAccountEmail(email.trim())) {
        setFieldError("email", t("invalidEmail"))
        return
      }
      if (local) {
        const result = await signupLocalAction(email, password, fullName)
        if ("error" in result) {
          if (result.error === "Password must be at least 6 characters.") setFieldError("password", tCommon("shortPassword"))
          else if (result.error === "Enter a valid email address.") setFieldError("email", t("invalidEmail"))
          else setError(tCommon("invalidCredentials"))
          return
        }
        if (posthog.get_property("$user_id") && posthog.get_distinct_id() !== result.userId) posthog.reset()
        posthog.identify(result.userId, { email: email.trim().toLowerCase(), name: fullName.trim() })
        posthog.capture("account_signup_completed", { signup_method: "local_password" })
        router.push(redirectTarget)
        return
      }

      const supabase = createClient()

      const { data, error: signUpError } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: {
            full_name: fullName,
          },
          // Without this, Supabase falls back to the project's dashboard
          // "Site URL" setting for the confirmation link - if that's still
          // pointed at a local dev URL, every confirmation email sends a
          // link the recipient's browser can never reach. window.location.origin
          // is always wherever this signup is actually happening (dev,
          // preview, or production), the same fix oauth-buttons.tsx already
          // uses for its own redirectTo. The dashboard's Redirect URLs
          // allow-list still needs this origin added, or Supabase won't
          // honor it.
          // ?redirect= survives the confirmation email too (auth/callback reads
          // it), so someone signing up from an invitation link lands back on it.
          emailRedirectTo: `${window.location.origin}/auth/callback${
            searchParams.get("redirect") ? `?redirect=${encodeURIComponent(redirectTarget)}` : ""
          }`,
        },
      })

      if (signUpError) {
        if (signUpError.code === "email_address_invalid") setFieldError("email", t("invalidEmail"))
        else if (signUpError.code === "weak_password") setFieldError("password", tCommon("weakPassword"))
        else setError(tCommon("tryAgainLater"))
        return
      }

      // Deliberate choice, not Supabase's default: signUp() against an
      // already-registered, confirmed email returns success with no error
      // (anti-enumeration - it never sends a second email or reveals
      // anything from the error alone). Supabase's own documented way to
      // tell the two cases apart client-side is this exact check - a
      // genuinely new signup's user has a non-empty `identities` array, an
      // existing account's has none. Chosen over staying silent (which is
      // more private but was confusing real users retrying a signup) to
      // match how most mainstream signup forms behave.
      if (data.user && data.user.identities && data.user.identities.length === 0) {
        setFieldError("email", t("emailAlreadyRegistered"))
        return
      }

      if (data.session && data.user) {
        if (posthog.get_property("$user_id") && posthog.get_distinct_id() !== data.user.id) posthog.reset()
        posthog.identify(data.user.id, {
          email: data.user.email ?? email.trim().toLowerCase(),
          name: fullName.trim(),
        })
        posthog.capture("account_signup_completed", { signup_method: "password" })
      }

      // The profile row is created by private.handle_new_user(), an AFTER
      // INSERT trigger on auth.users (SECURITY DEFINER, runs regardless of
      // email confirmation status). Inserting it again here ran as `anon` -
      // signUp() does not establish a session when email confirmation is
      // required - and anon has no grants on profiles at all, so every
      // signup failed with "permission denied for table profiles". Same
      // class of bug as the duplicate organization/project membership
      // inserts fixed earlier: the trigger already does this.

      router.push(`/auth/login?message=${encodeURIComponent(t("confirmEmailMessage"))}`)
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
      <GidoGuide message={invitation ? tGuide("invited", { name: invitation.name }) : redirectTarget === "/start/finish" ? tGuide("steps.account") : tGuide("signup")} />
      <Card className="w-full max-w-md">
        <CardHeader className="space-y-1">
          <CardTitle as="h1" className="text-2xl font-bold">{t("title")}</CardTitle>
          <CardDescription>
            {t("description")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {!local && <p className="mb-4 text-sm text-muted-foreground">
            {tCommon.rich("signupLegalNotice", {
              terms: chunks => <Link href="/legal/terms" className="text-primary underline">{chunks}</Link>,
              privacy: chunks => <Link href="/legal/privacy" className="text-primary underline">{chunks}</Link>,
            })}
          </p>}
          <form onSubmit={handleSignup} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="fullName">{t("fullNameLabel")}</Label>
              <Input
                {...fieldProps("fullName")}
                id="fullName"
                type="text"
                placeholder={t("namePlaceholder")}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                autoComplete="name"
                disabled={!hydrated || loading}
                autoFocus
                required
              />
              {errors.fullName && <p id="auth-error-fullName" role="alert" className="text-sm text-destructive">{errors.fullName}</p>}
            </div>
            <div className="space-y-2">
              <Label htmlFor="email">{t("emailLabel")}</Label>
              <Input
                {...fieldProps("email")}
                id="email"
                type="email"
                placeholder="john@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                disabled={!hydrated || loading}
                required
              />
              {errors.email && <p id="auth-error-email" role="alert" className="text-sm text-destructive">{errors.email}</p>}
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">{t("passwordLabel")}</Label>
              <PasswordInput
                {...fieldProps("password")}
                id="password"
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
                disabled={!hydrated || loading}
                showLabel={tCommon("showPassword")}
                hideLabel={tCommon("hidePassword")}
                required
                minLength={6}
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
              {loading ? t("creatingAccount") : t("signUp")}
            </Button>
          </form>

          {oauth.providers.length > 0 && (
            <div className="mt-4">
              <OAuthButtons setup={oauth} redirectTo={redirectTarget} />
            </div>
          )}

          <div className="mt-4 text-center text-sm">
            {t("haveAccount")}{" "}
            <Link
              href={searchParams.get("redirect") ? `/auth/login?redirect=${encodeURIComponent(redirectTarget)}` : "/auth/login"}
              className="text-primary underline underline-offset-2"
            >
              {t("signIn")}
            </Link>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
