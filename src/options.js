const KEY_STORAGE = "lc_bisect_gemini_api_key";
const MODEL_STORAGE = "lc_bisect_gemini_model";
const ANALYSES_KEY = "lc_bisect_analyses";
const DEFAULT_MODEL = "gemini-3.5-flash-lite";
const PRESET_MODELS = new Set(["gemini-3.8-flash", "gemini-3.5-flash-lite"]);

const apiKeyInput = document.getElementById("apiKey");
const modelPreset = document.getElementById("modelPreset");
const customModelInput = document.getElementById("customModel");
const saveBtn = document.getElementById("saveBtn");
const testBtn = document.getElementById("testBtn");
const clearBtn = document.getElementById("clearBtn");
const exportBtn = document.getElementById("exportBtn");
const shareExportBtn = document.getElementById("shareExportBtn");
const eraseBtn = document.getElementById("eraseBtn");
const refreshStatsBtn = document.getElementById("refreshStatsBtn");
const analyticsEl = document.getElementById("analytics");
const statusEl = document.getElementById("status");

let hasSavedKey = false;

function syncKeyPlaceholder() {
  apiKeyInput.placeholder = hasSavedKey ? "Saved key (type to replace it)" : "AIza... or AQ...";
}

function selectedModel() {
  return modelPreset.value === "custom"
    ? customModelInput.value.trim() || DEFAULT_MODEL
    : modelPreset.value;
}

function syncCustomVisibility() {
  customModelInput.style.display = modelPreset.value === "custom" ? "block" : "none";
}

function showStatus(msg) {
  statusEl.textContent = msg;
}

function addAnalyticsLine(text) {
  const p = document.createElement("p");
  p.style.margin = "6px 0";
  p.textContent = text;
  analyticsEl.appendChild(p);
}

function addAnalyticsHeading(text) {
  const heading = document.createElement("h3");
  heading.style.margin = "18px 0 6px";
  heading.textContent = text;
  analyticsEl.appendChild(heading);
}

function addAnalyticsBar(label, count, maxCount) {
  const row = document.createElement("div");
  row.className = "bar-row";
  const labelEl = document.createElement("div");
  labelEl.className = "bar-label";
  labelEl.textContent = `${label} — ${count} time${count === 1 ? "" : "s"}`;
  const track = document.createElement("div");
  track.className = "bar-track";
  const fill = document.createElement("div");
  fill.className = "bar-fill";
  fill.style.width = maxCount > 0 ? `${Math.max(4, Math.round((count / maxCount) * 100))}%` : "0%";
  track.appendChild(fill);
  row.append(labelEl, track);
  analyticsEl.appendChild(row);
}

const PLAIN_VERDICT_LABELS = {
  "Wrong Answer": "Wrong answer",
  "Runtime Error": "Code crashes while running",
  "Compile Error": "Code does not compile (spelling/syntax mistake)",
  "Time Limit Exceeded": "Too slow — ran out of time",
  Accepted: "Correct answer",
};

const PLAIN_MISTAKE_LABELS = {
  "off-by-one / bounds": "Off-by-one (loop goes one too far or one too short)",
  "wrong condition": "Wrong condition (<, >, == mixed up)",
  "wrong variable / name": "Used the wrong variable",
  "edge case / null": "Forgot empty or very small inputs",
  "syntax / compile error": "Spelling/syntax mistake in code",
  "other logic": "Other logic mistake",
};

const PLAIN_BUCKET_LABELS = {
  "0": "Right at the first edit",
  "1-2": "After 1–2 edits",
  "3-5": "After 3–5 edits",
  "6+": "After 6 or more edits",
  unknown: "Not sure (older sessions)",
};

