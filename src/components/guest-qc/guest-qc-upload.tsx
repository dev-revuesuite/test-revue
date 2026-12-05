"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { Clock, FileImage, HardDrive, Loader2, Upload, Zap } from "lucide-react"

import { GuestQcCropFrame } from "@/components/guest-qc/guest-qc-crop-frame"
import {
  GUEST_CHECKS,
  GUEST_FREE_CHECKS,
  type GuestCheckType,
} from "@/components/guest-qc/guest-qc-checks"
import { GuestQcHeaderLink, GuestQcShell } from "@/components/guest-qc/guest-qc-shell"
import { useCaptcha } from "@/components/use-captcha"
import { Button } from "@/components/ui/button"
import { apiPath, appRoute } from "@/lib/base-path"
import { cn } from "@/lib/utils"

const MAX_FILE_MB = 50
const MAX_FILE_BYTES = MAX_FILE_MB * 1024 * 1024
const ALLOWED = new Set(["image/png", "image/jpeg", "image/webp"])

type UploadPhase =
  | { kind: "idle" }
  /** Security check + asking the server for an upload link. */
  | { kind: "starting"; fileName: string }
  | { kind: "uploading"; fileName: string; progress: number }
  /** Server reads and checks the image. */
  | { kind: "preparing"; fileName: string }

/**
 * Where the bar may sit in each phase: [floor, ceiling] as 0–1.
 * Real upload bytes fill the middle; the waits before and after creep
 * toward their ceiling so the bar never looks frozen.
 */
function phaseRange(phase: UploadPhase): [number, number] {
  switch (phase.kind) {
    // Nothing is uploading yet (security check), so the bar barely moves.
    case "starting":
      return [0.03, 0.06]
    case "uploading": {
      const real = 0.06 + phase.progress * 0.76
      return [real, Math.max(real, 0.82)]
    }
    case "preparing":
      return [0.82, 0.97]
    default:
      return [0, 0]
  }
}

/**
 * One smooth bar across all phases. Returns a whole percentage.
 * `attempt` changes per upload, so a retry starts from zero.
 */
function useSmoothProgress(phase: UploadPhase, attempt: number): number {
  const [shown, setShown] = useState({ attempt, value: 0 })
  const [floor, ceiling] = phaseRange(phase)
  const active = phase.kind !== "idle"

  useEffect(() => {
    if (!active) return
    const id = window.setInterval(() => {
      setShown((prev) => {
        const base = Math.max(prev.attempt === attempt ? prev.value : 0, floor)
        return { attempt, value: base + (ceiling - base) * 0.12 }
      })
    }, 120)
    return () => window.clearInterval(id)
  }, [active, attempt, floor, ceiling])

  if (!active) return 0
  const value = shown.attempt === attempt ? shown.value : 0
  return Math.round(Math.min(0.99, Math.max(value, floor)) * 100)
}

const ERROR_COPY: Record<string, string> = {
  CAPTCHA_FAILED:
    "The security check didn’t go through. Wait for it to finish under the button, then try again.",
  RATE_LIMITED:
    "You’ve used today’s free checks from this network. Try again tomorrow, or create a free account to keep going.",
}

/** Signed upload PUT with real progress (fetch has no upload progress). */
function putFileWithProgress(
  url: string,
  file: File,
  onProgress: (fraction: number) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open("PUT", url)
    xhr.setRequestHeader("x-upsert", "false")
    const apiKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY
    if (apiKey) xhr.setRequestHeader("apikey", apiKey)
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total)
    }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve()
      else reject(new Error("The upload didn’t finish. Check your connection and try again."))
    }
    xhr.onerror = () =>
      reject(new Error("The upload didn’t finish. Check your connection and try again."))
    const form = new FormData()
    form.append("cacheControl", "3600")
    form.append("", file)
    xhr.send(form)
  })
}

