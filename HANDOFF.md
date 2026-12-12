# LeetCode Bisect — Handoff State

## Current Status (at commit `1ece144`)
- **Repo:** `C:\Users\athar\.gemini\antigravity\scratch\leetcode-bisect`
- **Stack:** Plain JavaScript (Chrome Manifest V3), zero frameworks, zero bundler, zero backend, `node:test` for unit tests.
- **Automated tests:** `node --test tests/*.test.js` -> 22/22 passing (`diff`, `session`, `storage`, `verdict`, `analyzer`).
- **Milestones:**
  - **M0 (Skeleton):** Passed.
  - **M1 (Monaco editor read):** Passed on 3 problems.
  - **M2 (Debounced snapshots, diffs, storage cap):** Passed (`26` snapshots, `8160 / 204800` bytes on `3sum-closest`).
  - **M3 (Verdict capture):** `Wrong Answer` (`11`), `Runtime Error` (`15`), `Compile Error` (`20`), and `Accepted` (`10`) verified live on LeetCode. **One manual check left:** submit `while(true) {}` at the top of a function to confirm `Time Limit Exceeded`.
  - **M4 ("Where did I go wrong?" + Gemini):** Passed! Options page saved Gemini key (`gemini-3.8-flash`), button rendered next to Submit, and clicking it on `3sum-closest` Runtime Error returned valid JSON (`first_bad_snapshot_index: 0`, `confidence: 1`, accurate fix).
  - **M5 (Accuracy Gate — NEXT):** Not built yet. Plan: capture `problemTitle`/`problemStatement` onto sessions (since LeetCode unmounts description on `/submissions/.../`), add 1-click JSON export in `src/options.html`, build `src/eval.js` + `scripts/eval.js` (`node:test` tested), collect 20 real failing sessions, hand-label `labels.json` before running, keep >=8 holdout sessions, require >=10/20 hits (exact or +/-1).
  - **M6 (Cartoon) & M7 (README):** Blocked until M5 passes (>=10/20).

## Verified Live LeetCode & Extension Facts (Do Not Re-Guess)
- **Extension architecture:**
  - `src/page-bridge.js` runs in `"world": "MAIN"` to access `window.monaco`, hook `history.pushState`/`replaceState`/`popstate` (LeetCode uses SPA routing), and passively wrap `window.fetch`.
  - `src/selectors.js` loads **only** in the `ISOLATED` content script and sends plain cloneable config fields to `page-bridge.js` via `LC_BISECT_BRIDGE_READY` / `LC_BISECT_INIT` `postMessage` handshake (functions cannot be sent over `postMessage`).
- **Monaco models:** `monaco.editor.getModels()` has a non-`plaintext` solution model and a `plaintext` auxiliary model; `model.getValue()` reads exact text. On initial load, LeetCode fires `init` with `""` then populates starter code; `session.js` treats the first settled buffer as `initialCode`.
- **Verdict endpoints:** Submit posts to `/problems/<slug>/submit/` (`{ submission_id }`) and polls `/submissions/detail/<id>/v2/check/` until `finished: true` / `state: "SUCCESS"`. Key fields: `status_code`, `status_msg`, `last_testcase`, `expected_output`, `code_output`, `std_output`, `total_correct`, `total_testcases`, `runtime_error`/`full_runtime_error`.
- **Verified DOM selectors (all in `src/selectors.js`):**
  - Title link: `a[href="/problems/<slug>/"]`
  - Description: `[data-track-load="description_content"]` (fallback `[data-qd-rendered-description]`)
  - Submit button: `button[data-e2e-locator="console-submit-button"]` (wrapped in `[data-state]` Radix tooltip; mount UI outside `[data-state]`).
- **Gemini REST API:** `POST https://generativelanguage.googleapis.com/v1beta/models/<model>:generateContent` with header `x-goog-api-key`, `generationConfig: { responseMimeType: "application/json", responseJsonSchema }`, default model `gemini-3.8-flash`.

## Rules for Next Agent
1. Think before coding: short plan + assumptions, wait for user approval per milestone.
2. Plain JS only, no frameworks/bundler/backend, `node:test` for tests.
3. Surgical changes per milestone, small commits.
4. Never guess LeetCode DOM/endpoints; verify in Chrome DevTools if anything changes.
5. Push back on M6/M7/animation/polish until M5 (>=10/20 accuracy gate) passes.