async function renderAnalytics() {
  if (typeof LC_BISECT_STORAGE === "undefined" || typeof LC_BISECT_STATS === "undefined") {
    analyticsEl.textContent = "Analytics modules not loaded.";
    return;
  }
  const sessions = await LC_BISECT_STORAGE.getAllProblemSessions();
  const analyses = await LC_BISECT_STORAGE.getAnalyses();
  const stats = LC_BISECT_STATS.computeStats(sessions, analyses);

  analyticsEl.innerHTML = "";
  if (stats.totalSessions === 0 && stats.analyses.total === 0) {
    addAnalyticsLine("Nothing here yet. Solve a problem on LeetCode first — your practice summary will appear here.");
    return;
  }

  const titleBySlug = {};
  for (const slugSessions of Object.values(sessions || {})) {
    if (!Array.isArray(slugSessions)) continue;
    for (const s of slugSessions) {
      if (s?.problemSlug && s?.problemTitle && !titleBySlug[s.problemSlug]) {
        titleBySlug[s.problemSlug] = s.problemTitle;
      }
    }
  }
  const displayName = (slug) => titleBySlug[slug] || slug;

  // One-line plain summary first, details below.
  const summary = document.createElement("p");
  summary.style.cssText =
    "background:#fef9e7;border:1px solid #f0b429;border-radius:8px;padding:10px 12px;margin:8px 0";
  const summaryParts = [];
  const topMistake = stats.analyses.topMistakes[0];
  if (topMistake) {
    summaryParts.push(
      `Your most common mistake step is: ${PLAIN_MISTAKE_LABELS[topMistake.category] || topMistake.category} (${topMistake.count} times).`
    );
  }
  const topBucket = Object.entries(stats.firstFailureHistogram).sort((a, b) => b[1] - a[1])[0];
  if (topBucket && topBucket[1] > 0) {
    summaryParts.push(
      `Your code usually breaks ${PLAIN_BUCKET_LABELS[topBucket[0]].toLowerCase()} (${topBucket[1]} times).`
    );
  }
  if (stats.mostFailedProblems.length > 0) {
    const worst = stats.mostFailedProblems[0];
    summaryParts.push(
      `Question you fail most: ${displayName(worst.problemSlug)} (${worst.failingSessions} times).`
    );
  }
  summary.textContent =
    "In short: " +
    (summaryParts.length > 0
      ? summaryParts.join(" ")
      : "Keep practicing — after a few failures and cat clicks, your pattern will show here.");
  analyticsEl.appendChild(summary);

  addAnalyticsHeading("Your practice so far");
  addAnalyticsLine(`You practiced ${stats.problemsAttempted} question(s).`);
  addAnalyticsLine(`You finished with a correct answer ${stats.solvedSessions} time(s).`);
  addAnalyticsLine(`Your code failed ${stats.failingSessions} time(s).`);
  addAnalyticsLine(
    `On average, code failed after about ${stats.avgSnapshotsPerFailingSession} edits.`
  );

  const verdictEntries = Object.entries(stats.verdictCounts).sort((a, b) => b[1] - a[1]);
  if (verdictEntries.length > 0) {
    addAnalyticsHeading("What usually goes wrong when you run/submit?");
    const maxVerdicts = verdictEntries[0][1];
    for (const [label, count] of verdictEntries) {
      addAnalyticsBar(PLAIN_VERDICT_LABELS[label] || label, count, maxVerdicts);
    }
  }

  const histogramEntries = Object.entries(stats.firstFailureHistogram).filter(
    ([, count]) => count > 0
  );
  if (histogramEntries.length > 0) {
    addAnalyticsHeading("When does your code usually break?");
    const maxHistogram = Math.max(1, ...histogramEntries.map(([, count]) => count));
    for (const [bucket, count] of histogramEntries) {
      addAnalyticsBar(PLAIN_BUCKET_LABELS[bucket] || bucket, count, maxHistogram);
    }
  }

  if (stats.mostFailedProblems.length > 0) {
    addAnalyticsHeading("Questions you fail most");
    for (const entry of stats.mostFailedProblems) {
      addAnalyticsLine(
        `- ${displayName(entry.problemSlug)}: failed ${entry.failingSessions} time${entry.failingSessions === 1 ? "" : "s"}`
      );
    }
  }

  addAnalyticsHeading("Help from the cat");
  if (stats.analyses.total > 0) {
    addAnalyticsLine(`You asked the cat for help ${stats.analyses.total} time(s).`);
    addAnalyticsLine("Mistake steps the cat found most often:");
    const maxMistakes = stats.analyses.topMistakes[0]?.count || 1;
    for (const entry of stats.analyses.topMistakes) {
      addAnalyticsBar(PLAIN_MISTAKE_LABELS[entry.category] || entry.category, entry.count, maxMistakes);
    }
    addAnalyticsLine("Mistake steps are a simple estimate from the cat's words.");
  } else {
    addAnalyticsLine(
      "Tip: after a failed submission, click the cat a few times — its answers will be counted here."
    );
  }
}

