import { NextResponse } from "next/server"

import { getRequestIp } from "@/lib/guest-qc-ip"
import {
  guestQcErrorResponse,
  readGuestQcCookieHeader,
} from "@/lib/guest-qc-request"
import { runGuestAnalysis } from "@/lib/guest-qc-service"
import type { PersistedAiAnalysisType } from "@/lib/map-ai-suggestion-rows"
import { createAdminClient } from "@/lib/supabase/admin"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 300
export const preferredRegion = "bom1"

function isPersistedAnalysisType(
  value: unknown
): value is PersistedAiAnalysisType {
  return value === "spacing" || value === "spelling" || value === "lineheight"
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params
    let body: { analysisType?: unknown }
    try {
      body = (await request.json()) as typeof body
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
    }

    if (!isPersistedAnalysisType(body.analysisType)) {
      return NextResponse.json(
        { error: "analysisType must be 'spacing', 'spelling', or 'lineheight'" },
        { status: 400 }
      )
    }

    const admin = createAdminClient()
    const cookieHeader = await readGuestQcCookieHeader()
    const result = await runGuestAnalysis(
      admin,
      id,
      cookieHeader,
      getRequestIp(request),
      body.analysisType
    )

    return NextResponse.json(result)
  } catch (error) {
    return guestQcErrorResponse(error)
  }
}
