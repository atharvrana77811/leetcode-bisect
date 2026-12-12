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
