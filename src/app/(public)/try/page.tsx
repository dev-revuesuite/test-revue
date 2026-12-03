import { redirect } from "next/navigation"

import { GuestQcUpload } from "@/components/guest-qc/guest-qc-upload"
import { resolveGuestTryAccess } from "@/lib/guest-qc-access"
import { createAdminClient } from "@/lib/supabase/admin"
import { createClient } from "@/lib/supabase/server"

export const dynamic = "force-dynamic"

export default async function GuestTryPage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  // Signed-in users who haven't finished onboarding can try too; onboarded
  // users go to in-app Quick AI Analysis.
  const access = await resolveGuestTryAccess(supabase, createAdminClient(), user)
  if (access.kind === "redirect") {
    redirect(access.to)
  }

  return <GuestQcUpload signedIn={Boolean(user)} />
}
