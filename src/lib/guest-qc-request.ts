import { cookies } from "next/headers"
import { NextResponse } from "next/server"

import {
  clearGuestQcCookieOptions,
  guestQcCookieOptions,
  GUEST_QC_COOKIE,
} from "@/lib/guest-qc-token"
import { toGuestQcHttpError } from "@/lib/guest-qc-service"

export async function readGuestQcCookieHeader(): Promise<string | null> {
  const jar = await cookies()
  const value = jar.get(GUEST_QC_COOKIE)?.value
  if (!value) return null
  return `${GUEST_QC_COOKIE}=${value}`
}

export function setGuestQcCookie(response: NextResponse, cookieValue: string): void {
  response.cookies.set(GUEST_QC_COOKIE, cookieValue, guestQcCookieOptions())
}

export function clearGuestQcCookie(response: NextResponse): void {
  response.cookies.set(GUEST_QC_COOKIE, "", clearGuestQcCookieOptions())
}

export function guestQcErrorResponse(error: unknown): NextResponse {
  const mapped = toGuestQcHttpError(error)
  // The real cause stays server-side; the response only carries the safe message.
  const cause =
    mapped.cause && typeof mapped.cause === "object" && "message" in mapped.cause
      ? String((mapped.cause as { message: unknown }).message)
      : undefined
  console.error("[Guest QC]", mapped.code || mapped.name, mapped.message, cause ?? "")
  return NextResponse.json(
    { error: mapped.message, code: mapped.code },
    { status: mapped.status }
  )
}

/** Fire-and-forget rate-limit event (caller may already have admin). */
export async function recordRateLimitedEvent(
  ip: string | null | undefined
): Promise<void> {
  try {
    const { createAdminClient } = await import("@/lib/supabase/admin")
    const { recordGuestQcEvent } = await import("@/lib/guest-qc-events")
    await recordGuestQcEvent(createAdminClient(), {
      eventType: "rate_limited",
      ip: ip ?? null,
    })
  } catch {
    // ignore
  }
}
