# Chrome Web Store listing — LeetCode Bisect

Status: **not submitted yet.** This file is the copy + asset checklist for when the
maintainer is ready to register the $5 Chrome Web Store developer account and submit
(typically 1–3 business days for review). Do not link "Install from Chrome Web Store"
in the README until the listing is live.

## Listing fields

**Name (45 char max):** `LeetCode Bisect — First Bad Edit`

**Summary (132 char max):** `Catch the exact edit that broke your LeetCode solution. A cat mascot watches your code and explains the fix.`

Character count of the summary: 121 / 132.

**Category:** Developer Tools

**Language:** English

**Description:**

> Meet the cat. It quietly watches you solve LeetCode problems and, when a
> submission fails, tells you **which edit broke your solution** and **what to
> change instead**.
>
> How it works:
> 1. Solve normally on leetcode.com — the extension records debounced edit
>    snapshots locally (no background server).
> 2. Run or Submit as usual. Verdicts are captured passively, including the
>    failing test case.
> 3. After a failure, click the cat near the Run/Submit buttons. Your edit
>    timeline + failing case are sent to Google Gemini using **your own free API
>    key**; Gemini reads the timeline (no automated binary search) and the cat
>    answers with the first bad snapshot, why it is wrong, a concrete fix, and
>    the optimal complexity.
>
> Also included:
> - **Accepted but slow?** Shows runtime/memory percentile and flags bottom-30%
>   solutions with a one-line hint (no extra API call).
> - **Complexity analysis:** asks which edit introduced a TLE regression, using
>   the same snapshot history.
> - **Mistake-pattern coaching:** "This is your 4th off-by-one this week."
> - **My Analytics:** local dashboard of solved rate, failed problems, and
>   mistake steps.
> - **Guided key setup:** the cat links to Google AI Studio and Extension Options,
>   where you paste, save, and test your Gemini key; it is stored only in this browser.
>
> Privacy: no backend, no analytics, no tracking. Problem statements are capped
> at 1,500 characters and stored locally; code is sent to Gemini only when you
> click the cat. Erase all data removes sessions and your key.
>
> Requires a free Google AI Studio API key. Desktop Chrome on
> leetcode.com/problems/* only.

**Permissions justification (for the privacy practices form):**
- `storage`: saves sessions, saved cat answers, and your Gemini API key locally.
- `scripting`: injects the recorder/cat only on `https://leetcode.com/problems/*`.
- Host permission `https://leetcode.com/*`: reads the Monaco editor and captures
  Run/Submit verdict responses on problem pages.
- Host permission `https://generativelanguage.googleapis.com/*`: calls Gemini
  only when you click the cat or test/save a key.

**Data usage disclosure:** The extension does not collect or transmit data to the
developer. Code/diffs and the failing test case are sent to Google's Gemini API
using the user's own key, only after an explicit click. No selling data, no
advertising, no analytics.

## Screenshots (1280×800, at least 3)

1. **Cat on page** — LeetCode problem page with the black cat peeking near the
   Run/Submit buttons (idle state).
2. **Failed submit + answer** — Wrong Answer verdict on the page with the cat
   panel open showing first bad snapshot, why it is wrong, what to do instead,
   optimal approach, and coaching line.
3. **Key setup walkthrough** - Cat panel showing the 3-step "Open AI Studio -> copy key -> open Extension Options" flow; key entry and testing happen only in Options.
4. **Accepted but slow** — Accepted verdict panel with runtime/memory percentile
   and bottom-30% hint + "Which edit made it slower?" button.
5. **Analytics dashboard** — Options page "My Analytics" plain-language summary.

Do not keyword-stuff the listing; Google warns this can lead to suspension. Lead
with the core use case (find the first edit that broke the solution).

## Submission checklist

- [ ] Register Chrome Web Store developer account ($5 one-time).
- [ ] Zip the extension WITHOUT `.git`, `tests`, `samples`, `docs`, `sessions.json`,
      or `labels.json` (only `manifest.json`, `src/`, `LICENSE`).
- [ ] Verify `manifest.json` has no unused permissions.
- [ ] Upload icons (128×128 store icon; extension currently uses the inline SVG
      mascot — add PNG icons in manifest if the store requires them).
- [ ] Upload 3+ screenshots (1280×800).
- [ ] Fill privacy practices form with the justification above.
- [ ] After approval: replace the README "Install (developer mode)" section with
      the one-line Web Store install link and remove developer-mode instructions.
- [ ] Do not claim the ≥10/20 accuracy gate passed until it has actually been run
      and the number is in the README.
