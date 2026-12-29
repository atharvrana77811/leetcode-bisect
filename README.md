<div align="center">

<h1>LeetCode Bisect</h1>

**Find the exact edit that broke your solution.**

A Chrome extension that quietly records your LeetCode coding sessions and, when your submission fails, uses your own Gemini API key to pinpoint the first bad edit — then explains why it is wrong, what to do instead, and the optimal complexity.

[How it works](#how-it-works) · [Install](#installation) · [Setup](#setup-gemini-api-key-byok) · [Usage](#using-the-extension) · [Troubleshooting](#troubleshooting) · [Development](#development)

</div>

---

## What is LeetCode Bisect?

When a LeetCode solution fails, the hard part is usually not the final error message — it is figuring out **which edit introduced the bug**. You may have tried three approaches and made ten small changes, and now the code is broken somewhere in the middle.

LeetCode Bisect watches your Monaco editor locally while you solve. It saves debounced snapshots of your edits and passively captures the result of every Run and Submit. When you ask for help, it sends your edit timeline, problem context, and the failing test case to Google Gemini (using **your own free API key**) and returns:

| Output | Meaning |
| --- | --- |
| **First bad snapshot** | The earliest edit that introduced the bug |
| **Why it is wrong** | A short explanation tied to the failing case |
| **What to do instead** | A concrete fix or reasoning change |
| **Optimal approach** | The expected time/space complexity and technique |
| **Next error →** | Walk through additional distinct bugs in the same timeline |

The cat mascot sits next to the Run/Submit buttons and changes state based on what is happening: sleeping, waiting for a key, idle, thinking, slow, happy, or sad.

![Demo: the cat watches code, the submission fails, and clicking the cat returns the first bad edit and fix](docs/demo.gif)

> The demo is an illustrated animation, not a screen recording.

---

## Features

- **Passive session recording** — captures debounced code snapshots with compact line diffs; no manual saving.
- **Verdict capture** — passively observes fetch and XHR responses for Run/Submit results, including failing input, expected output, actual output, errors, and Accepted runtime/memory percentiles.
- **First-bad-edit analysis** — sends a token-trimmed timeline to Gemini with a strict JSON response schema.
- **Sequential bug walkthrough** — click **Next error →** to see distinct bugs in chronological order, then a clean "No further distinct error" state.
- **Inline API key setup** — paste your Gemini key directly in the cat panel; it is tested automatically and saved only after it works.
- **One-time key storage** — the key is saved locally and persists across page reloads, tabs, browser restarts, and extension updates.
- **Accepted but slow?** — shows runtime/memory percentile feedback after an Accepted submit and flags bottom-30% results with a heuristic hint.
- **Complexity bisect** — TLE verdicts automatically use the complexity prompt; slow Accepted results offer a **Which edit made it slower?** button.
- **Mistake-pattern coaching** — inline notes like "This is your 4th off-by-one this week" plus an analytics dashboard in Options.
- **Resilient Gemini calls** — if a model is temporarily overloaded, the extension retries once and falls back to the other preset model for that request.
- **Local-first privacy** — no backend, no analytics, no tracking; code is sent to Gemini only when you explicitly click the cat or test a key.
- **Data controls** — export all sessions, export a shareable copy with the problem statement removed, change/clear your key, or erase all data.
- **Plain JavaScript, zero build step** — no frameworks, no bundler, no `npm install`.

---

## Requirements

- A desktop Chromium-based browser (Chrome, Brave, or Edge).
- Access to `https://leetcode.com/problems/*`.
- A free Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey).
- Optional for development: Node.js 18+ to run the test suite and evaluation harness.

> The extension is not yet listed on the Chrome Web Store. It is currently installed as unpacked source in developer mode.

---

## Installation

There is **no build step** and no dependency installation. You only need the repository folder.

### Step 1 — Download the project

Clone the repository:

```bash
git clone https://github.com/atharvrana77811/leetcode-bisect.git
cd leetcode-bisect
```

Or download the ZIP from GitHub and extract it to a permanent folder. Do not delete or move the folder after loading it — the browser loads the extension directly from that location.

### Step 2 — Open the extensions page

Open one of these in your browser:

- Chrome / Edge: `chrome://extensions`
- Brave: `brave://extensions`

Enable **Developer mode** (toggle in the top-right corner).

### Step 3 — Load the extension

Click **Load unpacked**, then select the `leetcode-bisect` folder — the folder that directly contains `manifest.json`.

You should see **LeetCode Bisect** appear in your extensions list. Pin it if your browser offers that option.

### Step 4 — Open a LeetCode problem

Visit any LeetCode problem page, for example:

