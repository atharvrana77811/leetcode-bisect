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
const eraseBtn = document.getElementById("eraseBtn");
const refreshStatsBtn = document.getElementById("refreshStatsBtn");
const analyticsEl = document.getElementById("analytics");
const statusEl = document.getElementById("status");

let hasSavedKey = false;

function syncKeyPlaceholder() {
  apiKeyInput.placeholder = hasSavedKey ? "Saved key (type to replace it)" : "AIza...";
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

function addAnalyticsBar(label, count, maxCount) {
  const row = document.createElement("div");
  row.className = "bar-row";
  const labelEl = document.createElement("span");
  labelEl.className = "bar-label";
  labelEl.textContent = `${label}: ${count}`;
  const track = document.createElement("div");
  track.className = "bar-track";
  const fill = document.createElement("div");
  fill.className = "bar-fill";
  fill.style.width = maxCount > 0 ? `${Math.max(4, Math.round((count / maxCount) * 100))}%` : "0%";
  track.appendChild(fill);
  row.append(labelEl, track);
  analyticsEl.appendChild(row);
}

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
    addAnalyticsLine("No sessions recorded yet. Solve a problem on LeetCode first; your analytics appear here.");
    return;
  }

  addAnalyticsLine(`Sessions recorded: ${stats.totalSessions} across ${stats.problemsAttempted} problem(s)`);
  addAnalyticsLine(
    `Solved: ${stats.solvedSessions} (${stats.successRate}%) · Sessions with a failure: ${stats.failingSessions}`
  );
  addAnalyticsLine(`Average edits in failing sessions: ${stats.avgSnapshotsPerFailingSession}`);

  const verdictEntries = Object.entries(stats.verdictCounts).sort((a, b) => b[1] - a[1]);
  if (verdictEntries.length > 0) {
    addAnalyticsLine("Verdicts received:");
    const maxVerdicts = verdictEntries[0][1];
    for (const [label, count] of verdictEntries) addAnalyticsBar(label, count, maxVerdicts);
  }

  addAnalyticsLine("Your code first fails at snapshot:");
  const histogramEntries = Object.entries(stats.firstFailureHistogram);
  const maxHistogram = Math.max(1, ...histogramEntries.map(([, count]) => count));
  for (const [bucket, count] of histogramEntries) {
    addAnalyticsBar(bucket === "unknown" ? "unknown (no snapshot index)" : bucket, count, maxHistogram);
  }

  if (stats.mostFailedProblems.length > 0) {
    addAnalyticsLine("Most-failed problems:");
    for (const entry of stats.mostFailedProblems) {
      addAnalyticsLine(`- ${entry.problemSlug}: ${entry.failingSessions} failing session(s)`);
    }
  }

  if (stats.analyses.total > 0) {
    addAnalyticsLine(
      `Saved cat analyses: ${stats.analyses.total}` +
        (stats.analyses.avgConfidence === null
          ? ""
          : ` (average confidence ${stats.analyses.avgConfidence})`)
    );
    addAnalyticsLine("Mistake steps the cat found most often:");
    const maxMistakes = stats.analyses.topMistakes[0]?.count || 1;
    for (const entry of stats.analyses.topMistakes) {
      addAnalyticsBar(entry.category, entry.count, maxMistakes);
    }
    addAnalyticsLine("Mistake-step categories are a simple keyword estimate from the cat's explanations.");
  } else {
    addAnalyticsLine("Mistake steps: after a failed submission, click the cat a few times — saved answers are tallied here.");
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
    // Same verified generateContent endpoint as background.js, with a tiny prompt.
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({ contents: [{ parts: [{ text: "Reply with OK" }] }] }),
      }
    );
    if (response.ok) {
      showStatus(`Key works. Model ${model} responded.`);
      return;
    }
    let detail = `HTTP ${response.status}`;
    try {
      const data = await response.json();
      if (data?.error?.message) detail += `: ${data.error.message}`;
    } catch {
      // Keep the HTTP status detail.
    }
    showStatus(`Key test failed (${detail}). Check the key and model, then try again.`);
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

clearBtn.addEventListener("click", async () => {
  apiKeyInput.value = "";
  await chrome.storage.local.remove(KEY_STORAGE);
  hasSavedKey = false;
  syncKeyPlaceholder();
  showStatus("API key cleared.");
});

eraseBtn.addEventListener("click", async () => {
  try {
    const confirmed = window.confirm(
      "Erase all recorded sessions and your saved API key from this browser? This cannot be undone."
    );
    if (!confirmed) return;

    const prefix =
      typeof LC_BISECT_STORAGE !== "undefined" ? LC_BISECT_STORAGE.KEY_PREFIX : "lc_bisect_problem:";
    const all = await chrome.storage.local.get(null);
    const problemKeys = Object.keys(all || {}).filter((k) => k.startsWith(prefix));
    const sessionCount = problemKeys.reduce(
      (n, k) => n + (Array.isArray(all[k]) ? all[k].length : 0),
      0
    );
    const analysisCount = Array.isArray(all[ANALYSES_KEY]) ? all[ANALYSES_KEY].length : 0;

    await chrome.storage.local.remove([...problemKeys, KEY_STORAGE, ANALYSES_KEY]);
    apiKeyInput.value = "";
    hasSavedKey = false;
    syncKeyPlaceholder();
    showStatus(
      `Erased ${sessionCount} session(s), ${analysisCount} saved analysis(es), and your saved API key.`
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
