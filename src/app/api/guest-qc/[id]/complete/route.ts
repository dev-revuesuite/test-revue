import { NextResponse } from "next/server"

import { getRequestIp } from "@/lib/guest-qc-ip"
import {
  guestQcErrorResponse,
  readGuestQcCookieHeader,
} from "@/lib/guest-qc-request"
import {
  completeGuestUpload,
  getGuestAnalysisForClient,
} from "@/lib/guest-qc-service"
import { createAdminClient } from "@/lib/supabase/admin"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params
    const admin = createAdminClient()
    const cookieHeader = await readGuestQcCookieHeader()
    const ip = getRequestIp(request)

    const row = await completeGuestUpload(admin, id, cookieHeader, ip)
    const payload = await getGuestAnalysisForClient(admin, row)
    return NextResponse.json(payload)
  } catch (error) {
    return guestQcErrorResponse(error)
  }
}
