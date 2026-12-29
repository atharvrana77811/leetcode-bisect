# Manual Testing Checklist

## M0 — Repo and Skeleton

**Pass criteria:** The `[leetcode-bisect] loaded` console log appears on three different LeetCode problem pages.

- [ ] Open `chrome://extensions` in Chrome and enable **Developer mode**.
- [ ] Click **Load unpacked** and select this repository folder (`leetcode-bisect`).
- [ ] Verify the extension loads with no manifest errors or warnings.
- [ ] Open Problem 1 (e.g., `https://leetcode.com/problems/two-sum/`), open Chrome DevTools (`Ctrl+Shift+J`), and confirm `[leetcode-bisect] loaded` appears in the Console.
- [ ] Open Problem 2 (a different problem URL) and confirm `[leetcode-bisect] loaded` appears in the Console.
- [ ] Open Problem 3 (a third different problem URL) and confirm `[leetcode-bisect] loaded` appears in the Console.
- [ ] Note whether navigating from one problem to another *inside* LeetCode (without reloading) also logs `"loaded"`, or if it only logs on a full page load.

## M1 — Read the Editor Reliably

**Pass criteria:** The exact code in the editor is read correctly after typing, pasting, and undo, on 3 problems.

- [ ] Reload the extension on `chrome://extensions` (click the circular refresh icon).
- [ ] Repeat the following on **3 different LeetCode problem pages** (e.g., `two-sum`, `valid-parentheses`, `merge-two-sorted-lists`):
  - [ ] Confirm `[leetcode-bisect] code` logs initially with `reason: "init"` and matches the starter template in the editor.
  - [ ] **Typing:** Type a few lines in the editor and confirm the latest `[leetcode-bisect] code` log's `code` field matches the editor text character-for-character (including indentation and newlines).
  - [ ] **Pasting:** Paste a multi-line block (e.g., 10+ lines) into the editor and confirm the logged `code`, `length`, and `lines` match the editor exactly.
  - [ ] **Undo:** Press `Ctrl+Z` to undo the paste/typing and confirm the logged `code` reverts to match the editor exactly.

## M2 — Debounced Snapshots, Diffs, and Storage

**Pass criteria:**
1. All unit tests pass (`node --test`).
2. After ~10 minutes of real solving, the stored timeline matches what you actually did, and storage stays within the per-problem cap.

- [ ] Run `node --test` in the repo root and confirm all tests in `tests/` pass.
- [ ] Refresh **LeetCode Bisect** (`↻`) on `chrome://extensions` and reload a LeetCode problem tab (`F5`).
- [ ] Solve a problem normally for ~10 minutes (typing, pausing >=2s between logical edits, editing and reverting within 2s, switching problems or closing tab).
- [ ] Open DevTools Console, switch context dropdown (`top ▼`) to **`LeetCode Bisect`**, and run:
  - `JSON.parse(await __LC_BISECT_EXPORT_PROBLEM__())` — inspect `initialCode` and `snapshots` timestamps/diffs and verify they match your actual edits (no snapshot for starter template load, no empty no-op snapshots, ~2s pause grouping).
  - `await __LC_BISECT_STORAGE_STATS__()` — confirm `bytesUsed <= capBytes` (`204800`).


## M3 — Verdict and Failing-Case Capture

**Pass criteria:** `Wrong Answer`, `Time Limit Exceeded`, `Runtime Error`, and `Accepted` are each detected correctly at least once, with the failing case attached.

