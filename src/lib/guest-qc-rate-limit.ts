import type { SupabaseClient } from "@supabase/supabase-js"

import { GUEST_RATE_LIMITS } from "@/lib/guest-qc-constants"

export class GuestQcRateLimitError extends Error {
  readonly code = "RATE_LIMITED" as const
  readonly status = 429

  constructor(message = "Too many requests. Please try again later.") {
    super(message)
    this.name = "GuestQcRateLimitError"
  }
}

function startOfUtcDay(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
}

function startOfUtcHour(now = new Date()): Date {
  return new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate(),
      now.getUTCHours()
    )
  )
}

async function bump(
  admin: SupabaseClient,
  bucketKey: string,
  windowStart: Date,
  limit: number
): Promise<void> {
  const { data, error } = await admin.rpc("guest_rate_limit_bump", {
    p_bucket_key: bucketKey,
    p_window_start: windowStart.toISOString(),
    p_limit: limit,
  })

  if (error) {
    console.error("[Guest QC] rate limit bump failed", error.message)
    throw new GuestQcRateLimitError("Unable to verify rate limit")
  }

  const row = Array.isArray(data) ? data[0] : data
  if (!row || row.allowed !== true) {
    throw new GuestQcRateLimitError()
  }
}

export async function assertGuestCreateIpAllowed(
  admin: SupabaseClient,
  ip: string
): Promise<void> {
  await bump(
    admin,
    `guest:create:ip:${ip}`,
    startOfUtcDay(),
    GUEST_RATE_LIMITS.createIpPerDay
  )
}

export async function assertGuestUploadIpAllowed(
  admin: SupabaseClient,
  ip: string
): Promise<void> {
  await bump(
    admin,
    `guest:upload:ip:${ip}`,
    startOfUtcDay(),
    GUEST_RATE_LIMITS.uploadIpPerDay
  )
}

export async function assertGuestAnalyzeIpAllowed(
  admin: SupabaseClient,
  ip: string
): Promise<void> {
  await bump(
    admin,
    `guest:analyze:ip:${ip}`,
    startOfUtcHour(),
    GUEST_RATE_LIMITS.analyzeIpPerHour
  )
}
