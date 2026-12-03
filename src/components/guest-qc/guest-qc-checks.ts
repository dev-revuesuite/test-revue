import {
  AlignVerticalSpaceAround,
  BetweenHorizonalStart,
  SpellCheck2,
} from "lucide-react"

import type { AISuggestion } from "@/components/communication/comments-panel"

export type GuestCheckType = "spelling" | "spacing" | "lineheight"

export interface GuestCheckDefinition {
  type: GuestCheckType
  label: string
  /** Plain-language explanation shown on the check card. */
  description: string
  icon: typeof SpellCheck2
}

/** Order here is the order of cards, issue groups and box numbers. */
export const GUEST_CHECKS: GuestCheckDefinition[] = [
  {
    type: "spelling",
    label: "Spelling",
    description: "Typos and misspelled words",
    icon: SpellCheck2,
  },
  {
    type: "spacing",
    label: "Word spacing",
    description: "Gaps between words that are too wide or too tight",
    icon: BetweenHorizonalStart,
  },
  {
    type: "lineheight",
    label: "Line height",
    description: "Lines of text set too close together or too far apart",
    icon: AlignVerticalSpaceAround,
  },
]

export const GUEST_FREE_CHECKS = 2

export function guestCheckLabel(type: string): string {
  return GUEST_CHECKS.find((c) => c.type === type)?.label ?? "Check"
}

/**
 * Stable order (by check, then original order) so list numbers match the
 * numbered boxes CanvasArea draws (it numbers boxes by array position).
 */
export function orderSuggestionsByCheck(suggestions: AISuggestion[]): AISuggestion[] {
  const rank = new Map(GUEST_CHECKS.map((c, i) => [c.type, i]))
  return suggestions
    .map((s, index) => ({ s, index }))
    .sort(
      (a, b) =>
        (rank.get(a.s.type as GuestCheckType) ?? 99) -
          (rank.get(b.s.type as GuestCheckType) ?? 99) || a.index - b.index
    )
    .map(({ s }) => s)
}

export function issueCountLabel(count: number): string {
  if (count === 0) return "No issues"
  return count === 1 ? "1 issue" : `${count} issues`
}
