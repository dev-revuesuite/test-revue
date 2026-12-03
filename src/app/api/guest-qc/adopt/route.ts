import { NextResponse } from "next/server"

import { adoptGuestTriesForUser } from "@/lib/guest-qc-access"
import { guestQcErrorResponse } from "@/lib/guest-qc-request"
import { createAdminClient } from "@/lib/supabase/admin"
import { createClient } from "@/lib/supabase/server"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 60

/**
 * Copy the signed-in user's saved Quick QC tries into their active workspace.
 * Called by onboarding after the workspace exists; a no-op before onboarding.
 */
export async function POST() {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const result = await adoptGuestTriesForUser(supabase, createAdminClient(), user.id)
    return NextResponse.json(result)
  } catch (error) {
    return guestQcErrorResponse(error)
  }
}
