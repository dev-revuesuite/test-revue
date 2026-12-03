import { NextResponse } from "next/server"

import {
  guestQcErrorResponse,
  readGuestQcCookieHeader,
} from "@/lib/guest-qc-request"
import {
  assertClaimedOwnerAccess,
  assertGuestTokenAccess,
  getGuestAnalysisForClient,
} from "@/lib/guest-qc-service"
import { createAdminClient } from "@/lib/supabase/admin"
import { createClient } from "@/lib/supabase/server"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params
    const admin = createAdminClient()
    const cookieHeader = await readGuestQcCookieHeader()

    try {
      const row = await assertGuestTokenAccess(admin, id, cookieHeader)
      const payload = await getGuestAnalysisForClient(admin, row)
      return NextResponse.json(payload)
    } catch (tokenError) {
      const supabase = await createClient()
      const {
        data: { user },
      } = await supabase.auth.getUser()
      if (!user) throw tokenError

      const row = await assertClaimedOwnerAccess(admin, id, user.id)
      const payload = await getGuestAnalysisForClient(admin, row)
      return NextResponse.json(payload)
    }
  } catch (error) {
    return guestQcErrorResponse(error)
  }
}
