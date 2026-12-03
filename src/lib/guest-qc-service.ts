import { randomBytes, randomUUID } from "node:crypto"

import type { SupabaseClient } from "@supabase/supabase-js"

import type { AISuggestion } from "@/components/communication/comments-panel"
import { updateInferenceLogSuggestionCount } from "@/lib/ai-inference-logger"
import {
  callGramcheck,
  callLineheight,
  callWordspace,
  InferenceApiError,
  type InferenceLogContext,
} from "@/lib/inference-api"
import {
  parseGramcheckResponse,
  parseLineheightResponse,
  parseWordspaceResponse,
  type ParsedInferenceSuggestion,
} from "@/lib/inference-response-parser"
import type { PersistedAiAnalysisType } from "@/lib/map-ai-suggestion-rows"
import { normalizeAnalysisImageForInference } from "@/lib/normalize-analysis-image"
import {
  GUEST_QC_MAX_RUNS,
  GUEST_QC_READ_URL_TTL_SECONDS,
  GUEST_QC_TTL_HOURS,
  type GuestQcStatus,
} from "@/lib/guest-qc-constants"
import { QUICK_ANALYSIS_BUCKET } from "@/lib/quick-analysis-storage"
import { recordGuestQcEvent } from "@/lib/guest-qc-events"
import {
  assertGuestImageFileMeta,
  assertGuestImageMagicBytes,
  GuestQcFileError,
} from "@/lib/guest-qc-file"
import {
  assertGuestAnalyzeIpAllowed,
  assertGuestCreateIpAllowed,
  assertGuestUploadIpAllowed,
  GuestQcRateLimitError,
} from "@/lib/guest-qc-rate-limit"
import {
  buildGuestStoragePath,
  copyGuestFileToQuickAnalysis,
  createGuestReadSignedUrl,
  createGuestUploadSignedUrl,
  downloadGuestFile,
  GuestQcStorageError,
  removeGuestObject,
  removeQuickAnalysisObject,
} from "@/lib/guest-qc-storage"
import {
  decodeTokenHash,
  formatGuestQcCookieValue,
  generateGuestQcToken,
  guestQcTokenHashesEqual,
  hashGuestQcToken,
  hashGuestQcTokenHex,
  parseGuestQcCookieValue,
  sha256Hex,
} from "@/lib/guest-qc-token"

export class GuestQcServiceError extends Error {
  constructor(
    message: string,
    readonly status: number = 500,
    readonly code?: string,
    readonly cause?: unknown
  ) {
    super(message)
    this.name = "GuestQcServiceError"
  }
}

export interface GuestQuickAnalysisRow {
  id: string
  token_hash: string | Buffer
  status: GuestQcStatus
  file_name: string
  storage_path: string
  media_type: "image"
  page_count: number
  byte_size: number
  runs_used: number
  expires_at: string
  claimed_at: string | null
  claimed_by: string | null
  claimed_quick_analysis_id: string | null
  claim_attempts: number
  claim_pending_at: string | null
  one_time_export_status: string | null
  adopted_at: string | null
  created_at: string
}

const GUEST_ROW_COLUMNS =
  "id, token_hash, status, file_name, storage_path, media_type, page_count, byte_size, runs_used, expires_at, claimed_at, claimed_by, claimed_quick_analysis_id, claim_attempts, claim_pending_at, one_time_export_status, adopted_at, created_at"

function isExpired(row: Pick<GuestQuickAnalysisRow, "expires_at" | "status">): boolean {
  if (row.status === "expired" || row.status === "purged") return true
  return new Date(row.expires_at).getTime() <= Date.now()
}

async function loadGuestById(
  admin: SupabaseClient,
  guestId: string
): Promise<GuestQuickAnalysisRow> {
  const { data, error } = await admin
    .from("guest_quick_analyses")
    .select(GUEST_ROW_COLUMNS)
    .eq("id", guestId)
    .maybeSingle()

  if (error) {
    throw new GuestQcServiceError("Failed to load guest analysis", 500, undefined, error)
  }
  if (!data) {
    throw new GuestQcServiceError("Guest analysis not found", 404, "GUEST_UNAUTHORIZED")
  }
  return data as GuestQuickAnalysisRow
}

