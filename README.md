<div align="center">

<img src="docs/banner.svg" alt="LeetCode Bisect — Find the exact edit that broke your solution" width="100%" />

<h1 align="center">LeetCode Bisect</h1>

<p align="center">
  <strong>Find the exact edit that broke your solution.</strong><br />
  A local-first Chromium extension that records your LeetCode edits and uses your own Gemini API key to pinpoint the first bad snapshot — then explains why it broke and how to fix it.
</p>

<p align="center">
  <a href="manifest.json"><img src="https://img.shields.io/badge/Manifest-V3-4285F4?style=for-the-badge&amp;logo=googlechrome&amp;logoColor=white" alt="Manifest V3" /></a>
  <a href="#set-up-your-gemini-api-key-byok"><img src="https://img.shields.io/badge/Gemini-BYOK-8E75B2?style=for-the-badge&amp;logo=google&amp;logoColor=white" alt="Gemini BYOK" /></a>
  <a href="#run-the-automated-tests"><img src="https://img.shields.io/badge/Tests-75%20passing-2ea44f?style=for-the-badge&amp;logo=node.js&amp;logoColor=white" alt="75 passing tests" /></a>
  <a href="#installation"><img src="https://img.shields.io/badge/No%20build%20step-Plain%20JS-f7c948?style=for-the-badge" alt="Plain JS, no build step" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-green?style=for-the-badge" alt="MIT License" /></a>
</p>

<p align="center">
  <a href="#quick-start"><strong>Quick start</strong></a> &nbsp;·&nbsp;
  <a href="#installation"><strong>Installation</strong></a> &nbsp;·&nbsp;
  <a href="#set-up-your-gemini-api-key-byok"><strong>API key setup</strong></a> &nbsp;·&nbsp;
  <a href="#using-leetcode-bisect"><strong>Usage</strong></a> &nbsp;·&nbsp;
  <a href="#options-page"><strong>Options</strong></a> &nbsp;·&nbsp;
  <a href="#troubleshooting"><strong>Troubleshooting</strong></a> &nbsp;·&nbsp;
  <a href="#development"><strong>Development</strong></a>
</p>

</div>

---

## Why LeetCode Bisect?

When a LeetCode submission fails, the error message only tells you **what** is wrong with the final version of your code. It does not tell you **when** the bug entered your solution. After ten edits, three approaches, and a few hasty changes, the broken line is usually somewhere in the middle of your history.

LeetCode Bisect watches your editor locally while you solve, records debounced snapshots of your code after short pauses in typing, and passively captures every Run and Submit verdict. When you click the cat after a failure, it sends the relevant edit timeline to **Google Gemini using your own free API key** and returns:

| Result | What it tells you |
| --- | --- |
| **First bad snapshot** | The earliest edit that introduced the bug |
| **Why it is wrong** | A short explanation tied to the failing test case |
| **What to do instead** | A concrete fix or reasoning change |
| **Optimal approach** | The expected time/space complexity and technique |
| **Next error →** | Walks through additional distinct bugs in the same timeline |

> **About the name and snapshots:** "Bisect" is historical naming — the extension does **not** run an automated binary search. It records snapshots after short typing pauses (not on every Run/Submit click), and Gemini reads the capped edit timeline to identify the first bad snapshot. When a Run/Submit request starts, any pending typing is committed and pinned as the submission boundary, so edits made while the verdict is polling are not blamed.

The cat mascot sits near the **Run** and **Submit** buttons. It sleeps until you have something to analyze, shows a key when setup is needed, and wakes up when a failing attempt is waiting.

---

## Quick start

Everything can be set up in about two minutes. No `npm install`, no build step, and no backend.

