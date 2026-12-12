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
