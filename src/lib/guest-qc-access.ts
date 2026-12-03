import type { SupabaseClient, User } from "@supabase/supabase-js"

import { adoptClaimedGuestAnalyses } from "@/lib/guest-qc-service"
import { getUserRole } from "@/lib/get-user-role"
import { PermissionDeniedError, requirePermission } from "@/lib/require-permission"

/**
 * Who may start a new public Quick QC try:
 * - signed out: yes
 * - signed in but not onboarded, with no saved try yet: yes (people who
 *   signed up earlier and stopped at onboarding are the main audience)
 * - signed in, not onboarded, already saved a try: back to that try
 * - onboarded: use in-app Quick AI Analysis instead
 */
export type GuestTryAccess =
  | { kind: "allowed" }
  | { kind: "redirect"; to: string; reason: "onboarded" | "client" | "saved_try" }

export async function resolveGuestTryAccess(
  supabase: SupabaseClient,
  admin: SupabaseClient,
  user: Pick<User, "id"> | null
): Promise<GuestTryAccess> {
  if (!user) return { kind: "allowed" }

  const { data: profile } = await supabase
    .from("profiles")
    .select("onboarded")
    .eq("id", user.id)
    .maybeSingle()

  if (profile?.onboarded === false) {
    const { data: saved } = await admin
      .from("guest_quick_analyses")
      .select("id")
      .eq("status", "claimed")
      .eq("claimed_by", user.id)
      .order("claimed_at", { ascending: false })
      .limit(1)
      .maybeSingle()

    if (saved?.id) {
      return { kind: "redirect", to: `/try/${saved.id}`, reason: "saved_try" }
    }
    return { kind: "allowed" }
  }

  const { role } = await getUserRole(supabase, user.id)
  if (role === "client") {
    return { kind: "redirect", to: "/client-portal", reason: "client" }
  }
  return { kind: "redirect", to: "/quick-analysis", reason: "onboarded" }
}

/**
 * Move the user's saved tries into their active workspace once they are
 * onboarded and allowed to run QC there. Safe to call repeatedly.
 */
export async function adoptGuestTriesForUser(
  supabase: SupabaseClient,
  admin: SupabaseClient,
  userId: string,
  options?: { guestId?: string }
): Promise<{
  adopted: number
  failed: number
  skipped?: "not_onboarded" | "no_permission"
}> {
  const { data: profile } = await supabase
    .from("profiles")
    .select("onboarded")
    .eq("id", userId)
    .maybeSingle()

  if (!profile?.onboarded) {
    return { adopted: 0, failed: 0, skipped: "not_onboarded" }
  }

  let organizationId: string
  try {
    ;({ organizationId } = await requirePermission(supabase, userId, "quality_check_tool"))
  } catch (error) {
    if (error instanceof PermissionDeniedError) {
      return { adopted: 0, failed: 0, skipped: "no_permission" }
    }
    throw error
  }

  const result = await adoptClaimedGuestAnalyses(admin, userId, organizationId, options)
  return { adopted: result.adopted.length, failed: result.failed }
}
