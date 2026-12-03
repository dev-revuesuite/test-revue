import { createHash } from "node:crypto"

/**
 * Best-effort client IP on Vercel. Prefer the platform header; fall back to
 * the left-most X-Forwarded-For hop only as a last resort.
 */
export function getRequestIp(request: Request): string {
  const vercel = request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim()
  if (vercel) return vercel

  const realIp = request.headers.get("x-real-ip")?.trim()
  if (realIp) return realIp

  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
  if (forwarded) return forwarded

  return "unknown"
}

export function hashIp(ip: string): Buffer {
  return createHash("sha256").update(ip, "utf8").digest()
}
