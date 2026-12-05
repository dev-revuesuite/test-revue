import { NextResponse } from "next/server"

import { resolveGuestTryAccess } from "@/lib/guest-qc-access"
import { getRequestIp } from "@/lib/guest-qc-ip"
import {
  guestQcErrorResponse,
  recordRateLimitedEvent,
  setGuestQcCookie,
} from "@/lib/guest-qc-request"
import { createGuestUpload, toGuestQcHttpError } from "@/lib/guest-qc-service"
import { recordGuestQcEvent } from "@/lib/guest-qc-events"
import { createAdminClient } from "@/lib/supabase/admin"
import { createClient } from "@/lib/supabase/server"
import { verifyTurnstileToken } from "@/lib/verify-turnstile"
import { appRoute } from "@/lib/base-path"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function POST(request: Request) {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    const admin = createAdminClient()

    // Signed-out visitors and signed-in users who haven't onboarded may try.
    const access = await resolveGuestTryAccess(supabase, admin, user)
    if (access.kind === "redirect") {
      return NextResponse.json(
        {
          error:
            access.reason === "saved_try"
              ? "You already saved a Quick QC try. Finish setup to run more checks."
              : "Use Quick AI Analysis from your workspace",
          code: "GUEST_NOT_ELIGIBLE",
          redirect: appRoute(access.to),
        },
        { status: 409 }
      )
    }

    let body: {
      fileName?: string
      mimeType?: string
      byteSize?: number
      captchaToken?: string
    }
    try {
      body = (await request.json()) as typeof body
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
    }

    const ip = getRequestIp(request)

    const captcha = await verifyTurnstileToken(body.captchaToken, ip)
    if (!captcha.ok) {
      await recordGuestQcEvent(admin, {
        eventType: "captcha_fail",
        ip,
        meta: { reason: captcha.reason },
      })
      // Our setup is wrong, not the visitor: say so, and don't blame their browser.
      if (captcha.reason === "missing_secret" || captcha.reason === "invalid_secret") {
        console.error(`[Guest QC] Turnstile not configured (${captcha.reason}): set TURNSTILE_SECRET_KEY`)
        return NextResponse.json(
          { error: "Free checks are unavailable right now. Please try again later.", code: "GUEST_QC_UNAVAILABLE" },
          { status: 503 }
        )
      }
      return NextResponse.json(
        { error: "Security check failed. Please try again.", code: "CAPTCHA_FAILED" },
        { status: 403 }
      )
    }

    const result = await createGuestUpload(admin, {
      fileName: body.fileName || "",
      mimeType: body.mimeType || "",
      byteSize: Number(body.byteSize),
      ip,
    })

    const response = NextResponse.json({
      id: result.guestId,
      signedUrl: result.signedUrl,
      token: result.uploadToken,
      path: result.path,
      bucket: "guest-quick-analysis",
      expiresAt: result.expiresAt,
    })
    setGuestQcCookie(response, result.cookieValue)
    return response
  } catch (error) {
    const mapped = toGuestQcHttpError(error)
    if (mapped.code === "RATE_LIMITED") {
      await recordRateLimitedEvent(getRequestIp(request))
    }
    return guestQcErrorResponse(error)
  }
}