/** Authorize via cookie token. UUID alone is never enough. */
export async function assertGuestTokenAccess(
  admin: SupabaseClient,
  guestId: string,
  cookieHeader: string | null | undefined
): Promise<GuestQuickAnalysisRow> {
  const parsed = parseGuestQcCookieValue(
    cookieHeader
      ?.split(";")
      .map((p) => p.trim())
      .find((p) => p.startsWith("revue_guest_qc="))
      ?.slice("revue_guest_qc=".length)
  )

  if (!parsed || parsed.guestId !== guestId) {
    throw new GuestQcServiceError("Guest session missing or invalid", 401, "GUEST_UNAUTHORIZED")
  }

  const row = await loadGuestById(admin, guestId)
  const expected = decodeTokenHash(row.token_hash)
  const actual = hashGuestQcToken(parsed.token)
  if (!expected || !guestQcTokenHashesEqual(expected, actual)) {
    throw new GuestQcServiceError("Guest session missing or invalid", 401, "GUEST_UNAUTHORIZED")
  }

  if (isExpired(row) && row.status !== "claimed") {
    throw new GuestQcServiceError("This Quick QC try has expired", 410, "GUEST_EXPIRED")
  }

  return row
}

export async function assertClaimedOwnerAccess(
  admin: SupabaseClient,
  guestId: string,
  userId: string
): Promise<GuestQuickAnalysisRow> {
  const row = await loadGuestById(admin, guestId)
  if (row.status !== "claimed" || row.claimed_by !== userId) {
    throw new GuestQcServiceError("Guest analysis not found", 404, "GUEST_UNAUTHORIZED")
  }
  return row
}

export async function createGuestUpload(
  admin: SupabaseClient,
  input: {
    fileName: string
    mimeType: string
    byteSize: number
    ip: string
  }
): Promise<{
  guestId: string
  token: string
  cookieValue: string
  signedUrl: string
  uploadToken: string
  path: string
  expiresAt: string
}> {
  await assertGuestCreateIpAllowed(admin, input.ip)
  await assertGuestUploadIpAllowed(admin, input.ip)

  let meta
  try {
    meta = assertGuestImageFileMeta(input)
  } catch (error) {
    await recordGuestQcEvent(admin, {
      eventType: "upload_rejected",
      ip: input.ip,
      meta: { reason: error instanceof Error ? error.message : "rejected" },
    })
    throw error
  }

  const guestId = randomUUID()
  const token = generateGuestQcToken()
  const tokenHash = hashGuestQcTokenHex(token)
  const storagePath = buildGuestStoragePath(guestId, meta.safeName)
  const expiresAt = new Date(
    Date.now() + GUEST_QC_TTL_HOURS * 60 * 60 * 1000
  ).toISOString()

  const { error: insertError } = await admin.from("guest_quick_analyses").insert({
    id: guestId,
    token_hash: tokenHash,
    status: "pending_upload",
    file_name: meta.safeName,
    storage_path: storagePath,
    media_type: "image",
    page_count: 1,
    byte_size: input.byteSize,
    expires_at: expiresAt,
  })

  if (insertError) {
    throw new GuestQcServiceError(
      "Failed to start guest upload",
      500,
      undefined,
      insertError
    )
  }

  let signed
  try {
    signed = await createGuestUploadSignedUrl(admin, storagePath)
  } catch (error) {
    await admin.from("guest_quick_analyses").delete().eq("id", guestId)
    throw error
  }

  await recordGuestQcEvent(admin, {
    eventType: "session_created",
    guestAnalysisId: guestId,
    ip: input.ip,
  })

  return {
    guestId,
    token,
    cookieValue: formatGuestQcCookieValue(guestId, token),
    signedUrl: signed.signedUrl,
    uploadToken: signed.token,
    path: signed.path,
    expiresAt,
  }
}