async function loadSettings() {
  const data = await chrome.storage.local.get([KEY_STORAGE, MODEL_STORAGE]);
  // Do not fill the saved key back into the page DOM; only track that one exists.
  hasSavedKey = Boolean((data[KEY_STORAGE] || "").trim());
  apiKeyInput.value = "";
  syncKeyPlaceholder();
  const savedModel = data[MODEL_STORAGE] || DEFAULT_MODEL;
  if (PRESET_MODELS.has(savedModel)) {
    modelPreset.value = savedModel;
  } else {
    modelPreset.value = "custom";
    customModelInput.value = savedModel;
  }
  syncCustomVisibility();
}

modelPreset.addEventListener("change", syncCustomVisibility);

saveBtn.addEventListener("click", async () => {
  const typedKey = apiKeyInput.value.trim();
  const model = selectedModel();

  if (!typedKey && hasSavedKey) {
    // Empty input means "keep the saved key"; Clear Key is the explicit removal path.
    await chrome.storage.local.set({ [MODEL_STORAGE]: model });
    showStatus(`Saved model ${model}. Saved API key kept.`);
    return;
  }

  await chrome.storage.local.set({
    [KEY_STORAGE]: typedKey,
    [MODEL_STORAGE]: model,
  });
  hasSavedKey = Boolean(typedKey);
  apiKeyInput.value = "";
  syncKeyPlaceholder();
  showStatus(typedKey ? `Saved (model: ${model}).` : "Saved without API key.");
});

async function requestKeyTest(model, apiKey) {
  let response;
  try {
    response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          contents: [{ parts: [{ text: "Reply with OK" }] }],
          generationConfig: { maxOutputTokens: 8 },
        }),
      }
    );
  } catch (err) {
    return { ok: false, transient: false, error: `Network error: ${err.message}` };
  }
  if (response.ok) return { ok: true, model };
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  const message =
    data?.error?.message || response.statusText || `HTTP ${response.status}`;
  const transient =
    typeof LC_BISECT_ANALYZER !== "undefined"
      ? LC_BISECT_ANALYZER.isTransientGeminiFailure(response.status, data)
      : response.status === 429 || response.status >= 500;
  return {
    ok: false,
    transient,
    error: `${message} (HTTP ${response.status})`,
  };
}

