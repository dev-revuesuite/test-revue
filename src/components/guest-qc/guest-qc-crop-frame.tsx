import { cn } from "@/lib/utils"

/**
 * Printer's crop marks at the four corners — the proofing vernacular of
 * creative QC. Purely decorative; the content inside carries the meaning.
 */
export function GuestQcCropFrame({
  children,
  className,
  markClassName,
}: {
  children: React.ReactNode
  className?: string
  markClassName?: string
}) {
  const mark = cn("pointer-events-none absolute h-4 w-4 border-zinc-400", markClassName)
  return (
    <div className={cn("relative", className)}>
      <span aria-hidden className={cn(mark, "-left-2 -top-2 border-l border-t")} />
      <span aria-hidden className={cn(mark, "-right-2 -top-2 border-r border-t")} />
      <span aria-hidden className={cn(mark, "-bottom-2 -left-2 border-b border-l")} />
      <span aria-hidden className={cn(mark, "-bottom-2 -right-2 border-b border-r")} />
      {children}
    </div>
  )
}