export async function completeGuestUpload(
  admin: SupabaseClient,
  guestId: string,
  cookieHeader: string | null | undefined,
  ip: string
): Promise<GuestQuickAnalysisRow> {
  const row = await assertGuestTokenAccess(admin, guestId, cookieHeader)

  if (row.status === "claimed") {
    throw new GuestQcServiceError("Already claimed", 409, "GUEST_CLAIMED")
  }
  // Already finished: return it as is. Reprocessing would re-download up to
  // 50 MB per call, which anyone holding the cookie could repeat.
  if (row.status === "active") return row
  if (row.status !== "pending_upload") {
    throw new GuestQcServiceError("Upload is not available", 409, "GUEST_UNAUTHORIZED")
  }

  let buffer: Buffer
  try {
    buffer = await downloadGuestFile(admin, row.storage_path)
  } catch (error) {
    await recordGuestQcEvent(admin, {
      eventType: "upload_rejected",
      guestAnalysisId: guestId,
      ip,
      meta: { reason: "missing_object" },
    })
    throw error
  }

  let detectedMime: string
  try {
    detectedMime = assertGuestImageMagicBytes(buffer)
    assertGuestImageFileMeta({
      fileName: row.file_name,
      mimeType: detectedMime,
      byteSize: buffer.byteLength,
    })
  } catch (error) {
    await removeGuestObject(admin, row.storage_path)
    await admin
      .from("guest_quick_analyses")
      .update({ status: "purged", updated_at: new Date().toISOString() })
      .eq("id", guestId)
    await recordGuestQcEvent(admin, {
      eventType: "upload_rejected",
      guestAnalysisId: guestId,
      ip,
      meta: { reason: error instanceof Error ? error.message : "magic" },
    })
    throw error
  }

  const { data, error } = await admin
    .from("guest_quick_analyses")
    .update({
      status: "active",
      byte_size: buffer.byteLength,
      content_sha256: sha256Hex(buffer),
      updated_at: new Date().toISOString(),
    })
    .eq("id", guestId)
    .select(GUEST_ROW_COLUMNS)
    .single()

  if (error || !data) {
    throw new GuestQcServiceError("Failed to finalize upload", 500, undefined, error)
  }

  await recordGuestQcEvent(admin, {
    eventType: "upload_ok",
    guestAnalysisId: guestId,
    ip,
    meta: { bytes: buffer.byteLength },
  })

  return data as GuestQuickAnalysisRow
}

export async function getGuestAnalysisForClient(
  admin: SupabaseClient,
  row: GuestQuickAnalysisRow
): Promise<{
  id: string
  status: GuestQcStatus
  fileName: string
  mediaType: "image"
  pageCount: number
  runsUsed: number
  runsRemaining: number
  expiresAt: string
  claimedQuickAnalysisId: string | null
  fileUrl: string | null
  suggestions: AISuggestion[]
  /** Checks that ran (one per type), so "ran, found nothing" survives reloads. */
  checksRun: { type: PersistedAiAnalysisType; issueCount: number }[]
  oneTimeExportStatus?: string | null
}> {
  const hasResults =
    row.status === "active" ||
    row.status === "claim_pending" ||
    row.status === "claimed"

  const [fileUrl, suggestions, runTypes] = await Promise.all([
    resolveGuestFileUrl(admin, row),
    hasResults ? fetchGuestMappedSuggestions(admin, row.id) : Promise.resolve([]),
    hasResults ? fetchGuestRunTypes(admin, row.id) : Promise.resolve([]),
  ])

  const checksRun = runTypes.map((type) => ({
    type,
    issueCount: suggestions.filter((s) => s.type === type).length,
  }))

  return {
    id: row.id,
    status: row.status,
    fileName: row.file_name,
    mediaType: "image",
    pageCount: 1,
    runsUsed: row.runs_used,
    runsRemaining: Math.max(0, GUEST_QC_MAX_RUNS - row.runs_used),
    expiresAt: row.expires_at,
    claimedQuickAnalysisId: row.claimed_quick_analysis_id,
    fileUrl,
    suggestions,
    checksRun,
    oneTimeExportStatus:
      row.status === "claimed" ? (row.one_time_export_status ?? null) : null,
  }
}

async function fetchGuestRunTypes(
  admin: SupabaseClient,
  guestId: string
): Promise<PersistedAiAnalysisType[]> {
  const { data, error } = await admin
    .from("guest_quick_analysis_runs")
    .select("analysis_type")
    .eq("guest_quick_analysis_id", guestId)
    .eq("status", "completed")

  if (error) {
    throw new GuestQcServiceError("Failed to load checks", 500, undefined, error)
  }
  return Array.from(
    new Set((data ?? []).map((r) => r.analysis_type as PersistedAiAnalysisType))
  )
}

/**
 * Short-lived read URL for the try's image. A claimed try keeps its file in the
 * guest bucket until it is adopted into a workspace (after onboarding); then the
 * file lives in quick-analysis-assets.
 */
