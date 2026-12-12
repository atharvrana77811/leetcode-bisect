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
- [ ] **Time Limit Exceeded:** Submit an infinite loop (e.g. `while (true) {}`) and confirm `[leetcode-bisect] verdict captured` logs `verdict: "Time Limit Exceeded"` with `failingCase.input` (if any `raw verdict payload` logs, paste it so we verify any extra TLE fields).
- [ ] **Runtime Error:** Submit code that crashes (e.g. `vector<int> v; return v.at(10);` or divide by zero / null deref) and confirm `[leetcode-bisect] verdict captured` logs `verdict: "Runtime Error"` with `failingCase.input` and `failingCase.error`.
- [ ] **Accepted:** Submit a working solution and confirm `[leetcode-bisect] verdict captured (Accepted -> session ended)` logs and `JSON.parse(await __LC_BISECT_EXPORT_PROBLEM__())` includes `verdicts` and `endReason: "accepted"`.

## M4 — "Where did I go wrong?" Button and Gemini Call

**Pass criteria:** On one recorded wrong submission, clicking the button returns valid JSON (`{ first_bad_snapshot_index, why_it_is_wrong, what_to_do_instead, confidence }`) and a sensible explanation.

- [ ] Refresh **LeetCode Bisect** (`↻`) on `chrome://extensions` (note new `host_permissions` for `generativelanguage.googleapis.com`).
- [ ] Open extension **Details → Extension options** (or click **Open Options** from the panel) and save your Gemini API key.
- [ ] Reload a LeetCode problem tab (`F5`) and verify the minimal **`Where did I go wrong?`** button appears next to **Submit**.
- [ ] Solve with a deliberate bug (or use a recorded failing submission), confirm the failing verdict is captured, and click **`Where did I go wrong?`**.
- [ ] Confirm the result panel displays valid JSON with `first_bad_snapshot_index`, `why_it_is_wrong`, `what_to_do_instead`, and `confidence`, and that the explanation accurately points to the bad edit.
