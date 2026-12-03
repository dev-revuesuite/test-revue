import { randomBytes } from "node:crypto"

import { GUEST_QC_UNADOPTED_TTL_DAYS } from "@/lib/guest-qc-constants"
import { createAdminClient } from "@/lib/supabase/admin"
import { recordGuestQcEvent } from "@/lib/guest-qc-events"
import { removeGuestObject } from "@/lib/guest-qc-storage"
import { hashGuestQcTokenHex } from "@/lib/guest-qc-token"

export async function runGuestQcCleanup(options?: {
  dryRun?: boolean
  now?: Date
}): Promise<{
  expiredMarked: number
  purged: number
  exportsReleased: number
  unadoptedPurged: number
}> {
  const admin = createAdminClient()
  const now = options?.now ?? new Date()
  const dryRun = options?.dryRun === true
  const nowIso = now.toISOString()

  // Release stale one-time export reservations (entitlement lives on the guest row).
  let exportsReleased = 0
  if (!dryRun) {
    const { data: stale } = await admin
      .from("guest_quick_analyses")
      .update({
        one_time_export_status: "available",
        one_time_export_reserved_at: null,
        one_time_export_reservation_id: null,
        updated_at: nowIso,
      })
      .eq("one_time_export_status", "reserved")
      .lt(
        "one_time_export_reserved_at",
        new Date(now.getTime() - 15 * 60 * 1000).toISOString()
      )
      .select("id")
    exportsReleased = stale?.length ?? 0
  }

  const { data: expiredRows, error: expiredError } = await admin
    .from("guest_quick_analyses")
    .select("id, storage_path, status")
    .in("status", ["pending_upload", "active", "claim_pending", "expired"])
    .lt("expires_at", nowIso)
    .is("claimed_quick_analysis_id", null)
    .limit(200)

  if (expiredError) {
    throw new Error(expiredError.message)
  }

  let expiredMarked = 0
  let purged = 0

  for (const row of expiredRows ?? []) {
    expiredMarked += 1
    if (dryRun) continue

    if (row.storage_path) {
      await removeGuestObject(admin, row.storage_path)
    }

    await admin
      .from("guest_quick_analyses")
      .update({
        status: "purged",
        token_hash: hashGuestQcTokenHex(randomBytes(32).toString("base64url")),
        updated_at: nowIso,
      })
      .eq("id", row.id)

    await recordGuestQcEvent(admin, {
      eventType: "purged",
      guestAnalysisId: row.id,
    })
    purged += 1
  }

  // Claimed tries wait for onboarding to adopt them. Never adopted → purge.
  const unadoptedBefore = new Date(
    now.getTime() - GUEST_QC_UNADOPTED_TTL_DAYS * 24 * 60 * 60 * 1000
  ).toISOString()
  const { data: unadoptedRows, error: unadoptedError } = await admin
    .from("guest_quick_analyses")
    .select("id, storage_path")
    .eq("status", "claimed")
    .is("claimed_quick_analysis_id", null)
    .lt("claimed_at", unadoptedBefore)
    .limit(200)

  if (unadoptedError) {
    throw new Error(unadoptedError.message)
  }

  let unadoptedPurged = 0
  for (const row of unadoptedRows ?? []) {
    if (dryRun) {
      unadoptedPurged += 1
      continue
    }
    if (row.storage_path) {
      await removeGuestObject(admin, row.storage_path)
    }
    await admin
      .from("guest_quick_analyses")
      .update({ status: "purged", updated_at: nowIso })
      .eq("id", row.id)
      .eq("status", "claimed")
      .is("claimed_quick_analysis_id", null)
    await recordGuestQcEvent(admin, {
      eventType: "purged",
      guestAnalysisId: row.id,
      meta: { reason: "never_adopted" },
    })
    unadoptedPurged += 1
  }

  return { expiredMarked, purged, exportsReleased, unadoptedPurged }
}