async function resolveGuestFileUrl(
  admin: SupabaseClient,
  row: GuestQuickAnalysisRow
): Promise<string | null> {
  try {
    if (row.status === "claimed" && row.claimed_quick_analysis_id) {
      const { data: qa } = await admin
        .from("quick_analyses")
        .select("storage_path")
        .eq("id", row.claimed_quick_analysis_id)
        .maybeSingle()
      if (!qa?.storage_path) return null
      const { data: signed } = await admin.storage
        .from(QUICK_ANALYSIS_BUCKET)
        .createSignedUrl(qa.storage_path, GUEST_QC_READ_URL_TTL_SECONDS)
      return signed?.signedUrl ?? null
    }

    if (
      row.storage_path &&
      // Never for "pending_upload": that object hasn't passed the image
      // check yet and could be any file type.
      (row.status === "active" ||
        row.status === "claim_pending" ||
        row.status === "claimed")
    ) {
      return await createGuestReadSignedUrl(admin, row.storage_path)
    }
  } catch {
    return null
  }
  return null
}

async function fetchGuestMappedSuggestions(
  admin: SupabaseClient,
  guestId: string
): Promise<AISuggestion[]> {
  const { data, error } = await admin
    .from("guest_quick_analysis_suggestions")
    .select(
      "id, run_id, guest_quick_analysis_id, page_number, analysis_type, label, description, bbox_x1, bbox_y1, bbox_x2, bbox_y2, severity, sort_order, ignored, created_at, guest_quick_analysis_runs(image_width, image_height)"
    )
    .eq("guest_quick_analysis_id", guestId)
    .eq("ignored", false)
    .order("sort_order", { ascending: true })

  if (error) {
    throw new GuestQcServiceError("Failed to load suggestions", 500, undefined, error)
  }

  return (data ?? [])
    .map((row) => mapGuestSuggestionRow(row))
    .filter((s): s is AISuggestion => Boolean(s))
}

function mapGuestSuggestionRow(row: Record<string, unknown>): AISuggestion | null {
  const runRaw = row.guest_quick_analysis_runs ?? row.quick_analysis_runs
  const run = Array.isArray(runRaw) ? runRaw[0] : runRaw
  const dims = run as { image_width?: number; image_height?: number } | null
  if (!dims?.image_width || !dims?.image_height) return null

  const bbox = {
    x1: Number(row.bbox_x1),
    y1: Number(row.bbox_y1),
    x2: Number(row.bbox_x2),
    y2: Number(row.bbox_y2),
  }

  return {
    id: String(row.id),
    type: row.analysis_type as AISuggestion["type"],
    title: String(row.label ?? ""),
    description: String(row.description ?? ""),
    severity: row.severity as AISuggestion["severity"],
    pageNumber: Number(row.page_number ?? 1),
    ignored: Boolean(row.ignored),
    bbox,
    imageWidth: dims.image_width,
    imageHeight: dims.image_height,
    location: {
      x: ((bbox.x1 + bbox.x2) / 2 / dims.image_width) * 100,
      y: ((bbox.y1 + bbox.y2) / 2 / dims.image_height) * 100,
    },
  }
}

