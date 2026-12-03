# Quick QC Try — UI/UX redesign (design)

Date: 2026-12-03 · Status: reviewed, awaiting approval
Scope: the public guest flow only — `/try` (upload) and `/try/[id]` (check + download), in `test-revue`.

## Intent

A first-time visitor from revuesuite.com should get value in under a minute and never wonder what to do next.
The user's words: like iLovePDF, "very straightforward and user friendly"; a fresh design with iLovePDF's
simplicity but **looking more like the Revue app**. Success = more visitors finish a check and sign up to download.

## Goals

- Three obvious steps — **1 Upload · 2 Check · 3 Download** — with a step bar, and one clear main action per screen.
- Looks like Revue (the in-app Quick Analysis), not like a generic landing page.
- Works on phones (375 px wide) as well as desktop.
- Every state designed: loading, uploading, checking, no issues, errors, out of checks, expired, already downloaded.
- Keyboard and screen-reader friendly.

## Non-goals

- No change to the rules or backend: 2 checks per file, images only, 24 h expiry, signup to download,
  1 free download, claim/adopt flow, rate limits, Turnstile. Same APIs, except one additive read-only field
  (see "Builder decisions").
- No PDF support, no sample/demo image, no new analytics.
- No change to in-app Quick Analysis or the shared review canvas behaviour.

## Anti-goals (failure even if it works)

- A crowded "app" screen with tool sidebars a newcomer has to figure out.
- Pushy or tricky signup (fake urgency, hidden "not now").
- Template look: purple gradients, glows, emoji, gradient text.

## Approaches

| | Approach | Trade-off |
|---|---|---|
| **A (picked)** | Three clear steps with a step bar; Check reuses Revue's real canvas pieces; Download is a simple finish screen | Simplest for newcomers and looks like Revue; moderate work |
| B | One page that grows (upload → results below → download) | Less work, but busier, less iLovePDF |
| C | Reuse the full in-app Quick Analysis screen | Most Revue-like, but crowded and risks breaking the in-app tool |

The user picked **A**.

## Design

### Frame (all steps)

- Top bar: Revue logo (left, links to revuesuite.com) · step bar (centre on desktop, its own row on phones) ·
  right side: "Sign in" when signed out, "Finish setup" when signed in but not onboarded.
- Step bar: three numbered pills; current one filled (`aria-current="step"`), done ones show a tick and are
  clickable back (Download → Check only; you can't go back to Upload for the same file — a new upload is a new try).
- Background: the app's light canvas grey (`#f5f5f5`); content on white cards with `border-gray-200` and a soft
  shadow, as the in-app Quick Analysis header cards use.
- Colour: primary actions in Revue blue `#283ae5`; the lime `#DBFE52` + ⚡ (Zap) mark Quick QC, as in-app.
- Font: the app's (Outfit, via the public layout). **Light theme only** on these pages *(my call: guests arrive
  from a light marketing site; halves the visual QA)*.

### Step 1 — Upload (`/try`)

- Centred card: heading "Check your design for mistakes", one-line subline (spelling, spacing, line height in
  seconds; no account needed until you download).
- One big primary button **"Select image"** with "or drop it here" under it; the whole card is the drop target
  (keyboard: Enter/Space opens the picker). Drag-over state highlights the card.
- Small facts row: PNG, JPG, WebP · up to 50 MB · deleted after 24 hours.
- Three small pills previewing the checks (Spelling, Spacing, Line height) so people know what they'll get.
- Turnstile sits quietly under the card (as now; it must stay visible when Cloudflare needs a click).
- Uploading: the card turns into a progress view with a real percentage *(my call: use `XMLHttpRequest` for the
  signed upload so progress is real; 50 MB files otherwise look frozen)*, then "Preparing your file…".
- Errors inline in the card with a "Try again": wrong type (mention PDFs need an account), too big,
  security check failed, too many tries today (rate limit), generic.
- After upload → go to Step 2.

### Step 2 — Check (`/try/[id]`)

Desktop: image canvas on the left (most of the width), a right-hand panel (~360 px).
- Canvas: reuse `CanvasArea` (`viewMode="ai"`, pointer tool only) and `ZoomControls`, so boxes, zoom and
  fit-to-screen look and behave exactly like the app. Box colours per check type are whatever `CanvasArea`
  already draws.
- Panel, top: "Pick a check" — three large option cards (Spelling, Spacing, Line height), each with a one-line
  plain explanation. A meter: "2 free checks left" (dots). A check already run shows a tick and its issue count.
- Running: the chosen card shows a spinner and "Checking…"; the canvas dims slightly; other cards disabled.
  Announce results via an `aria-live` region.
