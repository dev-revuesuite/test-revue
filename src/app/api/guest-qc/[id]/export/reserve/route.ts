import { NextResponse } from "next/server"

import { getRequestIp } from "@/lib/guest-qc-ip"
import { guestQcErrorResponse } from "@/lib/guest-qc-request"
import { reserveGuestExport } from "@/lib/guest-qc-service"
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

    const admin = createAdminClient()
    const result = await reserveGuestExport(
      admin,
      id,
      user.id,
      getRequestIp(request)
    )
    return NextResponse.json(result)
  } catch (error) {
    return guestQcErrorResponse(error)
  }
}
