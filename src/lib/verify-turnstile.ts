/**
 * Server-side Cloudflare Turnstile verification for guest Quick QC.
 * Auth forms still rely on Supabase Bot Protection; this is separate.
 */

const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify"

export type TurnstileVerifyResult =
  | { ok: true }
  | {
      ok: false
      reason: "missing_secret" | "invalid_secret" | "missing_token" | "rejected" | "upstream"
    }

export async function verifyTurnstileToken(
  token: string | null | undefined,
  remoteip?: string | null
): Promise<TurnstileVerifyResult> {
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim()
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim()

  // Local/dev without Turnstile configured: allow (same posture as auth forms).
  if (!secret || !siteKey) {
    if (process.env.NODE_ENV !== "production") {
      return { ok: true }
    }
    return { ok: false, reason: "missing_secret" }
  }

  if (!token?.trim()) {
    return { ok: false, reason: "missing_token" }
  }

  try {
    const body = new URLSearchParams()
    body.set("secret", secret)
    body.set("response", token.trim())
    if (remoteip?.trim()) body.set("remoteip", remoteip.trim())

    const response = await fetch(SITEVERIFY, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
      cache: "no-store",
    })

    // Cloudflare answers 400 with error-codes for a bad secret or token, so read
    // the body before treating a non-200 as an outage.
    const payload = (await response.json().catch(() => null)) as {
      success?: boolean
      "error-codes"?: string[]
    } | null
    if (payload?.success === true) return { ok: true }

    const codes = payload?.["error-codes"] ?? []
    if (codes.includes("invalid-input-secret") || codes.includes("missing-input-secret")) {
      console.error("[Guest QC] Turnstile secret key is invalid (check TURNSTILE_SECRET_KEY)")
      return { ok: false, reason: "invalid_secret" }
    }
    if (!payload) {
      return { ok: false, reason: "upstream" }
    }
    return { ok: false, reason: "rejected" }
  } catch {
    return { ok: false, reason: "upstream" }
  }
}
