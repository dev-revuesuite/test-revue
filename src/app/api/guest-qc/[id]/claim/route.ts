import { NextResponse } from "next/server"

import { adoptGuestTriesForUser } from "@/lib/guest-qc-access"
import { getRequestIp } from "@/lib/guest-qc-ip"
import {
  clearGuestQcCookie,
  guestQcErrorResponse,
  readGuestQcCookieHeader,
} from "@/lib/guest-qc-request"
import { claimGuestAnalysis } from "@/lib/guest-qc-service"
import { createAdminClient } from "@/lib/supabase/admin"
import { createClient } from "@/lib/supabase/server"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 60

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json(
        { error: "Sign in to save and download", code: "GUEST_UNAUTHORIZED" },
        { status: 401 }
      )
    }

    const admin = createAdminClient()
    const cookieHeader = await readGuestQcCookieHeader()
    const result = await claimGuestAnalysis(
      admin,
      id,
      cookieHeader,
      user.id,
      getRequestIp(request)
    )

    // Already onboarded: put the file in their workspace now. Otherwise
    // onboarding does it once their workspace exists. Never fails the claim.
    try {
      await adoptGuestTriesForUser(supabase, admin, user.id, { guestId: id })
    } catch (adoptError) {
      console.error(
        "[Guest QC] adopt after claim failed",
        adoptError instanceof Error ? adoptError.message : String(adoptError)
      )
    }

    const response = NextResponse.json({ alreadyClaimed: result.alreadyClaimed })
    clearGuestQcCookie(response)
    return response
  } catch (error) {
    return guestQcErrorResponse(error)
  }
}
