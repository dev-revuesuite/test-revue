import { appRoute } from "@/lib/base-path"

/**
 * Safe post-auth return paths. Only allow guest Quick QC resume under /try/[id].
 * Anything else falls back to the caller default.
 */
export function sanitizeAuthNextPath(
  raw: string | null | undefined,
  fallback = "/studio"
): string {
  if (!raw) return fallback
  let path = raw.trim()
  try {
    if (path.startsWith("http://") || path.startsWith("https://")) {
      path = new URL(path).pathname
    }
  } catch {
    return fallback
  }

  path = appRoute(path)
  // Guest Quick QC resume (pre-onboarding allowed).
  if (/^\/try\/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(path)) {
    return path
  }

  // Password recovery etc. already handled elsewhere; allow a few known paths.
  if (path === "/update-password" || path === "/studio" || path === "/quick-analysis") {
    return path
  }

  return fallback
}

export function isGuestTryNextPath(path: string): boolean {
  return /^\/try\/[0-9a-f-]{36}$/i.test(appRoute(path))
}