export async function runGuestAnalysis(
  admin: SupabaseClient,
  guestId: string,
  cookieHeader: string | null | undefined,
  ip: string,
  analysisType: PersistedAiAnalysisType
): Promise<{
  suggestions: AISuggestion[]
  analysisType: PersistedAiAnalysisType
  pageNumber: number
  imageWidth: number
  imageHeight: number
  empty: boolean
  runsUsed: number
  runsRemaining: number
}> {
  await assertGuestAnalyzeIpAllowed(admin, ip)
  const row = await assertGuestTokenAccess(admin, guestId, cookieHeader)

  if (row.status !== "active") {
    throw new GuestQcServiceError(
      row.status === "claimed"
        ? "This try was already saved to an account"
        : "Upload must be completed before analysis",
      409,
      row.status === "claimed" ? "GUEST_CLAIMED" : "GUEST_UNAUTHORIZED"
    )
  }

  if (row.runs_used >= GUEST_QC_MAX_RUNS) {
    throw new GuestQcServiceError(
      "You've used both free Quick QC checks on this file",
      403,
      "GUEST_LIMIT"
    )
  }

  // Reserve a run slot atomically.
  const { data: reserved, error: reserveError } = await admin
    .from("guest_quick_analyses")
    .update({
      runs_used: row.runs_used + 1,
      updated_at: new Date().toISOString(),
    })
    .eq("id", guestId)
    .eq("status", "active")
    .eq("runs_used", row.runs_used)
    .lt("runs_used", GUEST_QC_MAX_RUNS)
    .select("runs_used")
    .maybeSingle()

  if (reserveError || !reserved) {
    throw new GuestQcServiceError(
      "You've used both free Quick QC checks on this file",
      403,
      "GUEST_LIMIT"
    )
  }

  // Anything that fails from here on must give the free check back.
  let buffer: Buffer
  let mimeType: string
  try {
    buffer = await downloadGuestFile(admin, row.storage_path)
    mimeType = assertGuestImageMagicBytes(buffer)
  } catch (error) {
    await refundGuestRun(admin, guestId, reserved.runs_used)
    throw error
  }

  let prepared
  try {
    prepared = await normalizeAnalysisImageForInference({
      buffer,
      mimeType,
      filename: row.file_name,
    })
  } catch (error) {
    await refundGuestRun(admin, guestId, reserved.runs_used)
    throw new GuestQcServiceError("Failed to prepare image", 500, undefined, error)
  }

  const logContext: InferenceLogContext = {
    source: "guest_qc",
    userId: null,
    guestQuickAnalysisId: guestId,
    pageNumber: 1,
    imageWidth: prepared.width,
    imageHeight: prepared.height,
  }

  let rawResponse: unknown
  let logId: string | null = null
  try {
    const options = {
      filename: prepared.filename,
      mimeType: prepared.mimeType,
      logContext,
    }
    const result =
      analysisType === "spelling"
        ? await callGramcheck(prepared.buffer, options)
        : analysisType === "lineheight"
          ? await callLineheight(prepared.buffer, options)
          : await callWordspace(prepared.buffer, options)
    rawResponse = result.data
    logId = result.logId
  } catch (error) {
    await refundGuestRun(admin, guestId, reserved.runs_used)
    await recordGuestQcEvent(admin, {
      eventType: "analyze_fail",
      guestAnalysisId: guestId,
      ip,
      meta: { analysisType },
    })
    if (error instanceof InferenceApiError) {
      throw new GuestQcServiceError(
        error.message,
        error.status ?? 502,
        error.code,
        error
      )
    }
    throw error
  }

  const parsed =
    analysisType === "spelling"
      ? parseGramcheckResponse(rawResponse)
      : analysisType === "lineheight"
        ? parseLineheightResponse(rawResponse)
        : parseWordspaceResponse(rawResponse)

  void updateInferenceLogSuggestionCount(logId, parsed.length)

  await admin
    .from("guest_quick_analysis_runs")
    .delete()
    .eq("guest_quick_analysis_id", guestId)
    .eq("page_number", 1)
    .eq("analysis_type", analysisType)

  const { data: run, error: runError } = await admin
    .from("guest_quick_analysis_runs")
    .insert({
      guest_quick_analysis_id: guestId,
      page_number: 1,
      analysis_type: analysisType,
      status: "completed",
      image_width: prepared.width,
      image_height: prepared.height,
      raw_response: rawResponse as Record<string, unknown>,
    })
    .select("id")
    .single()

  if (runError || !run) {
    await refundGuestRun(admin, guestId, reserved.runs_used)
    throw new GuestQcServiceError("Failed to save analysis run", 500, undefined, runError)
  }

  if (parsed.length > 0) {
    const rows = parsed.map((s, index) =>
      suggestionInsertFromParsed(s, run.id, guestId, analysisType, index)
    )
    const { error: sugError } = await admin
      .from("guest_quick_analysis_suggestions")
      .insert(rows)
    if (sugError) {
      await admin.from("guest_quick_analysis_runs").delete().eq("id", run.id)
      await refundGuestRun(admin, guestId, reserved.runs_used)
      throw new GuestQcServiceError("Failed to save suggestions", 500, undefined, sugError)
    }
  }

  await recordGuestQcEvent(admin, {
    eventType: "analyze_ok",
    guestAnalysisId: guestId,
    ip,
    meta: { analysisType, count: parsed.length },
  })

  const suggestions = await fetchGuestMappedSuggestions(admin, guestId)

  return {
    suggestions: suggestions.filter((s) => s.type === analysisType),
    analysisType,
    pageNumber: 1,
    imageWidth: prepared.width,
    imageHeight: prepared.height,
    empty: parsed.length === 0,
    runsUsed: reserved.runs_used,
    runsRemaining: Math.max(0, GUEST_QC_MAX_RUNS - reserved.runs_used),
  }
}

async function refundGuestRun(
  admin: SupabaseClient,
  guestId: string,
  currentRunsUsed: number
): Promise<void> {
  if (currentRunsUsed <= 0) return
  await admin
    .from("guest_quick_analyses")
    .update({
      runs_used: currentRunsUsed - 1,
      updated_at: new Date().toISOString(),
    })
    .eq("id", guestId)
    .eq("runs_used", currentRunsUsed)
}