```text
https://leetcode.com/problems/two-sum/
```

The cat mascot should appear near the **Run** / **Submit** buttons. Its spot varies by problem, but stays consistent when you revisit the same problem.

> If the cat is missing, refresh the extension on the extensions page and reload the LeetCode tab.

---

## Setup: Gemini API key (BYOK)

LeetCode Bisect uses **Bring Your Own Key** — there is no server and no shared key. Each user creates a free Gemini API key and stores it only in their own browser.

### Step 1 — Create a free Gemini API key

1. Open [Google AI Studio → API keys](https://aistudio.google.com/apikey).
2. Sign in with your Google account.
3. Create a new API key (the free tier is sufficient for normal use).
4. Copy the key. Newer keys may start with `AIza...` or `AQ...`.

### Step 2 — Add the key (pick one method)

#### Option A — Inline setup in the cat panel (easiest)

1. Click the cat on a LeetCode problem page.
2. If no key is saved, the panel walks you through three steps:
   - Open AI Studio.
   - Copy the key.
   - Paste it into the panel.
3. Pasting the key automatically tests it with Gemini.
4. A green checkmark confirms the key works and was saved.

The key is **not saved if the test fails**.

#### Option B — Options page

1. Open the extensions page and click **Details → Extension options** for LeetCode Bisect.
2. Paste the key into **Gemini API Key**.
3. Choose a model (the default `gemini-3.5-flash-lite` is recommended for speed).
4. Click **Save**.
5. Click **Test Key** and confirm the success message.

### Step 3 — You are done

The key is saved once in local extension storage. You do **not** need to re-enter it after refreshing LeetCode, reopening tabs, restarting the browser, or updating the extension. You only need to enter it again if you click **Clear Key**, use **Erase all my data**, or switch to a different browser profile.

### Key safety

- The key is stored in this browser's extension storage and sent only to Google's Gemini API over HTTPS.
- LeetCode page scripts cannot read the key.
- The key is never included in session exports.
- For extra safety, create a dedicated key restricted to the Generative Language API with a usage cap.
- If you share a screenshot that shows your key, rotate/revoke it in Google AI Studio.
- On a shared or school computer, use **Erase all my data** when you finish.

---

## Using the extension

### 1. Solve a problem normally

Open a LeetCode problem and write code as usual. The extension records debounced edit snapshots in the background — no buttons to press while coding.

### 2. Run or Submit

When LeetCode returns a result, the extension captures it automatically.

The cat's state tells you what is available:

| Cat state | Meaning |
| --- | --- |
| **Sleeping / greyed out** | No failing Run/Submit verdict recorded yet. The cat is intentionally not clickable. |
| **Key icon** | A failing attempt exists, but no Gemini API key is saved. Click the cat to add one. |
| **Idle** | Ready to analyze a failing attempt. Hover shows "Where did I go wrong?". |
| **Thinking** | Gemini request in progress. |
| **Slow** | Still waiting after 8 seconds; the panel offers a one-click switch to the lite model and retry. |
| **Happy** | Analysis finished; click to view the answer. |
| **Sad** | Something went wrong; click to try again. |

### 3. Click the cat after a failure

The panel shows:

- **First bad snapshot** — the snapshot index that introduced the bug.
- **Confidence** — the model's confidence from 0 to 1.
- **Why it is wrong** — tied to the actual edit and failing case.
- **What to do instead** — the fix to apply.
- **Optimal approach** — expected time/space complexity and technique.
- **Coaching line** — repeated mistake patterns, when detected.
- **Next error →** — find another distinct bug in the same timeline.

Clicking **Next error →** keeps walking through distinct errors and ends with:

> No further distinct error found in this timeline.

It will not repeat the same bug in a loop.

### 4. Accepted but slow

After an **Accepted** submission, the extension shows runtime and memory percentiles when LeetCode provides them.

- If runtime or memory is in the bottom 30%, a heuristic hint appears.
- A **Which edit made it slower?** button runs the complexity analyzer on the same snapshot history.
- No extra Gemini call happens until you click that button.

### 5. Time Limit Exceeded (TLE)

TLE verdicts automatically use the complexity analyzer prompt, which points to the edit that made the algorithm too slow and explains the optimal complexity.

### 6. When a model is busy

If Gemini returns a temporary capacity error (for example, "This model is currently experiencing high demand"):

1. The extension retries the selected model once.
2. If it is still busy, it automatically falls back to the other preset model for that request only.
3. The result panel notes which fallback model answered.
4. Your saved model preference is not changed silently.
5. If both models are busy, the panel shows a **Try again** button.

---

## Options page

Open **Extensions → LeetCode Bisect → Details → Extension options**.

### Gemini API settings

- **Gemini API Key** — paste a key, save it, or test it. After saving, the key is not shown back in the page.
- **Gemini Model** — choose `gemini-3.5-flash-lite` (default, fast), `gemini-3.8-flash` (slower alternative), or a custom model ID.
- **Save** — saves the key/model. Leaving the key field empty keeps an already-saved key.
- **Test Key** — tests the key against Gemini. If the selected model is busy, it retries and falls back to the other preset model.
- **Clear Key** — removes the saved key only.

### Session data

- **Export all sessions (JSON)** — downloads all stored problem sessions. Useful for backup or the evaluation harness. API keys are never included.
- **Export shareable session** — downloads your latest session with the problem statement removed. Review the file before sharing it publicly; it can still contain your code and problem metadata.
- **Erase all my data** — deletes recorded sessions, saved cat analyses, the active-session cache, and your saved API key. This cannot be undone.

### My Analytics

The dashboard summarizes your local history in plain language:

- Questions practiced, correct answers, and failed attempts.
- Most common verdicts (Wrong Answer, Runtime Error, Compile Error, TLE, Accepted).
- Verdict breakdown and where in an edit timeline your code usually first breaks.
- Questions with the most failed sessions.
- Most frequent mistake steps inferred from saved cat answers.

Mistake-step categories are a transparent keyword-based estimate from the model's explanations, not ground truth. Click **Refresh analytics** to re-read stored data.

---

## Privacy and data storage

- **No backend, no accounts, no analytics, no tracking.** The extension never phones home to the developer.
- **Sessions are stored locally** in `chrome.storage.local`, capped per problem (200 KB / 25 sessions, oldest evicted).
- **Problem statements** are stored up to 1,500 characters. The analyzer prompt uses the same limit, compresses diffs to changed lines only, and caps initial code at 4,000 characters.
- **Active-session cache** uses `chrome.storage.session` (memory-backed and cleared when the browser session ends). Local writes are batched to reduce overhead.
- **Saved cat answers** are kept locally (newest 200) to power mistake-pattern coaching and analytics.
- **Gemini calls happen only on explicit action** — clicking the cat, testing a key, or running the evaluation script manually.
- **Question text and code are sent to Google's Gemini API** when you ask for analysis. Google's handling of that data is governed by its API terms.
- **Exports never include your API key.**

---

## Troubleshooting

| Problem | Fix |
| --- | --- |
| **Cat is not visible** | Refresh the extension on `chrome://extensions` (or `brave://extensions`), then reload the LeetCode tab. Make sure the URL starts with `https://leetcode.com/problems/`. |
| **Cat is greyed out / sleeping** | Run or submit a failing attempt first. The cat is intentionally disabled until there is a failing verdict (or a flagged slow Accepted result). |
| **Cat shows a key icon** | No API key is saved. Click the cat and paste a key, or add it in Options. |
| **"Extension was reloaded or disconnected"** | Refresh the LeetCode tab after reloading/updating the extension. Your saved key is still there. |
| **Key test says the model is busy** | Temporary Gemini capacity spike. The extension retries and falls back automatically; click **Try again** if both models are busy. |
| **Answers are slow** | Switch to `gemini-3.5-flash-lite` in Options, or click the one-click switch button shown after 8 seconds. |
| **"No further distinct error found"** | The analyzer believes no additional distinct bug remains in the timeline up to the failing submission. |
| **Wrong snapshot reported repeatedly** | Click **Next error →** to walk to another bug, or verify the diff timeline is captured correctly in the console helpers below. |
| **Analytics is empty** | Solve and fail a problem first, and click the cat at least once for mistake-step statistics. Click **Refresh analytics**. |
| **LeetCode changed its page** | Selectors are centralized in `src/selectors.js`; report or patch that file when LeetCode's UI changes. |

### Console helpers (for debugging)

Open LeetCode DevTools → Console, switch the context dropdown to **LeetCode Bisect**, then run:

```js
// Current in-memory session
__LC_BISECT_GET_CURRENT_SESSION__()

// Stored sessions for this problem as JSON
JSON.parse(await __LC_BISECT_EXPORT_PROBLEM__())

// Storage usage for this problem
await __LC_BISECT_STORAGE_STATS__()

// All stored sessions as JSON
await __LC_BISECT_EXPORT_ALL__()
```

---

## How it works

LeetCode Bisect uses two isolated JavaScript worlds plus an MV3 service worker:

1. **MAIN-world page bridge** (`src/page-bridge.js`) reads the Monaco editor model, hooks SPA history changes, and passively wraps `fetch` and `XMLHttpRequest` to observe verdict responses.
2. **ISOLATED-world content scripts** record debounced snapshots, normalize verdicts, render the cat and results panel, and store sessions locally.
3. **MV3 background service worker** (`src/background.js`) handles Gemini requests, key testing/saving, model selection, and SPA fallback injection. API keys stay out of page contexts.

The analyzer builds a strict JSON-schema prompt with static instructions first and dynamic problem content last. Responses are validated before display so malformed output becomes a visible error rather than broken UI.

### Project structure

```text
leetcode-bisect/
├── manifest.json              # MV3 config, permissions, content-script worlds
├── src/
│   ├── page-bridge.js         # MAIN world: Monaco reads, SPA routing, fetch/XHR hooks
│   ├── selectors.js           # Centralized LeetCode selectors/endpoints
│   ├── diff.js                # Compact unified line diffs
│   ├── session.js             # Debounced recorder + session lifecycle
│   ├── verdict.js             # Verdict normalization + percentiles
│   ├── storage.js             # Local persistence, caps, session cache
│   ├── analyzer.js            # Gemini prompt builder, schema, validator, fallback helpers
│   ├── stats.js               # Analytics, mistake classification, coaching
│   ├── content.js             # Cat UI, inline BYOK, result panel, console helpers
│   ├── background.js          # Service worker: Gemini, key test/save, injection
│   ├── options.html / .js     # Settings, exports, erase-all, analytics dashboard
│   └── eval.js                # Accuracy-gate scoring helpers
├── scripts/eval.js            # Node evaluation CLI
├── samples/                   # Synthetic sessions + labels for harness smoke tests
├── tests/                     # node:test unit tests (60 tests)
├── docs/                      # Demo GIF + Chrome Web Store listing copy
├── TESTING.md                 # Manual test checklists per milestone
├── HANDOFF.md                 # Current status and project history
├── LICENSE                    # MIT
└── README.md
```

---

## Development

No dependencies and no build step are required.

### Run the test suite

```bash
node --test tests/*.test.js
```

Current automated coverage: **60 passing tests** across diffing, session recording, verdict normalization, storage caps/queues, analyzer prompts/validation, stats, evaluation scoring, and model-fallback helpers.

### Smoke-test the evaluation harness (no API key needed)

```bash
node scripts/eval.js --sessions samples/sessions.json --labels samples/labels.json --dry-run
```

Expected: 4 rows, 0 excluded, 0 missing. The sample sessions are synthetic and do **not** count toward the real accuracy gate.

### Run the evaluation harness live

```bash
# macOS / Linux
GEMINI_API_KEY="your-key" node scripts/eval.js --sessions sessions.json --labels labels.json

# Windows PowerShell
$env:GEMINI_API_KEY="your-key"
node scripts/eval.js --sessions sessions.json --labels labels.json
```

See `TESTING.md` (M5) for the full labeling and holdout protocol.

### Reloading during development

After changing extension source files:

1. Open `chrome://extensions` or `brave://extensions`.
2. Click the reload icon on **LeetCode Bisect**.
3. Reload the LeetCode tab.

Your saved Gemini key and stored sessions are preserved.

---

## Limitations and honest status

- **Desktop Chromium only** — built for Chrome/Brave/Edge on `leetcode.com/problems/*`. LeetCode uses SPAs and can change its DOM/API at any time; selectors and endpoints are centralized in `src/selectors.js`.
- **Gemini key required** — the cat cannot analyze without a valid Gemini API key.
- **Free-tier variability** — latency and availability depend on Google's Gemini service. The extension retries and falls back between preset models on temporary capacity errors, but cannot guarantee uptime.
- **Accuracy gate not yet run** — the project includes a full evaluation harness, but the planned ≥10/20 labeled-session accuracy gate has **not been run**. The pipeline is verified live and answers have been spot-checked, but no accuracy percentage is claimed in this README.
- **Chrome Web Store** — not submitted yet. `docs/CHROME_WEB_STORE_LISTING.md` contains listing copy, screenshot requirements, and the submission checklist.
- **Transient edit noise** — snapshots are debounced at 2 seconds, so very brief typos corrected within that window are not recorded. Longer-lived typos can appear in the timeline.
- **Not affiliated with LeetCode or Google.** LeetCode is a trademark of its respective owner; Gemini is a Google service.

---

## License

MIT — see [LICENSE](LICENSE). Contributions and issue reports are welcome.

For manual test plans, see [TESTING.md](TESTING.md). For current project status and history, see [HANDOFF.md](HANDOFF.md).
