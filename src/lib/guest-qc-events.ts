import type { SupabaseClient } from "@supabase/supabase-js"

import type { GuestQcEventType } from "@/lib/guest-qc-constants"
import { hashIp } from "@/lib/guest-qc-ip"

export async function recordGuestQcEvent(
  admin: SupabaseClient,
  input: {
    eventType: GuestQcEventType
    guestAnalysisId?: string | null
    ip?: string | null
    meta?: Record<string, unknown>
  }
): Promise<void> {
  try {
    const { error } = await admin.from("guest_qc_events").insert({
      event_type: input.eventType,
      guest_analysis_id: input.guestAnalysisId ?? null,
      ip_hash: input.ip ? hashIp(input.ip).toString("hex") : null,
      meta: input.meta ?? {},
    })
    if (error) {
      console.error("[Guest QC] event insert failed", error.message)
    }
  } catch (error) {
    console.error("[Guest QC] event insert threw", error)
  }
}