function suggestionInsertFromParsed(
  s: ParsedInferenceSuggestion,
  runId: string,
  guestId: string,
  analysisType: PersistedAiAnalysisType,
  index: number
) {
  return {
    run_id: runId,
    guest_quick_analysis_id: guestId,
    page_number: 1,
    analysis_type: analysisType,
    label: s.label,
    description: s.description,
    bbox_x1: s.bbox.x1,
    bbox_y1: s.bbox.y1,
    bbox_x2: s.bbox.x2,
    bbox_y2: s.bbox.y2,
    severity: s.severity,
    sort_order: index,
    ignored: false,
  }
}

/**
 * Idempotent claim: binds the try to the signed-in user and grants one free
 * marked-up download. No workspace is created here; the file is copied into
 * the user's real workspace by adoptClaimedGuestAnalyses (after onboarding,
 * or right away when the user is already onboarded).
 */
export async function claimGuestAnalysis(
  admin: SupabaseClient,
  guestId: string,
  cookieHeader: string | null | undefined,
  userId: string,
  ip: string
): Promise<{ alreadyClaimed: boolean }> {
  let row: GuestQuickAnalysisRow
  try {
    row = await assertGuestTokenAccess(admin, guestId, cookieHeader)
  } catch (error) {
    // After the cookie is cleared, the owner proves access by session instead.
    if (error instanceof GuestQcServiceError && error.code === "GUEST_UNAUTHORIZED") {
      const owned = await loadGuestById(admin, guestId).catch(() => null)
      if (owned?.status === "claimed" && owned.claimed_by === userId) {
        return { alreadyClaimed: true }
      }
    }
    throw error
  }

  if (row.status === "claimed") {
    if (row.claimed_by === userId) {
      return { alreadyClaimed: true }
    }
    throw new GuestQcServiceError("Already claimed by another account", 403, "GUEST_CLAIMED")
  }

  // claim_pending only exists on rows left over from the old two-step claim.
  if (row.status !== "active" && row.status !== "claim_pending") {
    throw new GuestQcServiceError("Nothing to claim yet", 409, "GUEST_UNAUTHORIZED")
  }

  const nowIso = new Date().toISOString()
  // Burn the token: the cookie can never authorize this row again.
  const burnedTokenHash = hashGuestQcTokenHex(randomBytes(32).toString("base64url"))

  const { data: claimed, error: claimError } = await admin
    .from("guest_quick_analyses")
    .update({
      status: "claimed",
      claimed_by: userId,
      claimed_at: nowIso,
      claim_pending_at: null,
      claim_attempts: row.claim_attempts + 1,
      token_hash: burnedTokenHash,
      one_time_export_status: "available",
      updated_at: nowIso,
    })
    .eq("id", guestId)
    .in("status", ["active", "claim_pending"])
    .select("id")
    .maybeSingle()

  if (claimError || !claimed) {
    const again = await loadGuestById(admin, guestId).catch(() => null)
    if (again?.status === "claimed" && again.claimed_by === userId) {
      return { alreadyClaimed: true }
    }
    await recordGuestQcEvent(admin, {
      eventType: "claim_fail",
      guestAnalysisId: guestId,
      ip,
      meta: { stage: "claim" },
    })
    throw new GuestQcServiceError("Unable to claim this try", 409, "CLAIM_FAILED", claimError)
  }

  await recordGuestQcEvent(admin, {
    eventType: "claim_ok",
    guestAnalysisId: guestId,
    ip,
  })

  return { alreadyClaimed: false }
}

/**
 * Copy the user's claimed, not-yet-adopted tries into a workspace's Quick
 * Analysis. Caller must have checked the user may run QC in that workspace.
 * Idempotent: quick_analyses.source_guest_analysis_id is unique.
 */
