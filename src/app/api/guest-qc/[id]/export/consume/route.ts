import { NextResponse } from "next/server"

import { getRequestIp } from "@/lib/guest-qc-ip"
import { guestQcErrorResponse } from "@/lib/guest-qc-request"
import { consumeGuestExport } from "@/lib/guest-qc-service"
import { createAdminClient } from "@/lib/supabase/admin"
import { createClient } from "@/lib/supabase/server"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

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
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    let body: { reservationId?: string }
    try {
      body = (await request.json()) as typeof body
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
    }
    if (!body.reservationId) {
      return NextResponse.json({ error: "reservationId required" }, { status: 400 })
    }

    const admin = createAdminClient()
    await consumeGuestExport(
      admin,
      id,
      user.id,
      body.reservationId,
      getRequestIp(request)
    )
    return NextResponse.json({ ok: true })
  } catch (error) {
    return guestQcErrorResponse(error)
  }
}