export function GuestQcUpload({ signedIn = false }: { signedIn?: boolean }) {
  const router = useRouter()
  const inputRef = useRef<HTMLInputElement>(null)
  const { getToken, widget } = useCaptcha()
  const [dragging, setDragging] = useState(false)
  const [phase, setPhase] = useState<UploadPhase>({ kind: "idle" })
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<GuestCheckType>("spelling")

  const [attempt, setAttempt] = useState(0)
  const busy = phase.kind !== "idle"
  const shownPercent = useSmoothProgress(phase, attempt)

  const openPicker = () => {
    if (!busy) inputRef.current?.click()
  }

  const handleFile = async (file: File) => {
    setError(null)
    const mime = (file.type || "").toLowerCase()
    if (mime === "application/pdf") {
      setError("PDFs need a free account. Here you can check a PNG, JPG or WebP image.")
      return
    }
    if (!ALLOWED.has(mime)) {
      setError("That file type isn’t supported. Choose a PNG, JPG or WebP image.")
      return
    }
    if (file.size > MAX_FILE_BYTES) {
      setError(`That image is larger than ${MAX_FILE_MB} MB. Choose a smaller file.`)
      return
    }

    setAttempt((n) => n + 1)
    setPhase({ kind: "starting", fileName: file.name })
    try {
      const captchaToken = await getToken()
      const start = await fetch(apiPath("/api/guest-qc/uploads"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileName: file.name,
          mimeType: mime,
          byteSize: file.size,
          captchaToken,
        }),
      })
      const startBody = (await start.json().catch(() => null)) as {
        error?: string
        code?: string
        id?: string
        signedUrl?: string
        redirect?: string
      } | null

      // Signed in elsewhere meanwhile (onboarded, or already saved a try).
      if (start.status === 409 && startBody?.redirect) {
        router.push(startBody.redirect)
        return
      }
      if (!start.ok || !startBody?.id || !startBody.signedUrl) {
        throw new Error(
          (startBody?.code && ERROR_COPY[startBody.code]) ||
            startBody?.error ||
            "We couldn’t start the upload. Try again."
        )
      }

      await putFileWithProgress(startBody.signedUrl, file, (fraction) =>
        setPhase({ kind: "uploading", fileName: file.name, progress: fraction })
      )

      setPhase({ kind: "preparing", fileName: file.name })
      const complete = await fetch(apiPath(`/api/guest-qc/${startBody.id}/complete`), {
        method: "POST",
      })
      if (!complete.ok) {
        const payload = (await complete.json().catch(() => null)) as { error?: string } | null
        throw new Error(payload?.error || "We couldn’t read that image. Try another file.")
      }

      router.push(appRoute(`/try/${startBody.id}?run=${selected}`))
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Try again.")
      setPhase({ kind: "idle" })
    }
  }

  return (
    <GuestQcShell
      step={1}
      actions={
        signedIn ? (
          <GuestQcHeaderLink href={appRoute("/onboarding")}>Finish setup</GuestQcHeaderLink>
        ) : (
          <GuestQcHeaderLink href={appRoute("/login")}>Sign in</GuestQcHeaderLink>
        )
      }
    >
      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col items-center px-5 pb-10 pt-6 text-center sm:pt-10">
        <h1 className="flex items-center justify-center gap-3 text-balance text-[1.75rem] font-semibold leading-tight tracking-tight text-zinc-950 sm:text-[2.5rem]">
          <span
            aria-hidden
            className="hidden h-10 w-10 shrink-0 items-center justify-center bg-[#DBFE52] sm:flex"
          >
            <Zap className="h-5 w-5 text-zinc-900" strokeWidth={2} />
          </span>
          Check your design for mistakes
        </h1>
        <p className="mt-2 text-pretty text-base text-zinc-600 sm:text-lg">
          Pick a check, upload an image, see the issues. No account needed until you download.
        </p>

        <GuestQcCropFrame className="mt-7 w-full">
          <div className="border border-zinc-200 bg-white text-left">
            <fieldset className="min-w-0 border-b border-zinc-100 p-4 sm:p-5" disabled={busy}>
              <legend className="sr-only">Choose a check</legend>
              <div aria-hidden className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
                <span className="text-sm font-semibold text-zinc-950">1. Choose a check</span>
                <span className="text-sm text-zinc-600">
                  {GUEST_FREE_CHECKS} free checks per image. Run the second one on the next screen.
                </span>
              </div>
              <div className="mt-3 grid gap-2 sm:grid-cols-3">
                {GUEST_CHECKS.map(({ type, label, description, icon: Icon }) => {
                  const on = selected === type
                  return (
                    <label
                      key={type}
                      className={cn(
                        "flex cursor-pointer items-start gap-2.5 border p-3 transition-colors",
                        "has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[#283ae5] has-[:focus-visible]:ring-offset-1",
                        on
                          ? "border-[#283ae5] bg-[#283ae5]/[0.05]"
                          : "border-zinc-200 bg-white hover:border-[#283ae5]/60"
                      )}
                    >
                      <input
                        type="radio"
                        name="guest-check"
                        value={type}
                        checked={on}
                        onChange={() => setSelected(type)}
                        aria-describedby={`pick-${type}-desc`}
                        className="sr-only"
                      />
                      <span
                        aria-hidden
                        className={cn(
                          "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border",
                          on ? "border-[#283ae5]" : "border-zinc-300 bg-white"
                        )}
                      >
                        {on ? <span className="h-2 w-2 rounded-full bg-[#283ae5]" /> : null}
                      </span>
                      <span className="min-w-0">
                        <span className="flex items-center gap-1.5 text-sm font-semibold text-zinc-900">
                          <Icon className="h-4 w-4 text-[#283ae5]" aria-hidden />
                          {label}
                        </span>
                        <span
                          id={`pick-${type}-desc`}
                          className="mt-0.5 block text-xs leading-snug text-zinc-600"
                        >
                          {description}
                        </span>
                      </span>
                    </label>
                  )
                })}
              </div>
            </fieldset>
          <div
            onDragEnter={(e) => {
              e.preventDefault()
              if (!busy) setDragging(true)
            }}
            onDragOver={(e) => e.preventDefault()}
            onDragLeave={(e) => {
              if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
              setDragging(false)
            }}
            onDrop={(e) => {
              e.preventDefault()
              setDragging(false)
              const file = e.dataTransfer.files?.[0]
              if (file && !busy) void handleFile(file)
            }}
            className={cn(
              "flex min-h-[150px] w-full flex-col sm:min-h-[190px] items-center justify-center px-6 py-6 text-center outline-2 sm:py-8 -outline-offset-2 transition-colors",
              dragging ? "bg-[#283ae5]/[0.04] outline-dashed outline-[#283ae5]" : "outline-none"
            )}
          >
            {phase.kind === "idle" ? (
              <>
                <Button
                  type="button"
                  onClick={openPicker}
                  className="h-14 rounded-xl bg-[#283ae5] px-10 text-base font-semibold text-white hover:bg-[#1f2ec0] focus-visible:ring-[#283ae5]/40"
                >
                  <Upload className="mr-2 h-5 w-5" aria-hidden />
                  Select image
                </Button>
                {/* Phones can't drag files, so the hint is for mouse users only. */}
                <p className="mt-3 text-sm text-zinc-500 [@media(pointer:coarse)]:hidden">
                  {dragging ? "Drop it to start" : "or drop it here"}
                </p>
              </>
            ) : (
              <div role="status" aria-live="polite" className="w-full max-w-sm">
                <p className="truncate text-sm font-medium text-zinc-900" title={phase.fileName}>
                  {phase.fileName}
                </p>
                <div
                  role="progressbar"
                  aria-label="Upload progress"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={shownPercent}
                  className="mt-4 h-2 w-full overflow-hidden bg-zinc-100"
                >
                  <div
                    className="h-full bg-[#283ae5] transition-[width] duration-150 ease-out motion-reduce:transition-none"
                    style={{ width: `${Math.max(3, shownPercent)}%` }}
                  />
                </div>
                <p className="mt-3 flex items-center justify-center gap-2 text-sm text-zinc-500">
                  {phase.kind !== "uploading" ? (
                    <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />
                  ) : null}
                  {phase.kind === "starting"
                    ? "Running a quick security check…"
                    : phase.kind === "preparing"
                      ? `Almost ready ${shownPercent}%`
                      : `Uploading ${shownPercent}%`}
                </p>
              </div>
            )}
            {/* Right under the button: if Cloudflare needs a tap or fails, it's in view.
                Stays mounted through the upload so the widget isn't reloaded. */}
            <div className="mt-4 w-full max-w-sm empty:hidden">{widget}</div>
            <input
              ref={inputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
              className="hidden"
              aria-hidden
              tabIndex={-1}
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) void handleFile(file)
                e.target.value = ""
              }}
            />
          </div>
          </div>
        </GuestQcCropFrame>

        {error ? (
          <div
            role="alert"
            className="mt-5 w-full border border-red-200 bg-red-50 px-4 py-3 text-left text-sm text-red-700"
          >
            {error}
          </div>
        ) : null}

        <ul className="mt-6 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-sm text-zinc-500">
          <li className="flex items-center gap-1.5">
            <FileImage className="h-4 w-4" aria-hidden />
            PNG, JPG or WebP
          </li>
          <li className="flex items-center gap-1.5">
            <HardDrive className="h-4 w-4" aria-hidden />
            Up to {MAX_FILE_MB} MB
          </li>
          <li className="flex items-center gap-1.5">
            <Clock className="h-4 w-4" aria-hidden />
            Deleted after 24 hours
          </li>
        </ul>
      </div>
    </GuestQcShell>
  )
}