export async function adoptClaimedGuestAnalyses(
  admin: SupabaseClient,
  userId: string,
  organizationId: string,
  options?: { guestId?: string }
): Promise<{ adopted: string[]; failed: number }> {
  let query = admin
    .from("guest_quick_analyses")
    .select(GUEST_ROW_COLUMNS)
    .eq("status", "claimed")
    .eq("claimed_by", userId)
    .is("claimed_quick_analysis_id", null)
    .order("claimed_at", { ascending: true })
    .limit(10)
  if (options?.guestId) {
    query = query.eq("id", options.guestId)
  }

  const { data, error } = await query
  if (error) {
    throw new GuestQcServiceError("Failed to load saved tries", 500, undefined, error)
  }

  const adopted: string[] = []
  let failed = 0
  for (const row of (data ?? []) as GuestQuickAnalysisRow[]) {
    try {
      const quickAnalysisId = await adoptOneGuestAnalysis(admin, row, userId, organizationId)
      if (quickAnalysisId) {
        adopted.push(quickAnalysisId)
        await recordGuestQcEvent(admin, {
          eventType: "adopt_ok",
          guestAnalysisId: row.id,
          meta: { quickAnalysisId },
        })
      }
    } catch (adoptError) {
      failed += 1
      console.error(
        "[Guest QC] adopt failed",
        row.id,
        adoptError instanceof Error ? adoptError.message : String(adoptError)
      )
      await recordGuestQcEvent(admin, {
        eventType: "adopt_fail",
        guestAnalysisId: row.id,
      })
    }
  }

  return { adopted, failed }
}

async function adoptOneGuestAnalysis(
  admin: SupabaseClient,
  row: GuestQuickAnalysisRow,
  userId: string,
  organizationId: string
): Promise<string | null> {
  const quickAnalysisId = randomUUID()
  const destPath = await copyGuestFileToQuickAnalysis(
    admin,
    row.storage_path,
    organizationId,
    quickAnalysisId,
    row.file_name
  )

  try {
    const { error: qaError } = await admin.from("quick_analyses").insert({
      id: quickAnalysisId,
      organization_id: organizationId,
      created_by: userId,
      file_name: row.file_name,
      storage_path: destPath,
      media_type: "image",
      page_count: 1,
      source_guest_analysis_id: row.id,
    })

    if (qaError) {
      // Unique source_guest_analysis_id: a concurrent call already adopted it.
      if (qaError.code === "23505") {
        await removeQuickAnalysisObject(admin, destPath)
        return null
      }
      throw qaError
    }

    await copyGuestRunsToQuickAnalysis(admin, row.id, quickAnalysisId, userId)

    const nowIso = new Date().toISOString()
    const { data: linked, error: linkError } = await admin
      .from("guest_quick_analyses")
      .update({
        claimed_quick_analysis_id: quickAnalysisId,
        adopted_at: nowIso,
        updated_at: nowIso,
      })
      .eq("id", row.id)
      .eq("status", "claimed")
      .is("claimed_quick_analysis_id", null)
      .select("id")
      .maybeSingle()

    if (linkError || !linked) {
      throw linkError ?? new Error("Try was adopted or changed concurrently")
    }
  } catch (error) {
    await admin.from("quick_analyses").delete().eq("id", quickAnalysisId)
    await removeQuickAnalysisObject(admin, destPath)
    throw error
  }

  // Best-effort: the file now lives in the workspace.
  await removeGuestObject(admin, row.storage_path)
  return quickAnalysisId
}

async function copyGuestRunsToQuickAnalysis(
  admin: SupabaseClient,
  guestId: string,
  quickAnalysisId: string,
  userId: string
): Promise<void> {
  // Any error throws, so adoptOneGuestAnalysis rolls back (the quick_analyses
  // delete cascades to runs and suggestions) and the try can be adopted later.
  const { data: runs, error: runsError } = await admin
    .from("guest_quick_analysis_runs")
    .select(
      "id, page_number, analysis_type, status, image_width, image_height, raw_response"
    )
    .eq("guest_quick_analysis_id", guestId)

  if (runsError) throw runsError

  for (const run of runs ?? []) {
    const { data: newRun, error } = await admin
      .from("quick_analysis_runs")
      .insert({
        quick_analysis_id: quickAnalysisId,
        page_number: run.page_number,
        analysis_type: run.analysis_type,
        status: run.status,
        image_width: run.image_width,
        image_height: run.image_height,
        raw_response: run.raw_response,
        created_by: userId,
      })
      .select("id")
      .single()

    if (error || !newRun) throw error ?? new Error("Failed to copy a Quick QC run")

    const { data: suggestions, error: suggestionsError } = await admin
      .from("guest_quick_analysis_suggestions")
      .select(
        "page_number, analysis_type, label, description, bbox_x1, bbox_y1, bbox_x2, bbox_y2, severity, sort_order, ignored"
      )
      .eq("run_id", run.id)

    if (suggestionsError) throw suggestionsError

    if (suggestions?.length) {
      const { error: insertError } = await admin.from("quick_analysis_suggestions").insert(
        suggestions.map((s) => ({
          ...s,
          run_id: newRun.id,
          quick_analysis_id: quickAnalysisId,
        }))
      )
      if (insertError) throw insertError
    }
  }
}