- [ ] Refresh **LeetCode Bisect** (`↻`) on `chrome://extensions` and reload a LeetCode problem tab (`F5`).
- [ ] **Wrong Answer:** Submit a solution with a wrong answer and confirm `[leetcode-bisect] verdict captured` logs `verdict: "Wrong Answer"` with `failingCase.input`, `expectedOutput`, and `actualOutput`.
- [x] **Time Limit Exceeded:** Submit an infinite loop (e.g. `while (true) {}`) and confirm `[leetcode-bisect] verdict captured` logs `verdict: "Time Limit Exceeded"` with `failingCase.input` (if any `raw verdict payload` logs, paste it so we verify any extra TLE fields). **Verified live:** LeetCode showed Time Limit Exceeded and the cat correctly identified the infinite-loop snapshot from the captured verdict.
- [ ] **Runtime Error:** Submit code that crashes (e.g. `vector<int> v; return v.at(10);` or divide by zero / null deref) and confirm `[leetcode-bisect] verdict captured` logs `verdict: "Runtime Error"` with `failingCase.input` and `failingCase.error`.
- [ ] **Accepted:** Submit a working solution and confirm `[leetcode-bisect] verdict captured (Accepted -> session ended)` logs and `JSON.parse(await __LC_BISECT_EXPORT_PROBLEM__())` includes `verdicts` and `endReason: "accepted"`.

## M4 — "Where did I go wrong?" Button and Gemini Call

**Pass criteria:** On one recorded wrong submission, clicking the button returns valid JSON (`{ first_bad_snapshot_index, why_it_is_wrong, what_to_do_instead, confidence }`) and a sensible explanation.

- [ ] Refresh **LeetCode Bisect** (`↻`) on `chrome://extensions` (note new `host_permissions` for `generativelanguage.googleapis.com`).
- [ ] Open extension **Details → Extension options** (or click **Open Options** from the panel) and save your Gemini API key.
- [ ] Reload a LeetCode problem tab (`F5`) and verify the minimal **`Where did I go wrong?`** button appears next to **Submit**.
- [ ] Solve with a deliberate bug (or use a recorded failing submission), confirm the failing verdict is captured, and click **`Where did I go wrong?`**.
- [ ] Confirm the result panel displays valid JSON with `first_bad_snapshot_index`, `why_it_is_wrong`, `what_to_do_instead`, and `confidence`, and that the explanation accurately points to the bad edit.

## M5 — Evaluation Harness and Accuracy Gate

**Pass criteria:** A labeled set of ≥20 eligible real failing sessions (with stored problem title/statement) scores **≥10/20 hits** (predicted `first_bad_snapshot_index` exact or ±1 vs the hand label), reported separately for the frozen holdout set, **and beats both no-model baselines** (always-first-snapshot and always-last-snapshot guesses scored the same way — trivial timelines can make ±1 hits easy). **Do not start M6/M7 until this gate passes.**

**Status: WAIVED by user.** The harness/pipeline was verified live on real sessions (context capture, export, dry-run eligibility, verdict fix) and partial collection reached 11 eligible of 22 sessions, but the numeric ≥10/20 gate was not run. The user directed proceeding to M6. This waiver does not change the harness — rerun the steps below anytime to measure the gate retroactively.

Harness: `src/eval.js` (scoring/eligibility) + `scripts/eval.js` (CLI) + `tests/eval.test.js`. Export comes from the options page (**Export all sessions (JSON)**).

**Quick harness smoke test (synthetic fixtures, not gate data):** `node scripts/eval.js --sessions samples/sessions.json --labels samples/labels.json --dry-run` — should report 4 rows, 4 dry-run, 0 excluded/missing. The 4 sample sessions + labels also exercise the live path once `GEMINI_API_KEY` is set. **Export shareable session** in Options strips the problem statement for sharing; do not use that copy for the gate (it is anonymized, so `getEligibility` flags `missing-problem-statement`).

