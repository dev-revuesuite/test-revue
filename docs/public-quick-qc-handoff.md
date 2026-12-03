# Public Quick QC — Chat Handoff Summary

**Date:** 2026-12-03  
**For:** Claude (or any agent) continuing this work  
**Repo:** `test-revue` (git). Landing site is `revue-landing-main/` (not git).  
**Related plan:** `docs/public-quick-qc-hardened-plan.md`

---

## One-line goal

Let visitors try Quick QC from the marketing site **without signing up**, see AI boxes on an image, and only create an account to get **one free marked-up download** — without the long onboarding wall killing conversion.

---

## Locked product decisions

| Decision | Value |
| --- | --- |
| Auth for try | None (anonymous guest) |
| Signup gate | Download with AI boxes only |
| Free download after signup | **1** marked-up export, tied to **that** claimed analysis (not a profile credit) |
| Onboarding | **Delayed** until after download; stay on `/try/[id]` until then |
| Guest media | **Images only** (PNG/JPG/WebP) — **no PDF** |
| Guest QC runs | **2** max per guest file |
| Guest file TTL | **24 hours** then purge if unclaimed |
| Storage | Separate private bucket `guest-quick-analysis` |
| Abuse | Turnstile (server-verified) + Supabase DB rate limits — **no Upstash** for v1 |
| Org QC quotas | Guest must **never** call `consume_qc_run` / `withQcRun` |
| Existing Quick Analysis / Project Revue AI / client portal / org permissions | Do not break or casually change |

Naming: marketing/UI public surface = **Quick QC**; in-app authenticated feature remains **Quick AI Analysis**.

---

## Why this exists (problem)

Today Quick Analysis requires: signup → verify → onboarding → org → sidebar Zap icon. Landing “Try Quick QC” only went to login. Users bounce before seeing value.

iLovePDF-style funnel: land → try → see value → signup when they want the file.

---

## Architecture (implemented)

```
revuesuite.com “Try Quick QC”
        → /qc-tool/try          (public, no (app) shell)
        → guest cookie (HttpOnly) + guest_quick_analyses
        → upload image → /try/[id]
        → up to 2 AI checks (shared inference-api, source guest_qc)
        → Download → signup/login?next=/try/[id]
        → back on /try/[id]: “You’re signed in” → Download
        → claim (binds try to user; NO workspace created)
        → one_time_export reserve → client render → consume (on the guest row)
        → soft “Finish setup” → /onboarding (normal: names workspace, /start plan chooser, trial starts here)
        → onboarding calls POST /api/guest-qc/adopt → file copied into quick_analyses
```

**Changed 2026-12-03** (migration `20261203120000_guest_qc_claim_without_workspace.sql`, needs applying):
claim no longer calls `ensure_provisional_workspace`, because creating a workspace at claim started the
trial early and made onboarding skip the workspace name and `/start`. The free download now lives on
`guest_quick_analyses.one_time_export_*` (RPCs `guest_try_export_*`). Saved tries are “adopted” into the
active workspace by onboarding, by the claim route when the user is already onboarded, or on any later
visit to `/try/[id]`; never-adopted tries are purged after 30 days. Signed-in users who haven’t
onboarded can now use `/try` (one saved try each; `lib/guest-qc-access.ts`). The old
`ensure_provisional_workspace` and `guest_export_*` functions are unused and can be dropped later.

**Isolation:** separate guest tables + bucket; service-role-only access (RLS on, anon/authenticated revoked). After claim, file copied into normal `quick_analyses` under a provisional workspace.

---

## What was built (code)

### DB
- `supabase/migrations/20261202180000_guest_quick_qc.sql` — main schema (user: use **text** for token hashes, not bytea)
- `supabase/migrations/20261202183000_guest_qc_token_hash_text.sql` — ALTER bytea → text (if first migration was applied with bytea)
- Recovery scripts under `supabase/recovery/guest-quick-qc*.sql`

Tables: `guest_quick_analyses`, `guest_quick_analysis_runs`, `guest_quick_analysis_suggestions`, `guest_rate_limits`, `guest_qc_events`  
On `quick_analyses`: `one_time_export_*`, `source_guest_analysis_id`  
RPCs: `guest_rate_limit_bump`, `ensure_provisional_workspace`, `guest_export_reserve|consume|release`  
Bucket: `guest-quick-analysis`  
AI logs: `source` allows `guest_qc`; column `guest_quick_analysis_id`

**User said they ran the SQL.** As of 2026-12-03 probe, `token_hash` is **text**. Confirm both migrations applied before debugging auth.

