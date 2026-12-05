"use client"

import { useRef, useState } from "react"
import Link from "next/link"
import { Check, Download, Loader2, Lock } from "lucide-react"

import type { AISuggestion } from "@/components/communication/comments-panel"
import { CanvasArea } from "@/components/communication/canvas-area"
import { ZoomControls } from "@/components/communication/zoom-controls"
import {
  GUEST_CHECKS,
  GUEST_FREE_CHECKS,
  guestCheckLabel,
  issueCountLabel,
  type GuestCheckType,
} from "@/components/guest-qc/guest-qc-checks"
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
import { appRoute } from "@/lib/base-path"
import { cn } from "@/lib/utils"

export interface GuestCheckRun {
  type: GuestCheckType
  issueCount: number
}

/** "used": this try's one free download is gone (now or earlier). */
export type GuestDownloadState = "ready" | "downloading" | "downloaded" | "used"

interface GuestQcCheckStepProps {
  fileUrl: string
  fileName: string
  /** Already ordered by check (see orderSuggestionsByCheck). */
  suggestions: AISuggestion[]
  checksRun: GuestCheckRun[]
  runsRemaining: number
  running: GuestCheckType | null
  checkError: { type: GuestCheckType; message: string } | null
  /** The try was saved to an account: results are read-only. */
  saved: boolean
  announcement: string
  onRunCheck: (type: GuestCheckType) => void
  signedIn: boolean
  downloadState: GuestDownloadState
  downloadError: string | null
  onDownload: () => void
  /** Shown after the free download: start the trial / open the app. */
  nextStep: { label: string; href: string }
}

/** Same colours CanvasArea uses for box badges, so list numbers match boxes. */
function severityBadgeClass(severity: AISuggestion["severity"]): string {
  if (severity === "error") return "bg-red-500"
  if (severity === "warning") return "bg-amber-500"
  return "bg-blue-500"
}