| Step | What to do | Where |
| --- | --- | --- |
| **1. Install** | Load the repository folder as an unpacked extension | `chrome://extensions` or `brave://extensions` |
| **2. Connect Gemini** | Create a free API key, then save and test it | [Google AI Studio](https://aistudio.google.com/apikey) → extension **Options** |
| **3. Analyze** | Solve a problem, submit a failing attempt, and click the cat | Any `https://leetcode.com/problems/...` page |

Detailed walkthroughs: [Installation](#installation) · [Gemini API key setup](#set-up-your-gemini-api-key-byok) · [Using the extension](#using-leetcode-bisect).

---

## Contents

| Section | What you will find |
| --- | --- |
| [Demo](#demo) | Animated preview of the cat and analysis flow |
| [Features](#features) | What the extension can do |
| [Before you begin](#before-you-begin) | Browser, account, and permission requirements |
| [Installation](#installation) | Step-by-step setup and updating |
| [Set up your Gemini API key](#set-up-your-gemini-api-key-byok) | Getting a free key, saving it, and keeping it safe |
| [Using LeetCode Bisect](#using-leetcode-bisect) | The full day-to-day workflow |
| [Options page](#options-page) | Models, exports, analytics, and data controls |
| [Privacy and data handling](#privacy-and-data-handling) | What stays local and what is sent to Gemini |
| [Troubleshooting](#troubleshooting) | Fixes for common problems and debugging helpers |
| [How it works](#how-it-works) | Architecture and project layout |
| [Development](#development) | Tests, evaluation harness, and reloading |
| [Limitations and project status](#limitations-and-project-status) | Honest release status and current constraints |

---

## Demo

![Animated demo: the cat watches code, the submission fails, and clicking the cat shows the first bad edit and fix](docs/demo.gif)

> The demo is an illustrated animation, not a screen recording of the extension.

---

## Features

- **Passive session recording** — records debounced code snapshots and compact line diffs while you solve. Nothing to save manually.
- **Automatic verdict capture** — observes Run and Submit responses, including failing input, expected output, actual output, error details, and Accepted runtime/memory percentiles.
- **First-bad-edit analysis** — sends a token-trimmed timeline to Gemini with a strict JSON response schema.
- **Sequential bug walkthrough** — click **Next error →** to see distinct bugs in chronological order, ending with a clean "No further distinct error" state.
- **Inline API key setup** — after a failing attempt, click the key icon on the cat, paste your key, and it is tested automatically before being saved.
- **One-time key storage** — your key is saved locally and persists across reloads, tabs, browser restarts, and extension updates.
- **Accepted but slow?** — shows runtime and memory percentile feedback after an Accepted submission and flags bottom-30% results with a heuristic hint.
- **Complexity analysis** — Time Limit Exceeded verdicts use the complexity prompt automatically; slow Accepted results offer a **Which edit made it slower?** button.
- **Mistake-pattern coaching** — short notes such as "This is your 4th off-by-one this week", plus an analytics dashboard in Options.
- **Resilient Gemini requests** — if a model is temporarily overloaded, the extension retries once and falls back to the other preset model for that request.
- **Local-first privacy** — no backend, no analytics, no tracking. Code is sent to Gemini only when you explicitly request an analysis or test a key.
- **Data controls** — export sessions, export a shareable copy without the problem statement, change or clear your key, or erase all data.
- **Plain JavaScript, zero dependencies** — no frameworks, bundler, backend, or build step.

---

## Before you begin

### Requirements

- A desktop Chromium-based browser: **Chrome**, **Brave**, or **Edge**.
- Access to `https://leetcode.com/problems/*`.
- A free **Gemini API key** from [Google AI Studio](https://aistudio.google.com/apikey).
- Optional, for development: **Node.js 18+** to run the test suite and evaluation harness.

> [!NOTE]
> LeetCode Bisect is **not yet listed on the Chrome Web Store**. Install it as an unpacked extension in developer mode using the steps below.

### Permissions

| Permission | Why it is needed |
| --- | --- |
| `storage` | Saves sessions, settings, saved analyses, and your API key locally in the browser |
| `scripting` | Injects the extension scripts when LeetCode navigates between problems without a full reload |
| `https://leetcode.com/*` | Reads the problem page and captures Run/Submit results on problem pages |
| `https://generativelanguage.googleapis.com/*` | Sends analysis requests directly to Gemini using your API key |

---

## Installation

There is **no build step** and no dependency installation. The browser loads the files directly from the repository folder.

### Step 1 — Get the extension files

Clone the repository:

```bash
git clone https://github.com/atharvrana77811/leetcode-bisect.git
cd leetcode-bisect
```

Or download the ZIP from GitHub and extract it.

> [!IMPORTANT]
> Keep the folder in a permanent location. The browser loads the extension directly from this folder, so moving or deleting it later will break the installation.

### Step 2 — Open the extensions page

Open the extensions page for your browser:

- **Chrome / Edge:** `chrome://extensions`
- **Brave:** `brave://extensions`

Turn on **Developer mode** using the toggle in the top-right corner.

### Step 3 — Load the extension

1. Click **Load unpacked**.
2. Select the `leetcode-bisect` folder — the folder that directly contains `manifest.json`.
3. Confirm that **LeetCode Bisect** appears in your extensions list with no errors.

The extension has no toolbar popup. Its controls live on LeetCode problem pages (the cat) and on the extension's Options page.

### Step 4 — Open a LeetCode problem

Visit any LeetCode problem page, for example:

```text
https://leetcode.com/problems/two-sum/
```

The cat mascot should appear near the **Run** / **Submit** buttons. Its position varies by problem but stays consistent when you revisit that problem.

> [!TIP]
> If the cat is missing, reload **LeetCode Bisect** on the extensions page and then refresh the LeetCode tab.

### Updating and uninstalling

- **Update after pulling new code:** open the extensions page, click the reload icon on **LeetCode Bisect**, then refresh the LeetCode tab. Your saved key and sessions are preserved.
- **Uninstall:** click **Remove** on the extensions page. This deletes the extension's local data, including your saved key and recorded sessions.

---

## Set up your Gemini API key (BYOK)

LeetCode Bisect uses **Bring Your Own Key (BYOK)**. There is no server and no shared key. You create a free Gemini API key, and it is stored only in your own browser profile.

### Step 1 — Create a free API key

1. Open [Google AI Studio → API keys](https://aistudio.google.com/apikey).
2. Sign in with your Google account.
3. Click **Create API key** and choose or create a project.
4. Copy the key. Keys usually start with `AIza...` or `AQ...`.
5. Keep the key private. The free tier is sufficient for normal use.

### Step 2 — Add the key to the extension

Choose one of the two methods below.

#### Option A — Options page (recommended for first-time setup)

This method works immediately, before you have attempted any problem.

1. Open the extensions page (`chrome://extensions` or `brave://extensions`).
2. Find **LeetCode Bisect**, click **Details**, then click **Extension options**.
3. Paste your key into **Gemini API Key**.
4. Leave the model as `gemini-3.5-flash-lite` unless you want a different one.
5. Click **Save**.
6. Click **Test Key** and wait for a success message.

> [!NOTE]
> **Save** stores the key and model. **Test Key** checks the key (or the key currently typed in the field) against Gemini. If the selected model is busy, the test retries and falls back to the other preset model automatically.

#### Option B — Inline setup from the cat panel

Use this after you have at least one failing Run/Submit verdict.

1. Run or submit a failing attempt on a LeetCode problem.
2. With no saved key, the cat shows a **key icon**. Click it.
3. The panel walks you through three steps:
   - Open Google AI Studio and create a key.
   - Copy the key.
   - Paste it into the panel.
4. Pasting the key **automatically tests it with Gemini**.
5. A confirmation appears when the key works and has been saved.

The key is **not saved if the test fails**. Close the panel and click the cat again to run the analysis.

> [!TIP]
> You do not need to re-enter the key after this. It stays saved until you click **Clear Key**, use **Erase all my data**, uninstall the extension, or switch to a different browser profile.

### Step 3 — Confirm everything is ready

- In **Options**, **Test Key** reports that the key works.
- On a LeetCode problem page after a failing submission, the cat appears in its **idle** state (not sleeping or showing a key icon) and is clickable.

### Key storage and safety

- The key is stored in this browser's extension storage (`chrome.storage.local`) and sent only to Google's Gemini API over HTTPS.
- LeetCode page scripts run in a separate JavaScript world and cannot read the key.
- The key is never included in session exports.
- For extra safety, create a dedicated key restricted to the **Generative Language API** and set a usage cap in Google AI Studio.
- If a screenshot or screen share ever exposes your key, revoke it in Google AI Studio and create a new one.
- On a shared computer, use **Erase all my data** in Options when you finish.

---

## Using LeetCode Bisect

### 1. Solve a problem normally

Open a LeetCode problem and write code as usual. The extension records debounced snapshots in the background. You do not need to press any buttons while coding.

Snapshots are committed after a short pause in typing (about 2 seconds), so very brief typos that are fixed immediately may not appear in the timeline.

### 2. Run or Submit

Use LeetCode's **Run** and **Submit** buttons normally. The extension passively captures the result: Wrong Answer, Runtime Error, Compile Error, Time Limit Exceeded, or Accepted.

### 3. Understand the cat states

| Cat state | Meaning |
| --- | --- |
| **Sleeping / greyed out** | No failing Run/Submit verdict is available yet. The cat is intentionally disabled. |
| **Key icon** | A failing attempt is waiting, but no Gemini API key is saved. Click the cat to add one. |
| **Idle** | Ready to analyze a failing attempt. Hover shows "Where did I go wrong?". |
| **Thinking** | A Gemini request is in progress. |
| **Slow** | The request is taking longer than expected. The panel offers a one-click switch to the lite model and a retry. |
| **Happy** | Analysis finished. Click the cat to view the answer. |
| **Sad** | Something went wrong. Click the cat to try again. |

### 4. Click the cat after a failure

The result panel shows:

- **First bad snapshot** — the snapshot index that introduced the bug.
- **Confidence** — the model's confidence, from 0 to 1.
- **Why it is wrong** — an explanation tied to the actual edit and failing case.
- **What to do instead** — the fix to apply.
- **Optimal approach** — expected time/space complexity and technique.
- **Coaching line** — repeated mistake patterns, when detected.
- **Next error →** — find another distinct bug in the same timeline.

The panel is rendered with plain DOM nodes and text content; model output is validated before display, so malformed JSON becomes a visible error instead of broken UI.

### 5. Walk through additional bugs

Click **Next error →** to ask Gemini for the next distinct bug in the same timeline. The extension tracks which bugs have already been shown and will not repeat them in a loop. When no further distinct error remains, it displays:

> No further distinct error found in this timeline.

Clicking the cat again starts a fresh pass from the first error.

### 6. Accepted but slow

After an **Accepted** submission, the extension shows runtime and memory percentiles when LeetCode provides them.

- If runtime or memory is in the bottom 30%, a heuristic hint appears.
- A **Which edit made it slower?** button runs the complexity analyzer on the same snapshot history.
- No extra Gemini request is made until you click that button.

### 7. Time Limit Exceeded

TLE verdicts automatically use the complexity analyzer prompt, which identifies the edit that made the algorithm too slow and explains the optimal complexity.

### 8. When Gemini is busy

If Gemini returns a temporary capacity error (for example, "This model is currently experiencing high demand"):

1. The extension retries the selected model once.
2. If it is still busy, it automatically falls back to the other preset model for that request only.
3. The result panel notes which fallback model answered.
4. Your saved model preference is not changed silently.
5. If both models are busy, the panel shows a **Try again** button.

---

## Options page

Open the Options page from `chrome://extensions` or `brave://extensions`:

**LeetCode Bisect → Details → Extension options**

### Gemini settings

| Control | What it does |
| --- | --- |
| **Gemini API Key** | Paste a key to save or replace the saved key. After saving, the key is not shown in the page again. |
| **Gemini Model** | Choose `gemini-3.5-flash-lite` (default, fastest), `gemini-3.8-flash` (slower alternative), or a custom model ID. |
| **Save** | Saves the model and, if you typed one, the key. Leaving the key field empty keeps an already-saved key. |
| **Test Key** | Tests the typed key or the stored key against Gemini. Retries and falls back across preset models if a model is busy. |
| **Clear Key** | Removes the saved key only. Sessions and analytics stay intact. |

### Session data

| Control | What it does |
| --- | --- |
| **Export all sessions (JSON)** | Downloads all stored problem sessions for backup or the evaluation harness. API keys are never included. |
| **Export shareable session** | Downloads your latest session with the problem statement removed. Review it before sharing — it can still contain your code and problem metadata. |
| **Erase all my data** | Deletes recorded sessions, saved cat analyses, the active-session cache, and your saved API key. This cannot be undone. |

### My Analytics

The dashboard summarizes your local history in plain language:

- Questions practiced, correct answers, and failed attempts.
- Most common verdicts (Wrong Answer, Runtime Error, Compile Error, TLE, Accepted).
- Verdict breakdown and where in an edit timeline your code usually first breaks.
- Questions with the most failed sessions.
- Most frequent mistake steps inferred from saved cat answers.

Mistake-step categories are a transparent keyword-based estimate from the model's explanations, not ground truth. Click **Refresh analytics** to re-read stored data.

---

## Privacy and data handling

- **No backend, no accounts, no analytics, no tracking.** The extension never contacts the developer or any third-party analytics service.
- **Sessions are stored locally** in `chrome.storage.local`, capped per problem at 200 KB / 25 sessions with the oldest entries evicted first.
- **Problem statements** are stored up to 1,500 characters. Analyzer prompts use the same limit, compress diffs to changed lines only, and cap initial code at 4,000 characters.
- **Active-session cache** uses `chrome.storage.session`, which is memory-backed and cleared when the browser session ends. Local writes are batched to reduce overhead.
- **Saved cat answers** are kept locally (newest 200) to power mistake-pattern coaching and analytics.
- **Gemini requests happen only on explicit action** — clicking the cat, testing a key, or manually running the evaluation script.
- **What is sent to Gemini:** the problem title and statement (capped), compressed edit diffs, initial code (capped), failing test case details, verdict metadata, and your prior shown answers when walking through additional errors. Your API key is sent to Google only as the authentication header for your own requests.
- **Google's handling of request data** is governed by its API terms.
- **Exports never include your API key.**

---

## Troubleshooting

### Common problems

| Problem | Fix |
| --- | --- |
| **Cat is not visible** | Reload **LeetCode Bisect** on the extensions page, then refresh the LeetCode tab. Confirm the URL starts with `https://leetcode.com/problems/`. |
| **Cat is greyed out / sleeping** | Run or submit a failing attempt first. The cat stays disabled until there is a failing verdict (or a flagged slow Accepted result). |
| **Cat shows a key icon** | No API key is saved. Click the cat and paste a key after a failing attempt, or add it in Options. |
| **"Extension was reloaded or disconnected"** | Refresh the LeetCode tab after reloading or updating the extension. Your saved key is still there. |
| **Key test says the model is busy** | Temporary Gemini capacity spike. The extension retries and falls back automatically. If both models are busy, wait a moment and click **Try again**. |
| **Answers are slow** | Switch to `gemini-3.5-flash-lite` in Options, or click the one-click switch button shown after 8 seconds. |
| **"No further distinct error found"** | The analyzer believes no additional distinct bug remains in the timeline up to the failing submission. |
| **Wrong snapshot reported repeatedly** | Click **Next error →** to walk to another bug, or inspect the captured timeline with the console helpers below. |
| **Analytics is empty** | Solve and fail a problem first, then click the cat at least once so mistake-step statistics exist. Click **Refresh analytics**. |
| **Key works in a browser but not in another** | Extension storage is per browser profile. Add the key in each profile where you install the extension. |
| **LeetCode changed its page** | Selectors are centralized in `src/selectors.js`. Report or patch that file when LeetCode's UI changes. |

### Debugging with the console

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

> [!WARNING]
> Never paste your API key into a GitHub issue, screenshot, or console snippet. Remove session exports or redact code before sharing them publicly.

---

## How it works

LeetCode Bisect uses two isolated JavaScript worlds plus a Manifest V3 service worker:

1. **MAIN-world page bridge** (`src/page-bridge.js`) reads the Monaco editor model, hooks SPA history changes, and passively wraps `fetch` and `XMLHttpRequest` to observe verdict responses.
2. **ISOLATED-world content scripts** record debounced snapshots, normalize verdicts, render the cat and result panel, and store sessions locally.
3. **MV3 background service worker** (`src/background.js`) handles Gemini requests, key testing and saving, model selection, and SPA fallback injection. API keys stay out of page contexts.

The analyzer builds a strict JSON-schema prompt with static instructions first and dynamic problem content last. Responses are validated before display so malformed output becomes a visible error rather than broken UI. Gemini reads the timeline directly; there is no automated binary-search loop despite the project name. Verdicts are routed by submission trigger and origin problem even after SPA navigation, and "Erase all my data" coordinates with open tabs plus a storage erase-marker guard so stale tabs cannot write sessions back.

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
│   ├── trigger-router.js      # Submission-start trigger contexts and origin verdict routing
│   ├── content.js             # Cat UI, inline BYOK, result panel, console helpers
│   ├── background.js          # Service worker: Gemini, key test/save, injection
│   ├── options.html / .js     # Settings, exports, erase-all, analytics dashboard
│   └── eval.js                # Accuracy-gate scoring helpers
├── scripts/eval.js            # Node evaluation CLI
├── samples/                   # Synthetic sessions + labels for harness smoke tests
├── tests/                     # node:test unit tests (75 tests)
├── docs/                      # Banner, demo GIF, Chrome Web Store listing copy
├── TESTING.md                 # Manual test checklists per milestone
├── HANDOFF.md                 # Current status and project history
├── LICENSE                    # MIT
└── README.md
```

---

## Development

No dependencies and no build step are required. Node.js 18+ is needed only for the automated checks.

### Run the automated tests

```bash
node --test tests/*.test.js
```

Current automated coverage: **75 passing tests** across diffing, session recording and snapshot boundaries, verdict normalization, storage caps/write queues and erase-marker guards, trigger origin routing, analyzer prompts and validation, stats, evaluation scoring, and model-fallback helpers. There is no in-repository browser E2E harness; browser flows are checked manually with [TESTING.md](TESTING.md).

### Smoke-test the evaluation harness

No API key is needed for a dry run:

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

See [TESTING.md](TESTING.md) (M5) for the full labeling and holdout protocol.

### Reload after code changes

1. Open `chrome://extensions` or `brave://extensions`.
2. Click the reload icon on **LeetCode Bisect**.
3. Refresh the LeetCode tab.

Your saved Gemini key and stored sessions are preserved.

---

## Limitations and project status

- **Desktop Chromium only** — built for Chrome, Brave, and Edge on `leetcode.com/problems/*`. LeetCode uses an SPA and can change its DOM or API at any time; selectors and endpoints are centralized in `src/selectors.js`.
- **Gemini key required** — the cat cannot analyze without a valid Gemini API key.
- **Free-tier variability** — latency and availability depend on Google's Gemini service. The extension retries and falls back between preset models on temporary capacity errors, but cannot guarantee uptime.
- **Accuracy gate not yet run** — the project includes a full evaluation harness, but the planned ≥10/20 labeled-session accuracy gate has **not** been run. The pipeline is verified live and answers have been spot-checked, but no accuracy percentage is claimed in this README.
- **Chrome Web Store** — not submitted yet. See [docs/CHROME_WEB_STORE_LISTING.md](docs/CHROME_WEB_STORE_LISTING.md) for listing copy, screenshot requirements, and the submission checklist.
- **Transient edit noise** — snapshots are debounced at about 2 seconds, so very brief typos corrected within that window are not recorded. Longer-lived typos can appear in the timeline and may be pointed out by the analyzer.
- **Not affiliated with LeetCode or Google.** LeetCode is a trademark of its respective owner; Gemini is a Google service.

---

## License

MIT — see [LICENSE](LICENSE). Contributions and issue reports are welcome.

For manual test plans, see [TESTING.md](TESTING.md). For current project status and history, see [HANDOFF.md](HANDOFF.md).
