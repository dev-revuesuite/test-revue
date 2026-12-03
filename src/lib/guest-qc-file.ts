import path from "node:path"

import {
  GUEST_QC_IMAGE_EXTENSIONS,
  GUEST_QC_IMAGE_MIMES,
  GUEST_QC_MAX_FILE_BYTES,
} from "@/lib/guest-qc-constants"

export class GuestQcFileError extends Error {
  constructor(
    message: string,
    readonly code: "FILE_REJECTED" = "FILE_REJECTED"
  ) {
    super(message)
    this.name = "GuestQcFileError"
  }
}

const MAX_FILE_NAME_LENGTH = 180

/**
 * Turns any upload name into a safe Supabase Storage key segment.
 * Storage rejects brackets and most other symbols ("Invalid key"), so they
 * become "_". Repeated dots collapse to one (no ".." path tricks), and long
 * names keep their extension so the type check still works.
 */
export function sanitizeGuestFileName(fileName: string): string {
  const base = path.basename(fileName.replace(/\\/g, "/")).trim()
  const cleaned = base
    .replace(/[^\w.\- ()]+/g, "_")
    .replace(/\.{2,}/g, ".")
    .replace(/^[.\s]+/, "")
    .trim()
  if (!cleaned || cleaned === ".") {
    throw new GuestQcFileError("Invalid file name")
  }
  if (cleaned.length <= MAX_FILE_NAME_LENGTH) return cleaned

  const ext = path.extname(cleaned).slice(0, 10)
  return cleaned.slice(0, MAX_FILE_NAME_LENGTH - ext.length) + ext
}

export function assertGuestImageFileMeta(input: {
  fileName: string
  mimeType: string
  byteSize: number
}): { safeName: string; ext: string; mimeType: string } {
  const safeName = sanitizeGuestFileName(input.fileName)
  const ext = path.extname(safeName).toLowerCase()

  if (!GUEST_QC_IMAGE_EXTENSIONS.has(ext)) {
    throw new GuestQcFileError("Only PNG, JPG, or WebP images are allowed for Quick QC try")
  }

  const mime = (input.mimeType || "").toLowerCase().split(";")[0]?.trim()
  if (!GUEST_QC_IMAGE_MIMES.has(mime)) {
    throw new GuestQcFileError("Unsupported image type")
  }

  // Extension ↔ MIME consistency
  if (ext === ".png" && mime !== "image/png") {
    throw new GuestQcFileError("File type does not match extension")
  }
  if ((ext === ".jpg" || ext === ".jpeg") && mime !== "image/jpeg") {
    throw new GuestQcFileError("File type does not match extension")
  }
  if (ext === ".webp" && mime !== "image/webp") {
    throw new GuestQcFileError("File type does not match extension")
  }

  if (!Number.isFinite(input.byteSize) || input.byteSize <= 0) {
    throw new GuestQcFileError("Invalid file size")
  }
  if (input.byteSize > GUEST_QC_MAX_FILE_BYTES) {
    throw new GuestQcFileError("File is larger than 50MB")
  }

  return { safeName, ext, mimeType: mime }
}

/** Magic-byte check for jpeg/png/webp. Rejects PDF and other payloads. */
export function assertGuestImageMagicBytes(buffer: Buffer): string {
  if (buffer.byteLength < 12) {
    throw new GuestQcFileError("File is too small or corrupted")
  }

  // PDF — explicitly ineligible for guest QC
  if (
    buffer[0] === 0x25 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x44 &&
    buffer[3] === 0x46
  ) {
    throw new GuestQcFileError("PDFs are not eligible for Quick QC try")
  }

  // PNG
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return "image/png"
  }

  // JPEG
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg"
  }

  // WebP: RIFF....WEBP
  if (
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  ) {
    return "image/webp"
  }

  throw new GuestQcFileError("Unrecognized or unsupported image file")
}
