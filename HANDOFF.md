# LeetCode Bisect — Handoff State

## Current Status (M8 roadmap pass)

- **Roadmap changes implemented on top of M7:**
  - **P0:** cat is now sleeping/greyed-out/disabled when no failing verdict exists (or a flagged slow-Accepted verdict); never a dead click.
  - **P1:** inline 3-step BYOK walkthrough in the cat panel with auto-test-on-paste + green check; Accepted-but-slow runtime/memory percentile feedback (bottom-30% hint, no extra API call); complexity analysis mode/prompt for TLE + Accepted-but-slow; prompt static prefix first for Gemini implicit caching; structured JSON schema adds `optimal_complexity` + `maxOutputTokens: 1024`.
  - **Correctness hardening (post-M8):** content script listens for `DATA_ERASED` and the storage erase marker, discards live recorders/timers, waits for in-flight writes, and suppresses stale writes; `SUBMISSION_STARTED` captures trigger/session's snapshot boundary and `VERDICT_EVENT` routes by origin slug/session even after SPA navigation; late Run verdicts after Accepted are rejected; new sessions request `READ_CODE`. Tests now **75/75** passing.
  - **P2:** inline mistake-pattern coaching ("This is your 4th off-by-one this week"); token trim (1,500-char statement, compressed diffs, 4,000-char initial code); cat states sleeping/key/slow; optimal-complexity line in answers.
  - **P3/runtime:** shareable anonymized session export + `samples/` (4 synthetic labeled sessions) + `docs/CHROME_WEB_STORE_LISTING.md` copy/checklist; XHR hook alongside fetch in `page-bridge.js`; batching local writes + `chrome.storage.session` active-session cache; static `content_scripts` restored in manifest as the guaranteed loader plus background `scripting` injection for SPA routes (programmatic-only injection left the cat missing on fresh loads).
- **Tests:** `node --test tests/*.test.js` -> 75/75 passing. Harness smoke: `node scripts/eval.js --sessions samples/sessions.json --labels samples/labels.json --dry-run` -> 4 rows, 0 excluded/missing. There is **no in-repository browser E2E harness**; custom headless-browser checks done outside the repo do not count as repo coverage. Snapshots are debounced after typing pauses (not on every Run/Submit), and Gemini reads the timeline (no binary search despite the name).
- **Still user-only / not done:** run the ≥10/20 accuracy gate with 20 real labeled sessions and put the real number in README; live LeetCode re-verification of new cat states / percentiles / complexity analysis / XHR capture / programmatic injection / erase-all across open tabs / SPA origin verdict routing; Web Store registration/submission. Synthetic samples do NOT count toward the gate.

## Previous Status (M7 README commit)
- **Repo:** `C:\Users\athar\.gemini\antigravity\scratch\leetcode-bisect` — GitHub: `https://github.com/atharvrana77811/leetcode-bisect` (remote `origin`, branch `main`)
- **Stack:** Plain JavaScript (Chrome Manifest V3), zero frameworks, zero bundler, zero backend, `node:test` for unit tests.
- **Automated tests:** `node --test tests/*.test.js` -> 55/55 passing (`diff`, `session`, `storage`, `verdict`, `analyzer`, `stats`, `eval`).
- **Milestones:**
  - **M0 (Skeleton):** Passed.
  - **M1 (Monaco editor read):** Passed on 3 problems.
  - **M2 (Debounced snapshots, diffs, storage cap):** Passed (`26` snapshots, `8160 / 204800` bytes on `3sum-closest`).
  - **M3 (Verdict capture):** `Wrong Answer` (`11`), `Runtime Error` (`15`), `Compile Error` (`20`), `Accepted` (`10`), and `Time Limit Exceeded` (`while(true){}` submit, cat correctly identified the infinite-loop snapshot) all verified live on LeetCode.
  - **M4 ("Where did I go wrong?" + Gemini):** Passed! Options page saved Gemini key (`gemini-3.8-flash`), button rendered next to Submit, and clicking it on `3sum-closest` Runtime Error returned valid JSON (`first_bad_snapshot_index: 0`, `confidence: 1`, accurate fix).
  - **M5 (Accuracy Gate):** Code built and verified live (`03e74ec` context capture, `803b015` options export, `80f079c` eval harness in `src/eval.js` + `scripts/eval.js`, `6c1fd28` Run-verdict fix: Run check payloads say "Accepted" even at 1/2 correct, so totals now override). **Numeric >=10/20 gate NOT run — waived by user** after verifying the pipeline works live on real sessions (partial collection: 22 sessions, 11 eligible). Re-running the gate later only needs 20 labeled eligible sessions + `scripts/eval.js`.
  - **M6 (Cartoon):** Passed live. Yellow round mascot replaced by a hand-drawn SVG black cat peeking over an edge (big green eyes; idle/thinking/happy/sad states), per-problem placement near Run/Submit, click = same analysis. Also: duplicate raw-JSON panel block removed (`1b8a4c7`); default model switched to `gemini-3.5-flash-lite` after live timing (3.8-flash 10–54s vs lite ~2s, lite explanations verified correct) (`412666a`); student-ready Options (setup steps, Test Key, Erase all data, no key auto-fill) (`3c141fa`). Post-review hardening: timeline capping now keeps earliest+latest snapshots with an omission note (`fd6300d`); eval gate also requires beating always-first/always-last baselines (`5e71dd5`); MIT LICENSE + animated demo GIF at `docs/demo.gif`. **Still open (user-only):** collect 9+ more eligible sessions, hand-label, run `scripts/eval.js` for a real accuracy number; TLE live check; LinkedIn About/headline update (maintainer's own account).
  - **M7 (README):** Passed. Root `README.md` written (install, BYOK setup, privacy/key safety, troubleshooting, architecture, honest limits incl. waived accuracy gate) and pushed to GitHub. **All milestones M0–M7 complete** (M5 numeric gate waived, see above).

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
- **Gemini REST API:** `POST https://generativelanguage.googleapis.com/v1beta/models/<model>:generateContent` with header `x-goog-api-key`, `generationConfig: { responseMimeType: "application/json", responseJsonSchema }`, default model `gemini-3.5-flash-lite` (changed after live timing: 3.8-flash took 10–54s/answer, lite ~2s with correct detailed explanations; 3.8-flash remains an options preset).

## Rules for Next Agent
1. Think before coding: short plan + assumptions, wait for user approval per milestone.
2. Plain JS only, no frameworks/bundler/backend, `node:test` for tests.
3. Surgical changes per milestone, small commits.
4. Never guess LeetCode DOM/endpoints; verify in Chrome DevTools if anything changes.
5. Push back on M6/M7/animation/polish until M5 (>=10/20 accuracy gate) passes.
