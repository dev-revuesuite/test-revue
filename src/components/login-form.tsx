"use client"

import { authRedirectUrl, withBasePath } from "@/lib/base-path"
import { isGuestTryNextPath, sanitizeAuthNextPath } from "@/lib/auth-next-path"
import { applyThemePreference } from "@/lib/theme-preference"
import { linkPendingInvites } from "@/lib/link-pending-invites"
import { acceptInviteToken } from "@/lib/complete-signup"
import { CAPTCHA_FAILED_MESSAGE, isCaptchaFailure, useCaptcha } from "@/components/use-captcha"
import {
  persistResolvedTimeZone,
  resolveTimeZone,
} from "@/lib/timezone-preference"

import { useState, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { PasswordInput } from "@/components/password-input"
import { Label } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"

export function LoginForm({
  logo,
  defaultEmail = "",
  className,
  ...props
}: React.ComponentProps<"div"> & {
  logo?: ReactNode
  /** Pre-filled from ?email= (invite links). */
  defaultEmail?: string
}) {
  const router = useRouter()
  const [email, setEmail] = useState(defaultEmail)
  const [password, setPassword] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const captcha = useCaptcha()

  const nextFromQuery = () => {
    if (typeof window === "undefined") return null
    return new URLSearchParams(window.location.search).get("next")
  }

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!email) {
      setError("Please enter your email address")
      return
    }
    if (!password) {
      setError("Please enter your password")
      return
    }

    setError(null)
    setLoading(true)

    let captchaToken: string | undefined
    try {
      captchaToken = await captcha.getToken()
    } catch (captchaError) {
      setError((captchaError as Error).message)
      setLoading(false)
      return
    }

    const { createClient } = await import("@/lib/supabase/client")
    const supabase = createClient()

    const { data: signInData, error } = await supabase.auth.signInWithPassword({
      email,
      password,
      options: { captchaToken },
    })

    // Set when they came from an invite link ("I already have an account").
    const inviteToken = new URLSearchParams(window.location.search).get("invite")

    if (error) {
      // Signed up but never entered the code: send a fresh one and ask for it.
      // A failed resend (e.g. one was sent under a minute ago) is fine: the
      // verify page lets them ask again.
      if (error.code === "email_not_confirmed") {
        // Each request needs its own security-check token.
        const resendToken = await captcha.getToken().catch(() => undefined)
        await supabase.auth.resend({ type: "signup", email, options: { captchaToken: resendToken } })
        const params = new URLSearchParams({ email })
        if (inviteToken) params.set("token", inviteToken)
        const next = nextFromQuery()
        if (next) params.set("next", next)
        router.push(`/verify-email?${params.toString()}`)
        return
      }
      setError(isCaptchaFailure(error) ? CAPTCHA_FAILED_MESSAGE : error.message)
      setLoading(false)
      return
    }

    const user = signInData.user
    if (!user) {
      setError("Login succeeded but no user was returned")
      setLoading(false)
      return
    }

    // Overlap profile fetch with invite linking; membership must wait for link
    const profilePromise = supabase
      .from("profiles")
      .select("onboarded, preferences")
      .eq("id", user.id)
      .maybeSingle()

    // The invite link they came from (if any) is accepted first, so its
    // workspace becomes the active one.
    await acceptInviteToken(supabase, inviteToken)

    // Team and client invites are linked at login too, so a client who was
    // waiting for a guest reviewer seat gets access once one frees up.
    // Linking never blocks login.
    const [{ data: profile }] = await Promise.all([
      profilePromise,
      linkPendingInvites(supabase, user),
    ])

    const nextPath = sanitizeAuthNextPath(nextFromQuery(), "/studio")

    if ((!profile || !profile.onboarded) && isGuestTryNextPath(nextPath)) {
      router.push(nextPath)
      return
    }

    if (!profile || !profile.onboarded) {
      router.push("/onboarding")
      return
    }

    const savedTheme = (profile.preferences as { theme?: string })?.theme
    if (savedTheme === "dark" || savedTheme === "light" || savedTheme === "system") {
      applyThemePreference(savedTheme)
    }

    persistResolvedTimeZone(
      resolveTimeZone((profile.preferences as { timezone?: string })?.timezone)
    )

    const { data: membership } = await supabase
      .from("organization_members")
      .select("role")
      .eq("user_id", user.id)
      .limit(1)
      .maybeSingle()

    if (membership?.role === "client") {
      router.push("/client-portal")
      return
    }

    router.push(nextPath === "/studio" ? "/studio" : nextPath)
  }

  const handleGoogleLogin = async () => {
    setError(null)
    setLoading(true)

    const { createClient } = await import("@/lib/supabase/client")
    const supabase = createClient()
    const next = nextFromQuery()
    const callbackPath = next
      ? `/auth/callback?next=${encodeURIComponent(sanitizeAuthNextPath(next, "/studio"))}`
      : "/auth/callback"

    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: authRedirectUrl(callbackPath, window.location.origin),
      },
    })

    if (error) {
      setError(error.message)
      setLoading(false)
    }
  }

  return (
    <div className={cn("flex flex-col gap-8", className)} {...props}>
      {logo}

      {/* Header */}
      <div className="flex flex-col items-center gap-2 text-center">
        <h1 className="text-3xl font-bold">Login</h1>
        <p className="text-muted-foreground text-base">
          Enter your email and password to login to your account.
        </p>
      </div>

      {error && (
        <div className="bg-destructive/10 text-destructive text-sm p-4 rounded-md">
          {error}
        </div>
      )}

      <form onSubmit={handleLogin} className="flex flex-col gap-5">
        <div className="flex items-center gap-3">
          <Label htmlFor="email" className="w-24 shrink-0 text-base">Email</Label>
          <Input
            id="email"
            type="email"
            placeholder="xyz@gmail.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="h-12 text-base"
            required
          />
        </div>

        <div className="flex items-center gap-3">
          <Label htmlFor="password" className="w-24 shrink-0 text-base">Password</Label>
          <PasswordInput
            id="password"
            placeholder="Enter your password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="h-12 text-base"
            required
          />
        </div>

        {/* Forgot password link */}
        <div className="flex justify-end -mt-1">
          <a
            href={withBasePath("/forgot-password")}
            className="text-sm text-muted-foreground underline underline-offset-4 hover:text-primary"
          >
            Forgot password?
          </a>
        </div>

        {captcha.widget}

        <Button
          type="submit"
          disabled={loading}
          className="w-full h-12 text-base bg-[#DBFE52] hover:bg-[#c9eb40] text-black font-medium border border-gray-400"
        >
          {loading ? "Logging in..." : "Login"}
        </Button>

        {/* Separator */}
        <div className="relative py-2">
          <div className="absolute inset-0 flex items-center">
            <Separator className="w-full" />
          </div>
          <div className="relative flex justify-center text-sm">
            <span className="bg-background px-3 text-muted-foreground">
              or continue with
            </span>
          </div>
        </div>

        {/* Google login */}
        <Button
          type="button"
          variant="outline"
          onClick={handleGoogleLogin}
          disabled={loading}
          className="w-full h-12 text-base"
        >
          <svg className="mr-2 h-5 w-5" viewBox="0 0 24 24">
            <path
              d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
              fill="#4285F4"
            />
            <path
              d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
              fill="#34A853"
            />
            <path
              d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
              fill="#FBBC05"
            />
            <path
              d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
              fill="#EA4335"
            />
          </svg>
          Login with Google
        </Button>

        {/* Footer link */}
        <p className="text-center text-base text-muted-foreground">
          Don&apos;t have an account yet?{" "}
          <a href={withBasePath("/signup")} className="underline underline-offset-4 hover:text-primary">
            Create new
          </a>
        </p>
      </form>
    </div>
  )
}
