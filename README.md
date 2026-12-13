# LeetCode Bisect

A Chrome extension that records your LeetCode coding sessions and, when a submission fails, pinpoints **the first edit that broke your solution** — then explains what went wrong and what to do instead.

Meet the cat: a black-cat cartoon sits near the Run/Submit buttons (its spot changes per problem). It quietly watches you solve. When your code fails, **click the cat** and it tells you where you went wrong.

## How it works

1. You solve normally on LeetCode. The extension silently records debounced edit snapshots (diffs) of your code.
2. LeetCode Run/Submit verdicts are captured passively, including the failing test case.
3. You click the cat → your edit timeline + failing case are sent to Google Gemini → you get:
   - **First bad snapshot:** the earliest edit that introduced the bug
   - **Why it is wrong:** what that edit broke
   - **What to do instead:** the specific fix

The cat changes face while it works: idle → thinking → happy (answer ready) / sad (error). If one edit introduced several problems, the panel's **Next error** button asks for the next distinct bug (and says so when none remain).

**My Analytics** (Options page) tallies your history: sessions/solved rate, verdict breakdown, most-failed problems, where your code usually first breaks, and — from saved cat answers — your most frequent mistake steps (off-by-one/bounds, wrong condition, syntax, etc.). Mistake-step categories are a transparent keyword estimate from the cat's explanations, not ground truth.

## Demo

![Illustrated demo: cat watches code, code fails, click cat for first-bad-edit answer](docs/demo.svg)

*Illustrated demo (animated diagram, not a screen recording): the cat watches, the submission fails, and clicking the cat returns the first bad edit plus the fix.*

## Install (developer mode)

Currently distributed as unpacked source (not yet on the Chrome Web Store):

1. Clone/download this repo.
2. Open `chrome://extensions`, enable **Developer mode**.
3. Click **Load unpacked** and select this folder.
4. Reload any LeetCode problem tab — the cat appears next to Run/Submit.

## Setup: your own Gemini API key (BYOK)

Each user brings their own free Gemini API key — there is no server and no shared key:

1. Open the extension **Options** page (Details → Extension options).
2. Get a free key from Google AI Studio ("API keys"), paste it, **Save**, then **Test Key**.
3. Default model is `gemini-3.5-flash-lite` (fast, ~2s per answer in live testing). `gemini-3.8-flash` is available in the dropdown as a slower alternative, or enter a custom model ID.

Key safety:

- Your key is stored only in this browser's extension storage and sent only to Google's API over HTTPS when you click the cat. LeetCode pages never see it, it is never logged, and session exports never include it.
- For extra safety, create a **dedicated key** restricted to the Generative Language API with a usage cap, and rotate it if you ever share a screenshot showing it.
- On a shared/school computer, use **Erase all my data** in Options when you finish — it deletes recorded sessions and your saved key.

## Privacy

- Sessions (code snapshots, diffs, verdicts) are stored **locally** in `chrome.storage.local`, capped per problem (200 KB / 25 sessions, oldest evicted). The stored problem statement is capped at 3,000 characters. Cat answers you request are also saved locally (newest 200) to power My Analytics mistake-step tallies; **Erase all my data** deletes sessions, saved answers, and your key together.
- Code and diffs are sent to the Gemini API **only when you click the cat**. No analytics, no tracking, no backend — the extension never phones home.
- **Export all sessions (JSON)** in Options downloads your sessions for backup/evaluation. Your API key is structurally excluded from the export.

## Troubleshooting

- **Cat not visible:** refresh the extension on `chrome://extensions`, then reload the LeetCode tab. The cat only appears on `leetcode.com/problems/*` pages.
- **"No failing verdict recorded":** run/submit a failing attempt first, then click the cat.
- **"No Gemini API key":** open Options from the panel button, paste your key, Save, Test Key.
- **Slow answers:** switch the model to `gemini-3.5-flash-lite` in Options (the default). The heavier model took 10–54s per answer in live testing.
- **Console helpers:** in DevTools console context `LeetCode Bisect`, `__LC_BISECT_EXPORT_PROBLEM__()` and `__LC_BISECT_STORAGE_STATS__()` inspect the current problem's stored session.

## For developers

Plain JavaScript only — no frameworks, no bundler, no backend. MV3 with two worlds: a MAIN-world page bridge (Monaco access + passive fetch wrapping for verdicts) and ISOLATED-world content scripts.

| File | Role |
| --- | --- |
| `manifest.json` | MV3 config, permissions, content-script worlds |
| `src/page-bridge.js` | MAIN world: Monaco reads, SPA routing, verdict fetch capture |
| `src/selectors.js` | Centralized LeetCode selectors/endpoints (single fix point when LeetCode changes) |
| `src/diff.js` | Line diffs between snapshots |
| `src/session.js` | Debounced recorder + session lifecycle (incl. stored problem title/statement) |
| `src/storage.js` | Per-problem persistence with byte/session caps |
| `src/verdict.js` | Verdict normalization (incl. Run totals overriding a misleading "Accepted") |
| `src/analyzer.js` | Gemini prompt builder + strict JSON response validation |
| `src/content.js` | Cat mascot UI, result panel, console helpers |
| `src/background.js` | Service worker: Gemini calls with your key (keys never enter page context) |
| `src/options.html` / `src/options.js` | Key/model settings, test-key, export, erase-all, My Analytics dashboard |
| `src/stats.js` | Pure dashboard aggregation + mistake-step keyword classifier |
| `src/eval.js` + `scripts/eval.js` | M5 accuracy-gate harness (label parsing, ±1 scoring, CLI) |

Run the tests (Node `node:test`, no dependencies):

```bash
node --test tests/*.test.js
```

Evaluation harness (see `TESTING.md` M5 for the full protocol):

```bash
node scripts/eval.js --sessions sessions.json --labels labels.json --dry-run
GEMINI_API_KEY=... node scripts/eval.js --sessions sessions.json --labels labels.json
```

Manual test checklists per milestone live in `TESTING.md`; project state/history in `HANDOFF.md`.

## Limitations & honest status

- Desktop Chrome on `leetcode.com/problems/*` only; selectors are verified live but LeetCode redesigns can break them (fix = one file, `src/selectors.js`).
- A Gemini API key is required for the cat's answers; only failing Run/Submit verdicts trigger analysis.
- **Accuracy gate:** the ≥10/20 labeled-session accuracy gate was **waived by the maintainer, not run** — the pipeline (recording → verdict → cat answer) is verified live on real sessions, and answers were spot-checked correct, but no accuracy percentage is claimed. The harness in `scripts/eval.js` can measure it anytime with 20 labeled sessions.
- Answer latency depends on the Gemini model/service (observed ~2s on lite, 10–54s on the heavier preset).

## License

MIT — see [LICENSE](LICENSE). Contributions welcome under the same terms.