- Panel, below: the issues list grouped by check, with a count. Clicking an issue highlights/centres its box
  *(builder: reuse `CommentsPanel` in `viewMode="ai"` if it fits inside this panel; it is a fixed-position app
  panel, so if it doesn't, build a light list with the same `AISuggestion` data and the same visual style)*.
  No issues: a friendly "No spelling issues found ✓" card, not an empty list.
- Out of checks (2 used): remaining card(s) show a lock and "Sign up to run more checks" (leads to Step 3).
- Main action, pinned at the bottom of the panel: **"Next: Download →"**, enabled after at least one check.
- Phone: canvas on top (full width, pinch/zoom via `ZoomControls` buttons), check cards as a row of three
  buttons, issues list collapsible, "Next" as a sticky bottom button.

### Step 3 — Download (state of `/try/[id]`, not a new URL)

*(My call: kept on the same URL so the existing sign-in return path `next=/try/[id]` keeps working.)*
- Like iLovePDF's finish screen: a preview of the image with its boxes, a summary
  ("We found 7 issues — 4 spelling, 3 spacing"), and one big button **"Download marked-up image"**.
- Signed out: the same screen shows, in place of the button's result, a short inline panel (not a pop-up):
  "Create a free account to download — your file stays here." Buttons: **Sign up free** (primary), Log in.
  A visible "Back to results" link.
- Coming back from signup/login (existing same-tab flag): open straight on Step 3, signed in, with the button
  ready. No modal.
- Downloading: button shows progress text; on success: "Downloaded ✓" plus a card
  "Finish setting up your workspace" (what they get: run checks on PDFs, review with clients, 14-day free trial)
  → `/onboarding`.
- Already used: "You've used your free download" + the same Finish-setup card.

### Edge states (all on-brand cards with one action)

| State | Shown as | Action |
|---|---|---|
| Try expired (410) | "This check has expired (files are deleted after 24 hours)" | Start a new check |
| Not yours / link opened elsewhere (401) | "This check isn't available on this device" | Start a new check |
| File still loading | skeleton of the canvas + panel | — |
| Check failed (QC busy/unavailable) | inline on the card; the check is not counted | Try again |
| Claimed by another account | "This file was saved to another account" | Start a new check |

## Decisions made by the user

- Approach A; all four areas (upload, results, signup/download, mobile); fresh design, iLovePDF simplicity,
  more Revue than iLovePDF.
- **Re-running a check is allowed, but ask first.** A done card shows a tick + issue count and stays clickable;
  clicking it opens a confirm: "Run Spelling again? This uses one of your free checks and replaces the current
  results." Every re-run uses a check, so the confirm always shows.
- **Unused check at download → nudge.** If a check is left when the user reaches Step 3, show
  "You still have 1 free check" with a "Use it first" link back to Step 2. Downloading anyway is allowed
  (saving the file ends the try; the check is lost).
- **Clean result → celebrate, no download.** If every check run found nothing, Step 3 shows
  "Your design looks clean ✓" with the signup / Finish-setup action instead of a download button. The free
  download stays unused.

## Builder decisions (marked as Claude's calls)

- **Which checks ran survives reloads:** add one read-only field to the GET `/api/guest-qc/[id]` payload,
  `checksRun: { type, issueCount }[]` from `guest_quick_analysis_runs`. Needed for ticks, "no issues" cards and
  the Step 3 summary after the signup round-trip. Additive; no rule change.
- **After the try is saved (claimed):** check cards are read-only; locked copy reads "Finish setup to run more
  checks" → `/onboarding` (not "Sign up…").
- **Phones: zoom buttons only**, no pinch/drag gestures. Touch handling would mean changing the shared canvas's
  pointer code and risk the in-app review screens. Layout tweaks to `CanvasArea` / `ZoomControls` (padding,
  position, hiding app-only help items) only via new optional props.
- Onboarded users who log in from Step 3 already return to `/try/[id]` (`login-form.tsx` honours `next`), and the
  claim then adopts the file into their workspace, so "your file stays here" holds.

## Left to the builder

- Exact spacing, sizes and copy polish within the above; component split (suggested: `guest-qc-shell`,
  `guest-qc-steps`, `guest-qc-upload`, `guest-qc-check-step`, `guest-qc-download-step`).
- Whether `CommentsPanel` can be reused (see Step 2).
- Any shared-component change must be **additive** (new optional prop) and must not change the in-app screens.

## Verification

- `npm run lint`, `npx tsc --noEmit`.
- Browser pass at 1440 px and 375 px through every state in the tables above (chrome-devtools MCP).
- Code review of the diff (code-reviewer skill) and a QA pass of the flow (senior-qa skill).
