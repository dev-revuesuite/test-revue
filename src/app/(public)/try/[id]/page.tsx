import { GUEST_CHECKS, type GuestCheckType } from "@/components/guest-qc/guest-qc-checks"
import { GuestQcWorkspace } from "@/components/guest-qc/guest-qc-workspace"
import { createClient } from "@/lib/supabase/server"

export const dynamic = "force-dynamic"

export default async function GuestTryDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ run?: string | string[] }>
}) {
  const [{ id }, { run }] = await Promise.all([params, searchParams])
  // Checks picked on the upload page (?run=spelling,spacing). Unknown values are dropped.
  const requested = (Array.isArray(run) ? run.join(",") : run ?? "").split(",")
  const autoRun = GUEST_CHECKS.map((c) => c.type).filter((t): t is GuestCheckType =>
    requested.includes(t)
  )
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  let onboarded = false
  if (user) {
    const { data: profile } = await supabase
      .from("profiles")
      .select("onboarded")
      .eq("id", user.id)
      .maybeSingle()
    // Same rule as resolveGuestTryAccess: only an explicit false means "not yet".
    onboarded = profile?.onboarded !== false
  }

  return (
    <GuestQcWorkspace
      guestId={id}
      signedIn={Boolean(user)}
      onboarded={onboarded}
      autoRun={autoRun}
    />
  )
}
