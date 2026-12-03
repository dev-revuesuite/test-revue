"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { Check, Clock, MonitorSmartphone, UserX } from "lucide-react"

import type { AISuggestion } from "@/components/communication/comments-panel"
import {
  GuestQcCheckStep,
  type GuestCheckRun,
  type GuestDownloadState,
} from "@/components/guest-qc/guest-qc-check-step"
import {
  GUEST_CHECKS,
  guestCheckLabel,
  issueCountLabel,
  orderSuggestionsByCheck,
  type GuestCheckType,
} from "@/components/guest-qc/guest-qc-checks"
import { GuestQcHeaderLink, GuestQcShell } from "@/components/guest-qc/guest-qc-shell"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { apiPath, appRoute, withBasePath } from "@/lib/base-path"
import { downloadCreativeInBrowser } from "@/lib/download-creative-client"
import {
  downloadCreativeWithAiBoxesInBrowser,
  filterExportableAiSuggestions,
} from "@/lib/export-creative-with-ai-boxes"

interface GuestPayload {
  id: string
  status: string
  fileName: string
  fileUrl: string | null
  runsUsed: number
  runsRemaining: number
  expiresAt: string
  suggestions: AISuggestion[]
  checksRun?: GuestCheckRun[]
  oneTimeExportStatus?: string | null
}

type LoadState =
  | { kind: "loading" }
  | { kind: "ready"; data: GuestPayload }
  | { kind: "error"; reason: "expired" | "unavailable" | "claimed" | "failed" }

class GuestFetchError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string
  ) {
    super(message)
  }
}

/** Same-tab memory that the visitor left for signup/login to download this try. */
const PENDING_DOWNLOAD_KEY = "revue_guest_qc_pending_download"

function rememberPendingDownload(guestId: string) {
  try {
    window.sessionStorage.setItem(PENDING_DOWNLOAD_KEY, guestId)
  } catch {
    // Storage blocked: the user just opens Download again.
  }
}

function takePendingDownload(guestId: string): boolean {
  try {
    if (window.sessionStorage.getItem(PENDING_DOWNLOAD_KEY) !== guestId) return false
    window.sessionStorage.removeItem(PENDING_DOWNLOAD_KEY)
    return true
  } catch {
    return false
  }
}