- [ ] **TLE check (last M3 item):** Submit `while (true) {}` at the top of a function and confirm `[leetcode-bisect] verdict captured` logs `verdict: "Time Limit Exceeded"`. If extra TLE fields appear in `raw verdict payload` logs, paste them for verification before relying on TLE sessions in the labeled set.
- [ ] Run `node --test` in the repo root and confirm all tests in `tests/` pass (including `eval.test.js`).
- [ ] **Collect 20 real failing sessions** with the current build: solve/submit failing attempts normally on LeetCode (Wrong Answer / Runtime Error / Compile Error / TLE) so each exported session has ≥1 snapshot, a failing verdict, and non-null `problemTitle`/`problemStatement`. Sessions recorded before M5 Commit 1 lack stored context and will be reported `excluded` (`missing-problem-statement`) — do not count them toward the 20. Sessions with no failing verdict or no meaningful snapshot are likewise excluded and reported.
- [ ] **Export** from the options page and save the download as `sessions.json` in the repo root (git-ignored).
- [ ] **Hand-label before running any eval:** create `labels.json` mapping each chosen sessionId to your judged first bad snapshot. Decide the holdout set (≥8 sessions) **before** running: `"<sessionId>": { "firstBadSnapshotIndex": <int>, "holdout": true }`; dev sessions use a plain integer or `"holdout": false`. Do not tune prompts on holdout sessions.
- [ ] **Dry-run first** (no network, no API key): `node scripts/eval.js --sessions sessions.json --labels labels.json --dry-run` — confirm 20 eligible, 0 excluded/missing (fix the labeled set, not the harness, if not), and inspect `eval-results.json` prompt sizes.
- [ ] **Smoke live run on 1–2 dev sessions:** `$env:GEMINI_API_KEY="<your key>"` (PowerShell) then `node scripts/eval.js --sessions sessions.json --labels labels.json --limit 2`.
- [ ] **Full live run:** `node scripts/eval.js --sessions sessions.json --labels labels.json` — confirm the printed gate line: `hitsWithin1 >= 10` out of 20 eligible **and** `beatsBaselines=true` (the `baselines (no model): alwaysFirst=... alwaysLast=...` line must both be lower than the model score) = **PASS** (dev/holdout breakdown printed separately). `INSUFFICIENT DATA` means <20 eligible labeled sessions; `FAIL` means <10 hits or not beating a baseline.
- [ ] If the gate fails: iterate prompt/analyzer changes using **dev sessions only**, then re-run the full set once. Record the final `eval-results.json` summary (hits, exact vs ±1, dev vs holdout) in the commit/PR description before starting M6.

## M6 — Cartoon Mascot

**Pass criteria:** A clickable cartoon sits near Run/Submit on problem pages (placement varies per problem), watches idle, and clicking it after a failed Run/Submit shows the same analysis answer as the old text button ("here you were wrong / do this instead"), with thinking/happy/sad face states.

- [ ] Refresh **LeetCode Bisect** (`↻`) on `chrome://extensions` and reload LeetCode problem tabs (`F5`).
- [ ] On 3 different problems, confirm the cartoon appears near Run/Submit and the spot differs between problems (same spot when revisiting the same problem).
- [ ] Confirm the idle cartoon gently bobs, and hover shows the `Where did I go wrong?` tooltip.
- [ ] On a problem with a recorded failing verdict, click the cartoon: face switches to thinking while analyzing, then happy with the result panel showing first bad snapshot + explanation. Screenshot it.
- [ ] Click the cartoon with no failing verdict recorded: sad face + "No failing Run or Submit verdict recorded" panel message.
- [ ] Confirm the old text button is gone, analysis results match the pre-M6 button behavior, and all `node --test` tests still pass. (Optional: enable reduced-motion OS setting and confirm bobbing stops.)

## Analytics Dashboard + Sequential Next-Error (post-M7)

**Pass criteria:** Options → **My Analytics** shows session/verdict/histogram/most-failed stats matching the exported sessions; saved cat answers tally into mistake-step categories; panel **Next error** walks distinct bugs then reports none left.

- [ ] Refresh **LeetCode Bisect** (`↻`) and reload a problem tab. Open Options → **My Analytics** (auto-loads; **Refresh analytics** re-reads).
- [ ] Cross-check totals against an exported `sessions.json`: session count, solved count, verdict counts, most-failed problem.
- [ ] Make a session with **two distinct bugs in separate snapshots** (≥2s pause between edits), submit fail, click cat → answer #1, click **Next error →** → a *different* snapshot/bug, click again → "No further distinct error found in this timeline." (when no third bug exists).
- [ ] After those clicks, Refresh analytics: **Saved cat analyses** count increased and mistake-step bars appear (keyword estimate disclaimer shown).
- [ ] Export sessions again: file shape is still sessions-only (no analyses leak into eval input). Use **Erase all my data** on a throwaway profile/backup first and confirm analytics return to the empty state.
