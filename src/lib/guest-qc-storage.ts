import type { SupabaseClient } from "@supabase/supabase-js"

import {
  GUEST_QC_BUCKET,
  GUEST_QC_MAX_FILE_BYTES,
  GUEST_QC_READ_URL_TTL_SECONDS,
  GUEST_QC_UPLOAD_URL_TTL_SECONDS,
} from "@/lib/guest-qc-constants"
import { QUICK_ANALYSIS_BUCKET } from "@/lib/quick-analysis-storage"

export class GuestQcStorageError extends Error {
  constructor(
    message: string,
    readonly status: number = 500
  ) {
    super(message)
    this.name = "GuestQcStorageError"
  }
}

export function buildGuestStoragePath(guestId: string, safeFileName: string): string {
  return `${guestId}/${safeFileName}`
}

export async function createGuestUploadSignedUrl(
  admin: SupabaseClient,
  storagePath: string
): Promise<{ signedUrl: string; token: string; path: string }> {
  const { data, error } = await admin.storage
    .from(GUEST_QC_BUCKET)
    .createSignedUploadUrl(storagePath)

  if (error || !data?.signedUrl || !data.token) {
    throw new GuestQcStorageError(
      error?.message || "Failed to create guest upload URL",
      502
    )
  }

  void GUEST_QC_UPLOAD_URL_TTL_SECONDS
  return {
    signedUrl: data.signedUrl,
    token: data.token,
    path: data.path || storagePath,
  }
}

export async function createGuestReadSignedUrl(
  admin: SupabaseClient,
  storagePath: string,
  ttlSeconds = GUEST_QC_READ_URL_TTL_SECONDS
): Promise<string> {
  const { data, error } = await admin.storage
    .from(GUEST_QC_BUCKET)
    .createSignedUrl(storagePath, ttlSeconds)

  if (error || !data?.signedUrl) {
    throw new GuestQcStorageError(
      error?.message || "Failed to create guest read URL",
      502
    )
  }
  return data.signedUrl
}

export async function downloadGuestFile(
  admin: SupabaseClient,
  storagePath: string
): Promise<Buffer> {
  const { data, error } = await admin.storage
    .from(GUEST_QC_BUCKET)
    .download(storagePath)

  if (error || !data) {
    throw new GuestQcStorageError(
      error?.message || "Failed to download guest file",
      502
    )
  }

  const buffer = Buffer.from(await data.arrayBuffer())
  if (buffer.byteLength === 0) {
    throw new GuestQcStorageError("Guest file is empty", 400)
  }
  if (buffer.byteLength > GUEST_QC_MAX_FILE_BYTES) {
    throw new GuestQcStorageError("Guest file exceeds 50 MB limit", 413)
  }
  return buffer
}

export async function removeGuestObject(
  admin: SupabaseClient,
  storagePath: string
): Promise<void> {
  if (!storagePath) return
  const { error } = await admin.storage.from(GUEST_QC_BUCKET).remove([storagePath])
  if (error) {
    console.error("[Guest QC] failed to remove guest object", error.message)
  }
}

export async function copyGuestFileToQuickAnalysis(
  admin: SupabaseClient,
  guestStoragePath: string,
  destOrgId: string,
  destQuickAnalysisId: string,
  safeFileName: string
): Promise<string> {
  const destPath = `${destOrgId}/${destQuickAnalysisId}/${safeFileName}`
  const buffer = await downloadGuestFile(admin, guestStoragePath)

  const { error } = await admin.storage
    .from(QUICK_ANALYSIS_BUCKET)
    .upload(destPath, buffer, {
      upsert: false,
      contentType: inferMime(safeFileName),
    })

  if (error) {
    throw new GuestQcStorageError(
      error.message || "Failed to copy guest file into workspace",
      502
    )
  }

  return destPath
}

export async function removeQuickAnalysisObject(
  admin: SupabaseClient,
  storagePath: string
): Promise<void> {
  if (!storagePath) return
  const { error } = await admin.storage
    .from(QUICK_ANALYSIS_BUCKET)
    .remove([storagePath])
  if (error) {
    console.error("[Guest QC] failed to remove orphan quick object", error.message)
  }
}

function inferMime(filename: string): string {
  const lower = filename.toLowerCase()
  if (lower.endsWith(".png")) return "image/png"
  if (lower.endsWith(".webp")) return "image/webp"
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg"
  return "application/octet-stream"
}
