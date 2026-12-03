/** Locked product caps for Public Guest Quick QC. */

export const GUEST_QC_BUCKET = "guest-quick-analysis"
export const GUEST_QC_COOKIE = "revue_guest_qc"
export const GUEST_QC_TTL_HOURS = 24
export const GUEST_QC_MAX_RUNS = 2
export const GUEST_QC_MAX_FILE_BYTES = 50 * 1024 * 1024
export const GUEST_QC_UPLOAD_URL_TTL_SECONDS = 15 * 60
export const GUEST_QC_READ_URL_TTL_SECONDS = 10 * 60
export const GUEST_QC_CLAIM_STALE_MS = 2 * 60 * 1000
export const GUEST_QC_EXPORT_RESERVE_STALE_MS = 15 * 60 * 1000
/** Claimed tries wait for onboarding to adopt them; purge if never adopted. */
export const GUEST_QC_UNADOPTED_TTL_DAYS = 30

export const GUEST_QC_IMAGE_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
])

export const GUEST_QC_IMAGE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
])

/** DB rate-limit windows (shared across serverless via guest_rate_limits). */
export const GUEST_RATE_LIMITS = {
  createIpPerDay: 10,
  uploadIpPerDay: 5,
  analyzeIpPerHour: 10,
} as const

export type GuestQcStatus =
  | "pending_upload"
  | "active"
  | "claim_pending"
  | "claimed"
  | "expired"
  | "purged"

export type GuestQcEventType =
  | "session_created"
  | "upload_ok"
  | "upload_rejected"
  | "analyze_ok"
  | "analyze_fail"
  | "captcha_fail"
  | "rate_limited"
  | "claim_ok"
  | "claim_fail"
  | "adopt_ok"
  | "adopt_fail"
  | "export_reserved"
  | "export_consumed"
  | "export_released"
  | "expired"
  | "purged"