export async function reserveGuestExport(
  admin: SupabaseClient,
  guestId: string,
  userId: string,
  ip: string
): Promise<{
  reservationId: string
  fileUrl: string
  fileName: string
  suggestions: AISuggestion[]
}> {
  const row = await assertClaimedOwnerAccess(admin, guestId, userId)

  const { data, error } = await admin.rpc("guest_try_export_reserve", {
    p_guest_id: guestId,
    p_user_id: userId,
  })

  if (error) {
    throw new GuestQcServiceError("Failed to reserve export", 500, undefined, error)
  }

  const result = Array.isArray(data) ? data[0] : data
  if (!result?.ok || !result.reservation_id) {
    throw new GuestQcServiceError(
      result?.code === "EXPORT_CONSUMED"
        ? "Your free download was already used"
        : result?.code === "EXPORT_IN_PROGRESS"
          ? "A download is already in progress"
          : "Download is not available",
      409,
      result?.code || "EXPORT_UNAVAILABLE"
    )
  }

  // Re-read after reserving: an adoption that finished meanwhile moved the
  // file into the workspace and deleted the guest copy.
  const fresh = await loadGuestById(admin, guestId).catch(() => row)
  const fileUrl = await resolveGuestFileUrl(admin, fresh)
  if (!fileUrl) {
    await admin.rpc("guest_try_export_release", {
      p_guest_id: guestId,
      p_user_id: userId,
      p_reservation_id: result.reservation_id,
    })
    throw new GuestQcServiceError("Failed to prepare download", 502)
  }

  await recordGuestQcEvent(admin, {
    eventType: "export_reserved",
    guestAnalysisId: guestId,
    ip,
  })

  return {
    reservationId: result.reservation_id,
    fileUrl,
    fileName: row.file_name,
    suggestions: await fetchGuestMappedSuggestions(admin, guestId),
  }
}

export async function consumeGuestExport(
  admin: SupabaseClient,
  guestId: string,
  userId: string,
  reservationId: string,
  ip: string
): Promise<void> {
  await assertClaimedOwnerAccess(admin, guestId, userId)
  const { data, error } = await admin.rpc("guest_try_export_consume", {
    p_guest_id: guestId,
    p_user_id: userId,
    p_reservation_id: reservationId,
  })
  if (error) {
    throw new GuestQcServiceError("Failed to finalize download", 500, undefined, error)
  }
  const result = Array.isArray(data) ? data[0] : data
  if (!result?.ok) {
    throw new GuestQcServiceError("Download reservation expired", 409, "EXPORT_UNAVAILABLE")
  }
  await recordGuestQcEvent(admin, {
    eventType: "export_consumed",
    guestAnalysisId: guestId,
    ip,
  })
}

export async function releaseGuestExport(
  admin: SupabaseClient,
  guestId: string,
  userId: string,
  reservationId: string,
  ip: string
): Promise<void> {
  await assertClaimedOwnerAccess(admin, guestId, userId)
  await admin.rpc("guest_try_export_release", {
    p_guest_id: guestId,
    p_user_id: userId,
    p_reservation_id: reservationId,
  })
  await recordGuestQcEvent(admin, {
    eventType: "export_released",
    guestAnalysisId: guestId,
    ip,
  })
}

export function toGuestQcHttpError(error: unknown): GuestQcServiceError {
  if (error instanceof GuestQcServiceError) return error
  if (error instanceof GuestQcRateLimitError) {
    return new GuestQcServiceError(error.message, error.status, error.code)
  }
  if (error instanceof GuestQcFileError) {
    return new GuestQcServiceError(error.message, 400, error.code)
  }
  if (error instanceof GuestQcStorageError) {
    // Storage messages are internal (bucket/key details); keep them in logs.
    return new GuestQcServiceError(
      "File storage didn’t respond. Try again.",
      error.status,
      undefined,
      error
    )
  }
  if (error instanceof InferenceApiError) {
    return new GuestQcServiceError(
      error.message,
      error.status ?? 502,
      error.code,
      error
    )
  }
  return new GuestQcServiceError("Something went wrong. Try again.", 500, undefined, error)
}