### App libs
- `src/lib/guest-qc-*.ts` — constants, token, file validation, rate limit, storage, events, service, cleanup, request helpers
- `src/lib/verify-turnstile.ts` — server Turnstile siteverify
- `src/lib/auth-next-path.ts` — safe `next=/try/[uuid]` allowlist

### APIs (`src/app/api/guest-qc/`)
- `POST /uploads` — Turnstile + rate limit + signed upload + cookie
- `POST /[id]/complete` — magic bytes, activate
- `GET /[id]` — cookie or claimed owner
- `POST /[id]/analyze` — 2-run guest meter, no org QC
- `POST /[id]/claim` — provisional org + copy file + burn token
- `POST /[id]/export/reserve|consume|release`

### UI
- `src/app/(public)/try/page.tsx`, `try/[id]/page.tsx`
- `src/components/guest-qc/guest-qc-upload.tsx`, `guest-qc-workspace.tsx`

### Auth changes
- Login / signup / verify-email / `auth/callback` honor `next=/try/[id]` and **skip forcing onboarding** for that path only

### Admin
- `/admin/guest-qc` dashboard + overview KPI + AI logs source filter `guest_qc`

### Other
- Landing `revue-landing-main/website/index.html`: Try Quick QC → `https://revuesuite.com/qc-tool/try`
- Cron: guest cleanup folded into `api/cron/iteration-retention`
- `.env.example`: `TURNSTILE_SECRET_KEY`
- Unit tests: `guest-qc-token.test.ts`, `guest-qc-file.test.ts`, `auth-next-path.test.ts`

---

## Critical bugs found in review (fixed in code)

1. **bytea + Supabase JS:** inserting `Buffer`/`Uint8Array` stored JSON/text garbage → guest cookie auth would always fail. **Fix:** store SHA-256 as **hex text**; `decodeTokenHash` also handles legacy bytea readback of ascii(hex).
2. **Claim race:** another session could steal `claim_pending`. **Fix:** only same user or stale lock (>2 min) can proceed; finalize requires `claimed_by = userId`.

---

## Env required to run

```
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY=
SUPABASE_SERVICE_ROLE_KEY=
INFERENCE_API_BASE_URL=   # + REVUE_KEY_* for signed inference
NEXT_PUBLIC_TURNSTILE_SITE_KEY=
TURNSTILE_SECRET_KEY=     # required for guest upload verify in production
```

Local: `cd test-revue && npm run dev` → **http://localhost:3000/qc-tool/try**

---

## How to test (manual funnel)

1. Incognito → `/qc-tool/try`
2. Upload image (reject PDF)
3. Run ≤2 checks; see boxes
4. Download → signup/login → return to same `/try/[id]`
5. One free marked-up download; second blocked
6. “Finish setup” → onboarding; Studio still gated until onboarded
7. Admin: `/qc-tool/admin/guest-qc` (platform developer)
8. Logged-in onboarded user hitting `/try` → redirect `/quick-analysis`

---

## What is NOT done / watch list

- Full browser E2E not automated (no Playwright suite for this funnel yet)
- Confirm `TURNSTILE_SECRET_KEY` set in Vercel before public traffic
- Deploy app + landing together so CTA hits live `/try`
- Soft onboarding / provisional org naming polish in onboarding form (detect existing owned org — mostly works via membership check)
- Optional later: Upstash if DB rate limits + Turnstile aren’t enough
- Do **not** apply further migrations without user approval (shared prod DB)

---

## Key files to read first

1. `docs/public-quick-qc-hardened-plan.md`
2. `src/lib/guest-qc-service.ts`
3. `src/lib/guest-qc-token.ts`
4. `src/components/guest-qc/*`
5. `src/app/api/guest-qc/**`
6. `supabase/migrations/20261202180000_guest_quick_qc.sql`
7. `src/app/auth/callback/route.ts` + `src/lib/auth-next-path.ts`

---

## Skills the user wanted used while building

Installed under workspace `.claude/skills/`:

- `frontend-design`
- `code-reviewer`
- `senior-qa`
- `senior-security`

Use these for further UI polish, reviews, and testing.

---

## Suggested next steps for Claude

1. Confirm both migrations applied; smoke `/try` locally with a real image + inference keys.
2. Browser-pass the full funnel; fix any runtime errors.
3. Verify admin dashboard populates `guest_qc_events`.
4. If shipping: set Turnstile secret on Vercel, deploy `test-revue` + landing CTA.
5. Only then consider polish (empty-state copy, mobile layout, more tests).
