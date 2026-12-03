# Quick QC try: user stories for testing

How to check the public Quick QC try (`/qc-tool/try`) after the redesign. Each story says who the user is, what they do, and what they should see. Tick the box when it passes.

**Before you start**

- Run `npm run dev` in `test-revue` and open `http://localhost:3000/qc-tool/try` (lowercase URL).
- Have test images ready: one with a typo, one with clean text, a PDF, a `.gif` or `.txt`, and an image over 50 MB.
- Use a private (incognito) window for "new visitor" stories, so you start signed out with no saved try.
- Have two test accounts: one that has **not** finished onboarding, and one that **has**.

---

## 1. A new visitor checks a design

**As** a designer who has never used Revue, **I want to** upload an image and see its mistakes, **so that** I can tell whether the tool is useful before signing up.

- [ ] The page shows "Check your design for mistakes", a big **Select image** button, "or drop it here", the file limits, and "You get 2 free checks from" with three check pills.
- [ ] The top bar shows the Revue logo, steps **1 Upload · 2 Check · 3 Download** (Upload is current), and **Sign in**.
- [ ] Choosing an image shows the file name, a progress bar with a percentage, then "Preparing your file".
- [ ] You land on step 2 (Check). Step 1 shows a green tick.
- [ ] The image is on the canvas, with "Pick a check" and "2 free checks left" next to it.
- [ ] Dragging and dropping an image onto the box works the same as the button.

## 2. Upload mistakes are explained

**As** a visitor, **I want** clear messages when my file can't be used, **so that** I know what to do instead.

- [ ] PDF: "PDFs need a free account. Here you can check a PNG, JPG or WebP image."
- [ ] `.gif` / `.txt`: "That file type isn't supported…"
- [ ] Over 50 MB: "That image is larger than 50 MB…"
- [ ] Upload before the security check (Turnstile) finishes, or with it blocked: "The security check didn't go through…"
- [ ] After each error you can pick another file without reloading.

## 3. Running checks

**As** a visitor, **I want to** run checks and understand the results, **so that** I can fix my design.

- [ ] Clicking **Spelling** shows "Checking" on that card, the scanning overlay on the image, and other cards are disabled.
- [ ] When done, the card shows a tick and "N issues" (or "No issues"). The counter drops to "1 free check left".
- [ ] Numbered boxes appear on the image. The list under "N issues found" uses the same numbers and colours.
- [ ] Clicking an issue in the list highlights its box on the image. Clicking it again removes the highlight.
- [ ] A check that finds nothing shows "No spelling issues found ✓" in the list.
- [ ] Zoom in / zoom out / reset buttons work on the canvas.

## 4. Running a check again

**As** a visitor, **I want to** be warned before I spend a free check twice, **so that** I don't waste it by accident.

- [ ] Clicking a check that already ran opens "Run Spelling again?" with "This uses one of your free checks and replaces the current Spelling results."
- [ ] **Keep current results** closes it and nothing changes.
- [ ] **Run again** runs the check and uses a free check.

## 5. Out of free checks

- [ ] After two checks, the counter shows "No free checks left" and cards that haven't run show a lock.
- [ ] The panel says "You've used both free checks. A free account gives you more."

## 6. A check fails

**As** a visitor, **I want** a failed check not to cost me a free check.

- [ ] If the checker is down or busy (ask a developer to point `INFERENCE_API_BASE_URL` at a wrong address locally), the card shows a red message ending "This check wasn't counted."
- [ ] The free-check counter does not go down.

## 7. Signing up to download (the main path)

**As** a visitor with results, **I want to** download the marked-up image, **so that** I can fix or share it.

- [ ] The **Download marked-up image** button sits at the bottom of the check panel. It's disabled until a check has run ("Run a check first.").
- [ ] With one free check unused, the hint under it says "Want your other free check? Run it before you download."
- [ ] Signed out, clicking it opens "Create a free account to download" with **Sign up free** and **Log in**.
- [ ] **Sign up free** goes to signup. After signup and the email code, you return to the same try and **the download starts by itself**.
- [ ] The downloaded PNG has the numbered boxes drawn on it.
- [ ] A box opens: "Your image is downloading. Want to keep checking? Start your 14-day free trial." with **Start 14-day free trial** and **Not now**.
- [ ] The top bar now shows step 3 (Download) as current. The panel shows "Downloaded ✓" and **Start 14-day free trial**.
- [ ] The cards are read-only: "This file is saved to your account. Finish setup to run more checks".

## 8. Logging in with an existing account to download

- [ ] Choose **Log in** in the box (not-onboarded account): you return to the same try and the download starts by itself.
- [ ] Same with an **onboarded** account: the download works, and the box offers **Open Quick Analysis**.
- [ ] **Sign in** in the top bar (not the Download box) returns you to the try **without** starting a download.

## 9. One free download only

- [ ] After downloading, reload the page. The panel says "Free download used" and offers no download button.

## 10. A clean design

**As** a visitor whose design has no issues, **I want to** hear that clearly.

- [ ] Upload a clean image and run a check that finds nothing. The bottom of the panel says "Your design looks clean ✓" and shows no download button.

## 11. Finishing setup keeps the file

**As** a new user who downloaded, **I want** my file in my workspace after onboarding.

- [ ] Click **Finish setup**, complete onboarding (create an organisation).
- [ ] Open **Quick Analysis** in the app: the tried file is there with its results.

## 12. Who gets sent elsewhere

- [ ] Onboarded user opens `/qc-tool/try`: redirected to `/quick-analysis`.
- [ ] Client user opens `/qc-tool/try`: redirected to `/client-portal`.
- [ ] Not-onboarded user who already saved a try opens `/qc-tool/try`: redirected to that try.
- [ ] Signed-in, not-onboarded user with no saved try: sees the upload page with **Finish setup** in the top bar.

## 13. Edge cases

- [ ] **Another browser or device:** copy the `/try/<id>` link into a different browser. It shows "This check isn't available here" with **Start a new check** and **Sign in**.
- [ ] **Expired (after 24 hours):** shows "This check has expired. Files are deleted after 24 hours." with **Start a new check**. (To test without waiting, a developer must change `expires_at` on the test row. Ask first: the database is shared with production.)
- [ ] **Made-up id** (`/qc-tool/try/00000000-0000-0000-0000-000000000000`): shows the "isn't available here" screen, not a crash.
- [ ] **Slow load:** while loading, grey placeholder blocks show, not a blank page.
- [ ] **Too many tries from one network:** the upload says "You've used today's free checks from this network…"

## 14. Phone (375 px wide)

Use Chrome DevTools device mode (iPhone SE) or a real phone.

- [ ] No sideways scrolling on any step.
- [ ] Step 1: the button and text fit, and the steps bar sits under the logo.
- [ ] Step 2: the image on top, checks and issues below, **Download marked-up image** stays at the bottom.
- [ ] The sign-up box and the free-trial box fit the screen, with full-width, easy-to-tap buttons.
- [ ] Long file names are cut with "…" and don't break the layout.

## 15. Keyboard and screen reader

- [ ] Tab reaches every button and link in order, each with a visible blue focus ring.
- [ ] Enter / Space runs checks; Escape closes the "Run again?" dialog.
- [ ] With a screen reader (NVDA or VoiceOver), finishing a check announces "Spelling check done: 2 issues". Errors are read out.

---

**Report a failure as:** story number, step, what you expected, what you saw, a screenshot, and the browser/device.