async function postJson<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(apiPath(path), {
    method: "POST",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const payload = (await response.json().catch(() => null)) as
    | (T & { error?: string; code?: string })
    | null
  if (!response.ok) {
    throw new GuestFetchError(
      payload?.error || "Something went wrong. Try again.",
      response.status,
      payload?.code
    )
  }
  return payload as T
}

const CHECK_ERROR_COPY: Record<string, string> = {
  QC_BUSY: "The checker is busy right now. Try again in a minute.",
  QC_UNAVAILABLE: "The checker is unavailable right now. Try again in a few minutes.",
  QC_PAGE_UNREADABLE: "We couldn’t read the text in this image.",
  QC_PAGE_TOO_LARGE: "This image is too large to check.",
  RATE_LIMITED: "Too many checks from this network today. Try again tomorrow.",
}

export function GuestQcWorkspace({
  guestId,
  signedIn,
  onboarded,
  autoRun = [],
}: {
  guestId: string
  signedIn: boolean
  onboarded: boolean
  /** Checks picked on the upload page; run once, right after the first load. */
  autoRun?: GuestCheckType[]
}) {
  const autoRunStarted = useRef(false)
  /** Background move of saved tries into the workspace; Download waits for it. */
  const adoptRequest = useRef<Promise<unknown> | null>(null)
  const [load, setLoad] = useState<LoadState>({ kind: "loading" })
  /** Signed out and clicked Download: ask them to sign up. */
  const [authOpen, setAuthOpen] = useState(false)
  /** Shown once after a successful download: offer the free trial. */
  const [trialOpen, setTrialOpen] = useState(false)
  const [running, setRunning] = useState<GuestCheckType | null>(null)
  const [checkError, setCheckError] = useState<{ type: GuestCheckType; message: string } | null>(
    null
  )
  const [announcement, setAnnouncement] = useState("")
  const [downloadState, setDownloadState] = useState<GuestDownloadState>("ready")
  const [downloadError, setDownloadError] = useState<string | null>(null)

  const nextPath = `/try/${guestId}`

  const refresh = useCallback(async (): Promise<GuestPayload> => {
    const response = await fetch(apiPath(`/api/guest-qc/${guestId}`), { cache: "no-store" })
    const body = (await response.json().catch(() => null)) as
      | (GuestPayload & { error?: string; code?: string })
      | null
    if (!response.ok || !body) {
      throw new GuestFetchError(body?.error || "Failed to load", response.status, body?.code)
    }
    setLoad({ kind: "ready", data: body })
    return body
  }, [guestId])

  /** Runs one check. Returns false if it failed (or the try is gone). */
  const executeCheck = async (type: GuestCheckType): Promise<boolean> => {
    setRunning(type)
    setCheckError(null)
    setAnnouncement(`Running ${guestCheckLabel(type)} check`)
    try {
      await postJson(`/api/guest-qc/${guestId}/analyze`, { analysisType: type })
      const next = await refresh()
      const count = next.checksRun?.find((r) => r.type === type)?.issueCount ?? 0
      setAnnouncement(`${guestCheckLabel(type)} check done: ${issueCountLabel(count).toLowerCase()}`)
      return true
    } catch (error) {
      const code = error instanceof GuestFetchError ? error.code : undefined
      if (error instanceof GuestFetchError && error.status === 410) {
        setLoad({ kind: "error", reason: "expired" })
        return false
      }
      const message =
        (code && CHECK_ERROR_COPY[code]) ||
        (error instanceof Error ? error.message : "The check didn’t finish.")
      setCheckError({ type, message })
      setAnnouncement(`${guestCheckLabel(type)} check failed`)
      // The run is refunded server-side; refresh so the meter is right.
      void refresh().catch(() => null)
      return false
    } finally {
      setRunning(null)
    }
  }

  /**
   * Claim (saves the try to the account) → reserve the one free download →
   * draw the boxes in the browser → mark it used. Released on any failure.
   */
  const startDownload = async (current: GuestPayload) => {
    setDownloadError(null)
    setDownloadState("downloading")
    let reservationId: string | null = null
    try {
      // Adoption deletes the guest copy of the file when it finishes; let it
      // finish first so the download link points at the file's final home.
      if (adoptRequest.current) await adoptRequest.current
      if (current.status !== "claimed") {
        await postJson(`/api/guest-qc/${guestId}/claim`)
        await refresh()
      }

      const reserved = await postJson<{
        reservationId?: string
        fileUrl?: string
        fileName?: string
        suggestions?: AISuggestion[]
      }>(`/api/guest-qc/${guestId}/export/reserve`)
      if (!reserved.reservationId || !reserved.fileUrl) {
        throw new Error("We couldn’t start the download. Try again.")
      }
      reservationId = reserved.reservationId

      const creativeName = reserved.fileName || current.fileName || "quick-qc"
      const exportable = filterExportableAiSuggestions(
        reserved.suggestions ?? current.suggestions.filter((s) => !s.ignored)
      )
      if (exportable.length > 0) {
        await downloadCreativeWithAiBoxesInBrowser({
          imageUrl: reserved.fileUrl,
          mediaType: "image",
          creativeName,
          currentPage: 1,
          aiSuggestions: orderSuggestionsByCheck(exportable),
        })
      } else {
        await downloadCreativeInBrowser(reserved.fileUrl, { creativeName, mediaType: "image" })
      }

      await postJson(`/api/guest-qc/${guestId}/export/consume`, { reservationId })
      reservationId = null
      setDownloadState("downloaded")
      setTrialOpen(true)
      void refresh().catch(() => null)
    } catch (error) {
      if (reservationId) {
        await postJson(`/api/guest-qc/${guestId}/export/release`, { reservationId }).catch(
          () => null
        )
      }
      if (error instanceof GuestFetchError && error.code === "GUEST_CLAIMED") {
        setLoad({ kind: "error", reason: "claimed" })
        return
      }
      if (error instanceof GuestFetchError && error.code === "EXPORT_CONSUMED") {
        setDownloadState("used")
        return
      }
      setDownloadError(
        error instanceof Error ? error.message : "The download didn’t finish. Try again."
      )
      setDownloadState("ready")
    }
  }

  useEffect(() => {
    let cancelled = false
    // Drop ?run= from the address right away (before any await), so a refresh
    // while the first check is still running can never start it twice.
    if (autoRun.length > 0 && window.location.search.includes("run=")) {
      window.history.replaceState(window.history.state, "", withBasePath(nextPath))
    }
    ;(async () => {
      try {
        const data = await refresh()
        if (cancelled) return
        if (data.oneTimeExportStatus === "consumed") setDownloadState("used")

        if (autoRun.length > 0 && !autoRunStarted.current) {
          autoRunStarted.current = true
          const already = new Set((data.checksRun ?? []).map((r) => r.type))
          const todo = autoRun
            .filter((t) => !already.has(t))
            .slice(0, data.status === "active" ? data.runsRemaining : 0)
          for (const type of todo) {
            if (cancelled) break
            const ok = await executeCheck(type)
            if (!ok) break
          }
        }
        if (signedIn) {
          // Onboarded users: move saved tries into the workspace. No-op before onboarding.
          adoptRequest.current = fetch(apiPath("/api/guest-qc/adopt"), { method: "POST" }).catch(
            () => null
          )
        }
        // Back from signup/login after clicking Download: start it for them.
        if (
          signedIn &&
          !cancelled &&
          takePendingDownload(guestId) &&
          data.oneTimeExportStatus !== "consumed" &&
          data.suggestions.some((s) => !s.ignored)
        ) {
          void startDownload(data)
        }
      } catch (error) {
        if (cancelled) return
        const status = error instanceof GuestFetchError ? error.status : 0
        setLoad({
          kind: "error",
          reason:
            status === 410
              ? "expired"
              : status === 401 || status === 404
                ? "unavailable"
                : "failed",
        })
      }
    })()
    return () => {
      cancelled = true
    }
    // autoRun is fixed for the page's life; the ref keeps it to one run.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guestId, refresh, signedIn])

  const data = load.kind === "ready" ? load.data : null

  const suggestions = useMemo(
    () => orderSuggestionsByCheck((data?.suggestions ?? []).filter((s) => !s.ignored)),
    [data?.suggestions]
  )
  const checksRun = useMemo(() => data?.checksRun ?? [], [data?.checksRun])

  const runCheck = (type: GuestCheckType) => {
    if (!data || running) return
    void executeCheck(type)
  }

  /** `download`: come back and start the download automatically. */
  const goToAuth = (kind: "signup" | "login", download: boolean) => {
    if (download) rememberPendingDownload(guestId)
    window.location.href = withBasePath(`/${kind}?next=${encodeURIComponent(nextPath)}`)
  }

  const handleDownloadClick = () => {
    if (!data || downloadState === "downloading") return
    if (!signedIn) {
      setAuthOpen(true)
      return
    }
    void startDownload(data)
  }

  const nextStep = onboarded
    ? { label: "Open Quick Analysis", href: appRoute("/quick-analysis") }
    : { label: "Start 14-day free trial", href: appRoute("/onboarding") }

  const headerActions = signedIn ? (
    onboarded ? (
      <GuestQcHeaderLink href={appRoute("/quick-analysis")}>Open Revue</GuestQcHeaderLink>
    ) : (
      <GuestQcHeaderLink href={appRoute("/onboarding")}>Finish setup</GuestQcHeaderLink>
    )
  ) : (
    <button
      type="button"
      onClick={() => goToAuth("login", false)}
      className="rounded-md px-2 py-1.5 text-sm font-medium text-zinc-600 underline-offset-4 hover:text-zinc-900 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#283ae5]"
    >
      Sign in
    </button>
  )

  if (load.kind === "error") {
    return (
      <GuestQcShell step={2}>
        <GuestQcEdgeState reason={load.reason} />
      </GuestQcShell>
    )
  }

  // Loaded, but there is no file to show (upload never finished, or the
  // file was removed): don't spin forever.
  if (load.kind === "ready" && !load.data.fileUrl) {
    return (
      <GuestQcShell step={2}>
        <GuestQcEdgeState reason="failed" />
      </GuestQcShell>
    )
  }

  if (!data || !data.fileUrl) {
    return (
      <GuestQcShell step={2} actions={headerActions}>
        <div
          role="status"
          aria-busy="true"
          className="flex flex-1 flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_380px]"
        >
          <span className="sr-only">Loading your check</span>
          <div className="flex h-[52svh] items-center justify-center border-b border-zinc-200 lg:h-auto lg:min-h-[70svh] lg:border-b-0 lg:border-r">
            <div className="h-[60%] w-[min(70vw,360px)] animate-pulse rounded-lg bg-zinc-200/70 motion-reduce:animate-none" />
          </div>
          <div className="space-y-3 bg-white p-5">
            <div className="h-6 w-32 animate-pulse rounded bg-zinc-200/70 motion-reduce:animate-none" />
            {GUEST_CHECKS.map((c) => (
              <div
                key={c.type}
                className="h-16 animate-pulse rounded-xl bg-zinc-100 motion-reduce:animate-none"
              />
            ))}
          </div>
        </div>
      </GuestQcShell>
    )
  }

  const saved = data.status === "claimed"
  const downloadDone = downloadState === "downloaded" || downloadState === "used"

  return (
    <GuestQcShell step={downloadDone ? 3 : 2} fill actions={headerActions}>
      <GuestQcCheckStep
        fileUrl={data.fileUrl}
        fileName={data.fileName}
        suggestions={suggestions}
        checksRun={checksRun}
        runsRemaining={data.runsRemaining}
        running={running}
        checkError={checkError}
        saved={saved}
        announcement={announcement}
        onRunCheck={runCheck}
        signedIn={signedIn}
        downloadState={downloadState}
        downloadError={downloadError}
        onDownload={handleDownloadClick}
        nextStep={nextStep}
      />

      <Dialog open={authOpen} onOpenChange={setAuthOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Create a free account to download</DialogTitle>
            <DialogDescription>
              Your file and results stay here. After you sign up you come straight back and the
              marked-up image downloads.
            </DialogDescription>
          </DialogHeader>
          <div className="mt-2 flex flex-col gap-3">
            <Button
              type="button"
              onClick={() => goToAuth("signup", true)}
              className="h-12 w-full bg-[#283ae5] text-base font-semibold text-white hover:bg-[#1f2ec0]"
            >
              Sign up free
            </Button>
            <p className="text-center text-sm text-zinc-600">
              Already have an account?{" "}
              <button
                type="button"
                onClick={() => goToAuth("login", true)}
                className="font-medium text-[#283ae5] underline-offset-4 hover:underline"
              >
                Log in
              </button>
            </p>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={trialOpen} onOpenChange={setTrialOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <span
              aria-hidden
              className="mb-2 flex h-10 w-10 items-center justify-center bg-[#DBFE52]"
            >
              <Check className="h-5 w-5 text-zinc-900" strokeWidth={2.5} />
            </span>
            <DialogTitle>Your image is downloading</DialogTitle>
            <DialogDescription>
              {onboarded
                ? "This file is also in Quick Analysis in your workspace."
                : "Want to keep checking? Start your 14-day free trial."}
            </DialogDescription>
          </DialogHeader>
          {onboarded ? null : (
            <ul className="space-y-2 text-sm text-zinc-700">
              {[
                "Run checks on PDFs and more images",
                "Review designs with your clients",
                "Keep this file and its results",
              ].map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <Check
                    className="mt-0.5 h-4 w-4 shrink-0 text-[#5f7a12]"
                    strokeWidth={2.5}
                    aria-hidden
                  />
                  {item}
                </li>
              ))}
            </ul>
          )}
          <DialogFooter className="mt-2 gap-2 sm:gap-2">
            <DialogClose asChild>
              <Button variant="outline">Not now</Button>
            </DialogClose>
            <Button asChild className="bg-[#283ae5] text-white hover:bg-[#1f2ec0]">
              <Link href={nextStep.href}>{nextStep.label}</Link>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </GuestQcShell>
  )
}

const EDGE_COPY = {
  expired: {
    icon: Clock,
    title: "This check has expired",
    body: "Files are deleted after 24 hours. Upload your image again to check it.",
  },
  unavailable: {
    icon: MonitorSmartphone,
    title: "This check isn’t available here",
    body: "Checks open only in the browser they were started in. If you saved it to an account, sign in to see it.",
  },
  claimed: {
    icon: UserX,
    title: "This check belongs to another account",
    body: "It was saved by someone else. You can start a new check with your own image.",
  },
  failed: {
    icon: Clock,
    title: "We couldn’t open this check",
    body: "Refresh the page to try again, or start a new check.",
  },
} as const

function GuestQcEdgeState({ reason }: { reason: keyof typeof EDGE_COPY }) {
  const { icon: Icon, title, body } = EDGE_COPY[reason]
  return (
    <div className="mx-auto flex w-full max-w-md flex-1 flex-col items-center px-5 pb-16 pt-16 text-center sm:pt-24">
      <span
        aria-hidden
        className="flex h-12 w-12 items-center justify-center rounded-xl bg-white ring-1 ring-zinc-200"
      >
        <Icon className="h-6 w-6 text-zinc-500" strokeWidth={1.75} />
      </span>
      <h1 className="mt-5 text-2xl font-semibold tracking-tight text-zinc-950">{title}</h1>
      <p className="mt-2 text-base text-zinc-600">{body}</p>
      <Button
        asChild
        className="mt-8 h-12 rounded-xl bg-[#283ae5] px-8 text-base font-semibold text-white hover:bg-[#1f2ec0]"
      >
        <Link href={appRoute("/try")}>Start a new check</Link>
      </Button>
      {reason === "unavailable" ? (
        <Link
          href={appRoute("/login")}
          className="mt-4 text-sm font-medium text-[#283ae5] underline-offset-4 hover:underline"
        >
          Sign in
        </Link>
      ) : null}
    </div>
  )
}