export function GuestQcCheckStep({
  fileUrl,
  fileName,
  suggestions,
  checksRun,
  runsRemaining,
  running,
  checkError,
  saved,
  announcement,
  onRunCheck,
  signedIn,
  downloadState,
  downloadError,
  onDownload,
  nextStep,
}: GuestQcCheckStepProps) {
  const [zoom, setZoom] = useState(100)
  const [highlightedId, setHighlightedId] = useState<string | null>(null)
  const [confirmRerun, setConfirmRerun] = useState<GuestCheckType | null>(null)
  const [mediaError, setMediaError] = useState<string | null>(null)

  const runByType = new Map(checksRun.map((run) => [run.type, run]))
  const outOfChecks = runsRemaining <= 0
  const hasRun = checksRun.length > 0
  const clean = hasRun && suggestions.length === 0
  const downloadDone = downloadState === "downloaded" || downloadState === "used"

  const imageRef = useRef<HTMLElement>(null)

  // On phones the list sits below the image, so the image has scrolled away
  // by the time an issue is tapped. Bring it back so the box is visible.
  const selectIssue = (id: string) => {
    const turningOn = highlightedId !== id
    setHighlightedId(turningOn ? id : null)
    if (!turningOn || window.matchMedia("(min-width: 1024px)").matches) return
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    imageRef.current?.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" })
  }

  const handleCardClick = (type: GuestCheckType) => {
    if (saved || running || outOfChecks) return
    if (runByType.has(type)) {
      setConfirmRerun(type)
      return
    }
    onRunCheck(type)
  }

  return (
    <div className="flex flex-1 flex-col lg:grid lg:min-h-0 lg:grid-cols-[minmax(0,1fr)_380px]">
      <section
        ref={imageRef}
        aria-label={`Your image: ${fileName}`}
        className="relative h-[42svh] min-h-[260px] scroll-mt-2 border-b border-zinc-200 lg:h-auto lg:min-h-0 lg:border-b-0 lg:border-r"
      >
        <CanvasArea
          zoom={zoom}
          selectedTool="pointer"
          imageUrl={fileUrl}
          mediaType="image"
          currentPage={1}
          pageCount={1}
          onZoomChange={setZoom}
          viewMode="ai"
          aiSuggestions={suggestions}
          aiAnalysisActive={running !== null}
          canRunAiAnalysis={false}
          framePaddingClassName="p-4 sm:p-8"
          mediaClassName="w-[min(80vw,340px)] sm:w-[440px] xl:w-[540px]"
          highlightedAiSuggestionId={highlightedId}
          onMediaError={(error) => setMediaError(error.message)}
        />
        {mediaError ? (
          <p
            role="alert"
            className="absolute inset-x-4 top-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
          >
            The image didn’t load. Refresh the page to try again.
          </p>
        ) : null}
        <ZoomControls
          zoom={zoom}
          onZoomIn={() => setZoom((z) => Math.min(z + 10, 200))}
          onZoomOut={() => setZoom((z) => Math.max(z - 10, 10))}
          onZoomChange={setZoom}
          positionClassName="right-4"
          compact
        />
      </section>

      <aside aria-label="Checks and issues" className="flex flex-col bg-white lg:min-h-0">
        <div className="flex-1 px-5 pb-6 pt-5 lg:overflow-y-auto">
          <div className="flex items-baseline justify-between gap-3">
            <h1 className="text-lg font-semibold text-zinc-950">Pick a check</h1>
            <FreeChecksMeter remaining={runsRemaining} />
          </div>

          <ul className="mt-4 space-y-2">
            {GUEST_CHECKS.map(({ type, label, description, icon: Icon }) => {
              const run = runByType.get(type)
              const isRunning = running === type
              const lockedForMore = !run && (outOfChecks || saved)
              const disabled =
                Boolean(running) || saved || outOfChecks || (Boolean(run) && outOfChecks)
              return (
                <li key={type}>
                  <button
                    type="button"
                    onClick={() => handleCardClick(type)}
                    disabled={disabled}
                    aria-describedby={`check-${type}-desc`}
                    className={cn(
                      "flex w-full items-center gap-3 rounded-xl border px-3.5 py-3 text-left transition-colors",
                      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#283ae5] focus-visible:ring-offset-1",
                      isRunning
                        ? "border-[#283ae5] bg-[#283ae5]/[0.04]"
                        : run
                          ? "border-zinc-200 bg-zinc-50"
                          : "border-zinc-200 bg-white enabled:hover:border-[#283ae5]/60 enabled:hover:bg-[#283ae5]/[0.03]",
                      "disabled:cursor-not-allowed",
                      lockedForMore && "opacity-60"
                    )}
                  >
                    <span
                      aria-hidden
                      className={cn(
                        "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg",
                        run ? "bg-[#DBFE52]/50 text-zinc-900" : "bg-[#283ae5]/[0.08] text-[#283ae5]"
                      )}
                    >
                      <Icon className="h-[18px] w-[18px]" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-zinc-900">{label}</span>
                      <span id={`check-${type}-desc`} className="block text-xs leading-snug text-zinc-500">
                        {description}
                      </span>
                    </span>
                    <span className="shrink-0 text-xs font-medium">
                      {isRunning ? (
                        <span className="flex items-center gap-1.5 text-[#283ae5]">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                          Checking
                        </span>
                      ) : run ? (
                        <span className="flex items-center gap-1 text-zinc-700">
                          <Check className="h-3.5 w-3.5 text-[#5f7a12]" strokeWidth={2.5} aria-hidden />
                          {issueCountLabel(run.issueCount)}
                        </span>
                      ) : lockedForMore ? (
                        <Lock className="h-4 w-4 text-zinc-400" aria-label="Locked" />
                      ) : (
                        <span className="text-[#283ae5]">Run</span>
                      )}
                    </span>
                  </button>
                  {checkError?.type === type ? (
                    <p role="alert" className="mt-1.5 px-1 text-xs text-red-600">
                      {checkError.message} This check wasn’t counted.
                    </p>
                  ) : null}
                </li>
              )
            })}
          </ul>

          {saved ? (
            <p className="mt-3 rounded-lg bg-zinc-50 px-3 py-2.5 text-sm text-zinc-600">
              This file is saved to your account.{" "}
              <Link
                href={appRoute("/onboarding")}
                className="font-medium text-[#283ae5] underline-offset-4 hover:underline"
              >
                Finish setup to run more checks
              </Link>
            </p>
          ) : outOfChecks ? (
            <p className="mt-3 rounded-lg bg-zinc-50 px-3 py-2.5 text-sm text-zinc-600">
              You’ve used both free checks. A free account gives you more.
            </p>
          ) : null}

          <IssuesList
            suggestions={suggestions}
            checksRun={checksRun}
            highlightedId={highlightedId}
            onSelect={selectIssue}
          />

          <p className="sr-only" aria-live="polite">
            {announcement}
          </p>
        </div>

        {/* Extra bottom space on iPhones so the button clears the home bar. */}
        <div className="sticky bottom-0 border-t border-zinc-200 bg-white px-5 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
          {clean && !running ? (
            <>
              <p className="flex items-center justify-center gap-2 text-base font-semibold text-zinc-950">
                <span
                  aria-hidden
                  className="flex h-6 w-6 items-center justify-center rounded-full bg-[#DBFE52]"
                >
                  <Check className="h-4 w-4" strokeWidth={2.5} />
                </span>
                Your design looks clean
              </p>
              <p className="mt-1 text-center text-xs text-zinc-500">
                No issues found, so there’s nothing to mark up.
              </p>
            </>
          ) : downloadDone ? (
            <>
              <p className="flex items-center justify-center gap-2 text-sm font-medium text-zinc-700">
                <Check className="h-4 w-4 text-[#5f7a12]" strokeWidth={2.5} aria-hidden />
                {downloadState === "downloaded" ? "Downloaded" : "Free download used"}
              </p>
              <Button
                asChild
                className="mt-3 h-12 w-full rounded-xl bg-[#283ae5] text-base font-semibold text-white hover:bg-[#1f2ec0]"
              >
                <Link href={nextStep.href}>{nextStep.label}</Link>
              </Button>
            </>
          ) : running ? (
            // No download while a check runs: the marked-up image isn't final yet.
            <p className="flex items-center justify-center gap-2 py-3 text-sm font-medium text-zinc-700">
              <Loader2 className="h-4 w-4 animate-spin text-[#283ae5] motion-reduce:animate-none" aria-hidden />
              Checking your image. You can download when it’s done.
            </p>
          ) : !hasRun ? (
            <p className="py-3 text-center text-sm text-zinc-600">Run a check to see the issues.</p>
          ) : (
            <>
              <Button
                type="button"
                onClick={onDownload}
                disabled={downloadState === "downloading"}
                aria-describedby="download-hint"
                className="h-12 w-full rounded-xl bg-[#283ae5] text-base font-semibold text-white hover:bg-[#1f2ec0]"
              >
                {downloadState === "downloading" ? (
                  <Loader2 className="mr-2 h-5 w-5 animate-spin" aria-hidden />
                ) : (
                  <Download className="mr-2 h-5 w-5" aria-hidden />
                )}
                {downloadState === "downloading" ? "Preparing download" : "Download marked-up image"}
              </Button>
              <p id="download-hint" className="mt-2 text-center text-xs text-zinc-500">
                {runsRemaining > 0 && !saved
                    ? "Want your other free check? Run it before you download."
                    : signedIn
                      ? "One free download for this image."
                      : "Free with an account. Your file stays here while you sign up."}
              </p>
            </>
          )}
          {downloadError ? (
            <p role="alert" className="mt-2 text-center text-sm text-red-600">
              {downloadError}
            </p>
          ) : null}
        </div>
      </aside>

      <Dialog open={confirmRerun !== null} onOpenChange={(open) => !open && setConfirmRerun(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Run {confirmRerun ? guestCheckLabel(confirmRerun) : "this check"} again?</DialogTitle>
            <DialogDescription>
              This uses one of your free checks and replaces the current{" "}
              {confirmRerun ? guestCheckLabel(confirmRerun) : ""} results.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">Keep current results</Button>
            </DialogClose>
            <Button
              className="bg-[#283ae5] text-white hover:bg-[#1f2ec0]"
              onClick={() => {
                const type = confirmRerun
                setConfirmRerun(null)
                if (type) onRunCheck(type)
              }}
            >
              Run again
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function FreeChecksMeter({ remaining }: { remaining: number }) {
  const left = Math.max(0, remaining)
  return (
    <p className="flex items-center gap-2 text-xs text-zinc-500">
      <span aria-hidden className="flex gap-1">
        {Array.from({ length: GUEST_FREE_CHECKS }).map((_, i) => (
          <span
            key={i}
            className={cn(
              "h-2 w-2 rounded-full",
              i < left ? "bg-[#283ae5]" : "bg-zinc-200"
            )}
          />
        ))}
      </span>
      {left === 0 ? "No free checks left" : `${left} free ${left === 1 ? "check" : "checks"} left`}
    </p>
  )
}

function IssuesList({
  suggestions,
  checksRun,
  highlightedId,
  onSelect,
}: {
  suggestions: AISuggestion[]
  checksRun: GuestCheckRun[]
  highlightedId: string | null
  onSelect: (id: string) => void
}) {
  if (checksRun.length === 0) {
    return (
      <p className="mt-6 border-t border-zinc-100 pt-5 text-sm text-zinc-500">
        Run a check and the issues it finds show up here, numbered to match the boxes on
        your image.
      </p>
    )
  }

  const total = suggestions.length
  const ran = new Set(checksRun.map((run) => run.type))

  return (
    <section aria-labelledby="issues-heading" className="mt-6 border-t border-zinc-100 pt-5">
      <h2 id="issues-heading" className="text-sm font-semibold text-zinc-950">
        {total === 0 ? "No issues found" : `${issueCountLabel(total)} found`}
      </h2>
      <div className="mt-3 space-y-5">
        {GUEST_CHECKS.filter((check) => ran.has(check.type)).map((check) => {
          const items = suggestions
            .map((s, index) => ({ s, number: index + 1 }))
            .filter(({ s }) => s.type === check.type)
          return (
            <div key={check.type}>
              <h3 className="text-xs font-medium text-zinc-500">{check.label}</h3>
              {items.length === 0 ? (
                <p className="mt-1.5 flex items-center gap-1.5 text-sm text-zinc-700">
                  <Check className="h-4 w-4 text-[#5f7a12]" strokeWidth={2.5} aria-hidden />
                  No {check.label.toLowerCase()} issues found
                </p>
              ) : (
                <ul className="mt-1.5 space-y-1">
                  {items.map(({ s, number }) => {
                    const active = highlightedId === s.id
                    return (
                      <li key={s.id}>
                        <button
                          type="button"
                          onClick={() => onSelect(s.id)}
                          aria-pressed={active}
                          className={cn(
                            "flex w-full items-start gap-2.5 rounded-lg px-2 py-2 text-left text-sm transition-colors",
                            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#283ae5]",
                            active ? "bg-[#283ae5]/[0.07]" : "hover:bg-zinc-50"
                          )}
                        >
                          <span
                            aria-hidden
                            className={cn(
                              "mt-0.5 flex h-5 min-w-5 shrink-0 items-center justify-center rounded px-1 text-[11px] font-bold text-white",
                              severityBadgeClass(s.severity)
                            )}
                          >
                            {number}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block font-medium text-zinc-900 [overflow-wrap:anywhere]">
                              <span className="sr-only">Issue {number}: </span>
                              {s.title}
                            </span>
                            {s.description ? (
                              <span className="block text-xs leading-snug text-zinc-500 [overflow-wrap:anywhere]">
                                {s.description}
                              </span>
                            ) : null}
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}
