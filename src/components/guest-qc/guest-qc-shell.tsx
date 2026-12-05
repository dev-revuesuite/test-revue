"use client"

import Image from "next/image"
import Link from "next/link"
import { Check } from "lucide-react"

import { publicPath } from "@/lib/base-path"
import { cn } from "@/lib/utils"

export type GuestQcStep = 1 | 2 | 3

const STEPS: { step: GuestQcStep; label: string }[] = [
  { step: 1, label: "Upload" },
  { step: 2, label: "Check" },
  { step: 3, label: "Download" },
]

interface GuestQcShellProps {
  step: GuestQcStep
  /** Steps the user may jump back to (e.g. Check from Download). */
  onStepSelect?: (step: GuestQcStep) => void
  selectableSteps?: GuestQcStep[]
  /** Right side of the top bar (Sign in / Finish setup). */
  actions?: React.ReactNode
  /** Main area fills the remaining viewport height (Check step canvas). */
  fill?: boolean
  children: React.ReactNode
}

export function GuestQcShell({
  step,
  onStepSelect,
  selectableSteps = [],
  actions,
  fill = false,
  children,
}: GuestQcShellProps) {
  return (
    // The app turns off page scrolling (body overflow: hidden in globals.css), so
    // this page scrolls itself. Without it, phones can't reach anything below the fold.
    <div
      className={cn(
        "flex h-svh flex-col overflow-y-auto overscroll-contain bg-[#f5f5f5] text-zinc-900",
        fill && "lg:overflow-hidden"
      )}
    >
      <header className="z-30 shrink-0 border-b border-zinc-200 bg-white">
        <div className="mx-auto grid max-w-[1400px] grid-cols-[1fr_auto] items-center gap-x-4 gap-y-3 px-4 py-3 sm:px-6 md:grid-cols-[1fr_auto_1fr]">
          <a
            href="https://revuesuite.com"
            className="justify-self-start rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#283ae5] focus-visible:ring-offset-2"
          >
            <Image
              src={publicPath("/Logo/Artboard_5-welcome-140.png")}
              alt="Revue home"
              width={140}
              height={43}
              priority
              className="h-auto w-[92px]"
            />
          </a>

          <nav
            aria-label="Progress"
            className="col-span-2 row-start-2 justify-self-center md:col-span-1 md:col-start-2 md:row-start-1"
          >
            <ol className="flex items-center gap-1 sm:gap-2">
              {STEPS.map(({ step: s, label }, index) => {
                const done = s < step
                const current = s === step
                const selectable = done && selectableSteps.includes(s) && Boolean(onStepSelect)
                const content = (
                  <>
                    <span
                      aria-hidden
                      className={cn(
                        "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
                        current && "bg-[#283ae5] text-white",
                        done && "bg-[#DBFE52] text-zinc-900",
                        !current && !done && "border border-zinc-300 text-zinc-500"
                      )}
                    >
                      {done ? <Check className="h-3.5 w-3.5" strokeWidth={2.5} /> : s}
                    </span>
                    <span
                      className={cn(
                        "text-sm",
                        current ? "font-semibold text-zinc-900" : "text-zinc-500"
                      )}
                    >
                      {label}
                    </span>
                  </>
                )
                return (
                  <li key={s} className="flex items-center gap-1 sm:gap-2">
                    {index > 0 ? (
                      <span aria-hidden className="h-px w-4 bg-zinc-300 sm:w-8" />
                    ) : null}
                    {selectable ? (
                      <button
                        type="button"
                        onClick={() => onStepSelect?.(s)}
                        className="flex items-center gap-2 py-1 pl-1 pr-2 hover:bg-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#283ae5]"
                      >
                        {content}
                        <span className="sr-only">(done, go back)</span>
                      </button>
                    ) : (
                      <span
                        className="flex items-center gap-2 py-1 pl-1 pr-2"
                        aria-current={current ? "step" : undefined}
                      >
                        {content}
                        {done ? <span className="sr-only">(done)</span> : null}
                      </span>
                    )}
                  </li>
                )
              })}
            </ol>
          </nav>

          <div className="col-start-2 row-start-1 justify-self-end md:col-start-3">
            {actions}
          </div>
        </div>
      </header>

      <main className={cn("flex flex-1 flex-col", fill && "lg:min-h-0")}>{children}</main>
    </div>
  )
}

/** Small text link used in the top bar. */
export function GuestQcHeaderLink({
  href,
  children,
}: {
  href: string
  children: React.ReactNode
}) {
  return (
    <Link
      href={href}
      className="rounded-md px-2 py-1.5 text-sm font-medium text-zinc-600 underline-offset-4 hover:text-zinc-900 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#283ae5]"
    >
      {children}
    </Link>
  )
}