// Mirrors background.js: retry the primary model once on capacity errors, then
// try the other preset model so a busy model doesn't make a valid key look bad.
async function testKeyWithFallback(apiKey, model) {
  const order =
    typeof LC_BISECT_ANALYZER !== "undefined"
      ? LC_BISECT_ANALYZER.getModelAttemptOrder(model)
      : [model];
  let lastError = "Unknown error";
  for (let i = 0; i < order.length; i += 1) {
    const candidate = order[i];
    const attempts = i === 0 ? 2 : 1;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const result = await requestKeyTest(candidate, apiKey);
      if (result.ok) return { ok: true, model: candidate };
      lastError = result.error;
      if (!result.transient) return { ok: false, error: lastError };
      if (attempt < attempts - 1) {
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
  }
  return {
    ok: false,
    error: `${lastError}. Both Gemini models appear busy; try again in a moment`,
  };
}

testBtn.addEventListener("click", async () => {
  try {
    const typedKey = apiKeyInput.value.trim();
    const stored = typedKey
      ? null
      : await chrome.storage.local.get(KEY_STORAGE);
    const apiKey = typedKey || (stored?.[KEY_STORAGE] || "").trim();
    if (!apiKey) {
      showStatus("No API key yet. Paste your key above, then Save and Test.");
      return;
    }
    const model = selectedModel();
    showStatus("Testing key...");
    const result = await testKeyWithFallback(apiKey, model);
    if (result.ok) {
      showStatus(
        result.model === model
          ? `Key works. Model ${result.model} responded.`
          : `Key works. ${model} was busy, so ${result.model} responded.`
      );
      return;
    }
    showStatus(`Key test failed (${result.error}). Check the key and model, then try again.`);
  } catch (err) {
    showStatus(`Key test failed: ${err.message}`);
  }
});

exportBtn.addEventListener("click", async () => {
  try {
    if (typeof LC_BISECT_STORAGE === "undefined") {
      showStatus("Export failed: session storage module not loaded.");
      return;
    }
    // getAllProblemSessions filters to lc_bisect_problem:* keys, so the API key is excluded.
    const all = await LC_BISECT_STORAGE.getAllProblemSessions();
    const count = Object.values(all).reduce(
      (n, sessions) => n + (Array.isArray(sessions) ? sessions.length : 0),
      0
    );
    if (count === 0) {
      showStatus("No sessions to export yet. Solve a problem on LeetCode first.");
      return;
    }
    const blob = new Blob([JSON.stringify(all, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `leetcode-bisect-sessions-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showStatus(`Exported ${count} session(s).`);
  } catch (err) {
    showStatus(`Export failed: ${err.message}`);
  }
});

shareExportBtn.addEventListener("click", async () => {
  try {
    if (typeof LC_BISECT_STORAGE === "undefined" || typeof LC_BISECT_SESSION === "undefined") {
      showStatus("Export failed: storage or session module not loaded.");
      return;
    }
    const all = await LC_BISECT_STORAGE.getAllProblemSessions();
    const sessions = [];
    for (const value of Object.values(all || {})) {
      if (Array.isArray(value)) {
        for (const s of value) if (s && typeof s === "object") sessions.push(s);
      }
    }
    if (sessions.length === 0) {
      showStatus("No sessions to share yet. Solve a problem on LeetCode first.");
      return;
    }
    const latest = sessions.reduce((best, candidate) => {
      const bestTime = best.endedAt ?? best.startedAt ?? 0;
      const candidateTime = candidate.endedAt ?? candidate.startedAt ?? 0;
      return candidateTime >= bestTime ? candidate : best;
    });
    const shareable = {
      ...LC_BISECT_SESSION.anonymizeSession(latest),
      sharedAt: new Date().toISOString(),
    };
    const blob = new Blob([JSON.stringify(shareable, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `leetcode-bisect-shareable-${shareable.problemSlug || "session"}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showStatus(
      `Exported shareable copy of ${shareable.problemSlug || "latest session"} (problem statement removed).`
    );
  } catch (err) {
    showStatus(`Shareable export failed: ${err.message}`);
  }
});

clearBtn.addEventListener("click", async () => {
  apiKeyInput.value = "";
  await chrome.storage.local.remove(KEY_STORAGE);
  hasSavedKey = false;
  syncKeyPlaceholder();
  showStatus("API key cleared.");
});

async function eraseLocallyFallback() {
  const prefix =
    typeof LC_BISECT_STORAGE !== "undefined" ? LC_BISECT_STORAGE.KEY_PREFIX : "lc_bisect_problem:";
  const cachePrefix =
    typeof LC_BISECT_STORAGE !== "undefined"
      ? LC_BISECT_STORAGE.ACTIVE_CACHE_PREFIX
      : "lc_bisect_active:";
  const all = await chrome.storage.local.get(null);
  const problemKeys = Object.keys(all || {}).filter((k) => k.startsWith(prefix));
  const sessionCount = problemKeys.reduce(
    (n, k) => n + (Array.isArray(all[k]) ? all[k].length : 0),
    0
  );
  const analysisCount = Array.isArray(all[ANALYSES_KEY]) ? all[ANALYSES_KEY].length : 0;

  await chrome.storage.local.remove([...problemKeys, KEY_STORAGE, ANALYSES_KEY]);
  if (chrome.storage.session?.get) {
    const sessionAll = await chrome.storage.session.get(null);
    const cacheKeys = Object.keys(sessionAll || {}).filter((k) =>
      k.startsWith(cachePrefix)
    );
    if (cacheKeys.length > 0) await chrome.storage.session.remove(cacheKeys);
  }
  await chrome.storage.local.set({ lc_bisect_erased_at: Date.now() });
  return { ok: true, sessions: sessionCount, analyses: analysisCount, tabsNotified: 0 };
}

eraseBtn.addEventListener("click", async () => {
  try {
    const confirmed = window.confirm(
      "Erase all recorded sessions and your saved API key from this browser? This cannot be undone."
    );
    if (!confirmed) return;

    // The service worker first asks open problem tabs to discard live state and
    // settle in-flight writes, then deletes storage and stamps an erase marker.
    let result = null;
    try {
      result = await chrome.runtime.sendMessage({ type: "ERASE_ALL_DATA" });
    } catch {
      result = null;
    }
    if (!result || !result.ok) {
      result = await eraseLocallyFallback();
    }

    apiKeyInput.value = "";
    hasSavedKey = false;
    syncKeyPlaceholder();
    showStatus(
      `Erased ${result.sessions} session(s), ${result.analyses} saved analysis(es), and your saved API key.`
    );
    renderAnalytics().catch(() => {});
  } catch (err) {
    showStatus(`Erase failed: ${err.message}`);
  }
});

refreshStatsBtn.addEventListener("click", () => {
  renderAnalytics().catch((err) => showStatus(`Analytics failed: ${err.message}`));
});

loadSettings();
renderAnalytics().catch((err) => {
  analyticsEl.textContent = `Analytics failed: ${err.message}`;
});
