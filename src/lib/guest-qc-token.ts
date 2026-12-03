import { createHash, randomBytes, timingSafeEqual } from "node:crypto"

import { APP_BASE_PATH } from "@/lib/base-path"
import {
  GUEST_QC_COOKIE,
  GUEST_QC_TTL_HOURS,
} from "@/lib/guest-qc-constants"

/** Cryptographically secure guest token (≥ 256 bits), base64url. */
export function generateGuestQcToken(): string {
  return randomBytes(32).toString("base64url")
}

/** SHA-256 digest — never store the raw token. */
export function hashGuestQcToken(token: string): Buffer {
  return createHash("sha256").update(token, "utf8").digest()
}

/** Persist SHA-256 as lowercase hex text (PostgREST-safe; bytea via JS is unreliable). */
export function hashGuestQcTokenHex(token: string): string {
  return hashGuestQcToken(token).toString("hex")
}

export function sha256Hex(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex")
}

/**
 * Decode stored token hash to 32 raw bytes.
 * Supports:
 * - text hex (preferred): "a1b2…64 chars"
 * - legacy bytea readback of that hex (`\x` + hex(ascii(hex)))
 * - raw 32-byte hex (`\x` + 64 hex chars of digest)
 */
export function decodeTokenHash(value: unknown): Buffer | null {
  if (value == null) return null
  if (Buffer.isBuffer(value)) {
    return normalizeHashBuffer(value)
  }
  if (value instanceof Uint8Array) {
    return normalizeHashBuffer(Buffer.from(value))
  }
  if (typeof value !== "string") return null

  let hex = value.trim()
  if (hex.startsWith("\\x") || hex.startsWith("\\\\x")) {
    hex = hex.replace(/^\\+x/, "")
  }
  if (!/^[0-9a-f]+$/i.test(hex) || hex.length % 2 !== 0) return null

  // Preferred: plain sha256 hex text.
  if (hex.length === 64) {
    return Buffer.from(hex, "hex")
  }

  // Legacy: bytea column stored the UTF-8 bytes of a 64-char hex string
  // (PostgREST text→bytea cast). Hex-decoding once yields the ascii hex.
  const once = Buffer.from(hex, "hex")
  const asAscii = once.toString("utf8")
  if (/^[0-9a-f]{64}$/i.test(asAscii)) {
    return Buffer.from(asAscii, "hex")
  }
  return normalizeHashBuffer(once)
}

function normalizeHashBuffer(buf: Buffer): Buffer | null {
  if (buf.length === 32) return buf
  const asAscii = buf.toString("utf8")
  if (/^[0-9a-f]{64}$/i.test(asAscii)) {
    return Buffer.from(asAscii, "hex")
  }
  return null
}

export function guestQcTokenHashesEqual(a: Buffer, b: Buffer): boolean {
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

export function parseGuestQcCookieValue(
  raw: string | undefined | null
): { guestId: string; token: string } | null {
  if (!raw) return null
  const parts = raw.split(".")
  if (parts.length !== 2) return null
  const [guestId, token] = parts
  if (!guestId || !token) return null
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      guestId
    )
  ) {
    return null
  }
  return { guestId, token }
}

export function formatGuestQcCookieValue(guestId: string, token: string): string {
  return `${guestId}.${token}`
}

export function guestQcCookieOptions(maxAgeSeconds = GUEST_QC_TTL_HOURS * 3600) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: APP_BASE_PATH || "/",
    maxAge: maxAgeSeconds,
  }
}

export function clearGuestQcCookieOptions() {
  return {
    ...guestQcCookieOptions(0),
    maxAge: 0,
  }
}

export { GUEST_QC_COOKIE }
