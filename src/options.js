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
const refreshDashboardBtn = document.getElementById("refreshDashboardBtn");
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

// ====================================================================
// TABS
// ====================================================================

const tabButtons = Array.from(document.querySelectorAll(".tab"));
const panels = {
  settings: document.getElementById("panel-settings"),
  analytics: document.getElementById("panel-analytics"),
  dashboard: document.getElementById("panel-dashboard"),
};

function activateTab(name, moveFocus = false) {
  tabButtons.forEach((tab) => {
    const active = tab.dataset.tab === name;
    tab.setAttribute("aria-selected", active ? "true" : "false");
    tab.tabIndex = active ? 0 : -1;
    if (active && moveFocus) tab.focus();
  });
  for (const [key, panel] of Object.entries(panels)) {
    if (panel) panel.hidden = key !== name;
  }
}

tabButtons.forEach((tab, index) => {
  tab.addEventListener("click", () => activateTab(tab.dataset.tab));
  tab.addEventListener("keydown", (event) => {
    let nextIndex = null;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % tabButtons.length;
    else if (event.key === "ArrowLeft") nextIndex = (index - 1 + tabButtons.length) % tabButtons.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = tabButtons.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    activateTab(tabButtons[nextIndex].dataset.tab, true);
  });
});

// ====================================================================
// ANALYTICS
// ====================================================================

function addAnalyticsLine(text) {
  const p = document.createElement("p");
  p.style.margin = "6px 0";
  p.textContent = text;
  analyticsEl.appendChild(p);
}

function addAnalyticsHeading(text) {
  const heading = document.createElement("h3");
  heading.style.margin = "20px 0 8px";
  heading.textContent = text;
  analyticsEl.appendChild(heading);
}

function addAnalyticsBar(label, count, maxCount, tone = "") {
  const row = document.createElement("div");
  row.className = "bar-row";
  const head = document.createElement("div");
  head.className = "bar-head";
  const labelEl = document.createElement("span");
  labelEl.textContent = label;
  const valueEl = document.createElement("strong");
  valueEl.textContent = `${count} time${count === 1 ? "" : "s"}`;
  head.append(labelEl, valueEl);
  const track = document.createElement("div");
  track.className = "bar-track";
  const fill = document.createElement("div");
  fill.className = `bar-fill${tone ? ` ${tone}` : ""}`;
  fill.style.width = maxCount > 0 ? `${Math.max(4, Math.round((count / maxCount) * 100))}%` : "0%";
  track.appendChild(fill);
  row.append(head, track);
  analyticsEl.appendChild(row);
}

const PLAIN_VERDICT_LABELS = {
  "Wrong Answer": "Wrong answer",
  "Runtime Error": "Code crashes while running",
  "Compile Error": "Code does not compile (spelling/syntax mistake)",
  "Time Limit Exceeded": "Too slow — ran out of time",
  "Memory Limit Exceeded": "Used too much memory",
  "Output Limit Exceeded": "Printed too much output",
  "Presentation Error": "Output formatting is wrong",
  "Internal Error": "LeetCode internal error",
  "Exec Format Error": "Code failed to launch",
  "Unknown Error": "Unknown run error",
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
  renderDashboard(sessions, analyses, stats);

  if (stats.totalSessions === 0 && stats.analyses.total === 0) {
    addAnalyticsLine(
      "Nothing here yet. Solve a problem on LeetCode first — your practice summary will appear here."
    );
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
    "background:rgba(0,212,170,0.08);border:1px solid rgba(0,212,170,0.35);border-radius:8px;padding:10px 12px;margin:8px 0 14px";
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
    `On average, code failed after about ${stats.avgSnapshotsPerFailingSession} snapshots.`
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
    const list = document.createElement("ul");
    list.className = "analytics-list";
    for (const entry of stats.mostFailedProblems) {
      const item = document.createElement("li");
      item.textContent = `${displayName(entry.problemSlug)} — failed ${entry.failingSessions} time${entry.failingSessions === 1 ? "" : "s"}`;
      list.appendChild(item);
    }
    analyticsEl.appendChild(list);
  }

  addAnalyticsHeading("Help from the cat");
  if (stats.analyses.total > 0) {
    addAnalyticsLine(`You asked the cat for help ${stats.analyses.total} time(s).`);
    addAnalyticsLine("Mistake steps the cat found most often:");
    const maxMistakes = stats.analyses.topMistakes[0]?.count || 1;
    for (const entry of stats.analyses.topMistakes) {
      addAnalyticsBar(
        PLAIN_MISTAKE_LABELS[entry.category] || entry.category,
        entry.count,
        maxMistakes
      );
    }
    addAnalyticsLine("Mistake steps are a simple estimate from the cat's words.");
  } else {
    addAnalyticsLine(
      "Tip: after a failed submission, click the cat a few times — its answers will be counted here."
    );
  }
}

// ====================================================================
// DASHBOARD
// ====================================================================

function isSolvedSession(session) {
  if (session?.endReason === "accepted") return true;
  const verdicts = Array.isArray(session?.verdicts) ? session.verdicts : [];
  return verdicts.some((v) => v && v.verdict === "Accepted" && v.source === "submit");
}

function countFailingVerdicts(session) {
  const verdicts = Array.isArray(session?.verdicts) ? session.verdicts : [];
  return verdicts.filter(
    (v) => v && typeof v.verdict === "string" && v.verdict !== "Accepted"
  ).length;
}

function renderBarList(container, rows, emptyMessage, denominator = null) {
  if (!container) return;
  container.innerHTML = "";
  if (!rows.some((row) => row.count > 0)) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = emptyMessage;
    container.appendChild(empty);
    return;
  }
  const maxCount = Math.max(1, ...rows.map((row) => row.count));
  for (const row of rows) {
    const wrap = document.createElement("div");
    wrap.className = "bar-row";

    const head = document.createElement("div");
    head.className = "bar-head";
    const label = document.createElement("span");
    label.textContent = row.label;
    const value = document.createElement("strong");
    if (denominator && denominator > 0) {
      const pct = Math.round((row.count / denominator) * 100);
      value.textContent = `${row.count} (${pct}%)`;
    } else {
      value.textContent = String(row.count);
    }
    head.append(label, value);

    const track = document.createElement("div");
    track.className = "bar-track";
    const fill = document.createElement("div");
    fill.className = `bar-fill${row.tone ? ` ${row.tone}` : ""}`;
    fill.style.width =
      row.count > 0 ? `${Math.max(4, Math.round((row.count / maxCount) * 100))}%` : "0%";
    track.appendChild(fill);

    wrap.append(head, track);
    container.appendChild(wrap);
  }
}

const MISTAKE_TIPS = {
  "off-by-one / bounds":
    "Check loop bounds and array indexes against the smallest inputs (n = 0, 1, 2).",
  "wrong condition":
    "State the loop invariant, then test both sides of every <, <=, >, >= condition.",
  "wrong variable / name":
    "Rename variables by meaning and re-read the changed lines for a swapped index or name.",
  "edge case / null":
    "Run empty, single-element, and maximum-size inputs before submitting.",
  "syntax / compile error":
    "Run once after each edit so a spelling or syntax slip never reaches Submit.",
  "other logic":
    "After each failed run, re-read only the last edit and write one input that exposes it.",
};

function hashString(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function drawGlobe(canvas, sessions) {
  if (!canvas || !canvas.getContext) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const size = 220;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(size * dpr);
  canvas.height = Math.round(size * dpr);
  canvas.style.width = `${size}px`;
  canvas.style.height = `${size}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const cx = size / 2;
  const cy = size / 2;
  const r = 88;

  ctx.clearRect(0, 0, size, size);

  // Soft halo around the sphere.
  const halo = ctx.createRadialGradient(cx, cy, r * 0.55, cx, cy, r * 1.24);
  halo.addColorStop(0, "rgba(0, 212, 170, 0.16)");
  halo.addColorStop(0.55, "rgba(0, 212, 170, 0.05)");
  halo.addColorStop(1, "rgba(0, 212, 170, 0)");
  ctx.beginPath();
  ctx.arc(cx, cy, r * 1.24, 0, Math.PI * 2);
  ctx.fillStyle = halo;
  ctx.fill();

  // Sphere body.
  const sphere = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.4, r * 0.1, cx, cy, r);
  sphere.addColorStop(0, "#17252f");
  sphere.addColorStop(0.65, "#0c161e");
  sphere.addColorStop(1, "#080d12");
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = sphere;
  ctx.fill();

  // Grid inside the sphere.
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();
  ctx.strokeStyle = "rgba(0, 212, 170, 0.15)";
  ctx.lineWidth = 1;

  // Meridians.
  for (let i = 1; i < 6; i += 1) {
    const rx = r * Math.sin((i * Math.PI) / 6);
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, r, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Parallels.
  for (const latDeg of [-60, -30, 0, 30, 60]) {
    const lat = (latDeg * Math.PI) / 180;
    const y = cy - Math.sin(lat) * r;
    const rx = Math.cos(lat) * r;
    const ry = Math.max(2, rx * 0.16);
    ctx.beginPath();
    ctx.ellipse(cx, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  // One marker per session, placed deterministically so the globe is stable.
  const maxDots = 80;
  const step = Math.max(1, Math.ceil(sessions.length / maxDots));
  const drawn = sessions.filter((_, index) => index % step === 0).slice(0, maxDots);
  for (let i = 0; i < drawn.length; i += 1) {
    const session = drawn[i];
    const key = `${session?.id || ""}:${session?.problemSlug || ""}:${session?.startedAt || i}`;
    const seed = hashString(key);
    const u = (seed & 0xffff) / 0xffff;
    const v = (seed >>> 16) / 0xffff;
    const lon = (u - 0.5) * Math.PI * 1.5;
    const lat = (v - 0.5) * Math.PI * 0.95;
    const x = cx + r * 0.84 * Math.cos(lat) * Math.sin(lon);
    const y = cy - r * 0.84 * Math.sin(lat);

    let color = "0, 212, 170";
    if (countFailingVerdicts(session) > 0 && !isSolvedSession(session)) {
      color = "255, 165, 2";
    }

    ctx.beginPath();
    ctx.arc(x, y, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(${color}, 0.16)`;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(x, y, 2.4, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(${color}, 0.95)`;
    ctx.fill();
  }
  ctx.restore();

  // Rim.
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.strokeStyle = "rgba(0, 212, 170, 0.38)";
  ctx.lineWidth = 1.2;
  ctx.stroke();
}

function buildDashboardTips(stats, buckets, failingTotal) {
  const tips = [];

  if (stats.totalSessions === 0) {
    tips.push(
      "Solve a problem on LeetCode first. Every Run or Submit creates a snapshot you can review here."
    );
    return tips;
  }

  if (failingTotal === 0) {
    tips.push(
      "No failed runs recorded yet. When a run does fail, click the cat near Submit to see which edit introduced the bug."
    );
  }
  if (failingTotal > 0 && stats.analyses.total === 0) {
    tips.push(
      "You have failing sessions but no cat explanations yet. Click the cat after a failed Run or Submit to turn them into mistake patterns."
    );
  }

  const topMistake = stats.analyses.topMistakes[0];
  if (topMistake && MISTAKE_TIPS[topMistake.category]) {
    tips.push(
      `Most common pattern (${topMistake.count}×): ${MISTAKE_TIPS[topMistake.category]}`
    );
  }

  if (failingTotal > 0 && buckets.many >= Math.ceil(failingTotal / 2)) {
    tips.push(
      "Half or more of your failing sessions needed 6+ failed runs. Stop after the second failure and ask the cat before editing again."
    );
  } else if (failingTotal > 0 && buckets.one >= buckets.mid + buckets.many) {
    tips.push(
      "Most failing sessions fail on a single run — your final fix is usually right, so review the last edit before the next submission."
    );
  }

  if (stats.analyses.total > 0) {
    tips.push(
      `You have asked the cat ${stats.analyses.total} time${stats.analyses.total === 1 ? "" : "s"} so far. Its answers are counted in the mistake breakdown above.`
    );
  }

  if (tips.length === 0) {
    tips.push("Keep solving — patterns will show up here after a few sessions.");
  }
  return tips.slice(0, 4);
}

function renderDashboard(sessionsData, analyses, stats) {
  if (typeof LC_BISECT_STATS === "undefined") return;

  const sessions = LC_BISECT_STATS.flattenSessions(sessionsData);
  const titleBySlug = {};
  for (const session of sessions) {
    if (session?.problemSlug && session?.problemTitle && !titleBySlug[session.problemSlug]) {
      titleBySlug[session.problemSlug] = session.problemTitle;
    }
  }
  const displayName = (slug) => titleBySlug[slug] || slug;

  const buckets = { one: 0, mid: 0, many: 0 };
  for (const session of sessions) {
    const failedRuns = countFailingVerdicts(session);
    if (failedRuns === 0) continue;
    if (failedRuns === 1) buckets.one += 1;
    else if (failedRuns <= 5) buckets.mid += 1;
    else buckets.many += 1;
  }
  const failingTotal = buckets.one + buckets.mid + buckets.many;

  const setText = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(value);
  };

  setText("globe-count", stats.totalSessions);
  setText("dash-sessions", stats.totalSessions);
  setText(
    "dash-problems-sub",
    `${stats.problemsAttempted} problem${stats.problemsAttempted === 1 ? "" : "s"} practiced`
  );
  setText("dash-solved", stats.solvedSessions);
  setText("dash-solved-sub", `${stats.successRate}% success rate`);
  setText("dash-failing", stats.failingSessions);
  setText(
    "dash-failing-sub",
    `${stats.avgSnapshotsPerFailingSession} snapshots per failing session`
  );
  setText("dash-cat", stats.analyses.total);

  const globe = document.getElementById("globe-canvas");
  if (globe) {
    globe.setAttribute(
      "aria-label",
      `Globe showing ${stats.totalSessions} session${stats.totalSessions === 1 ? "" : "s"} tracked on this device`
    );
    drawGlobe(globe, sessions);
  }

  renderBarList(
    document.getElementById("error-buckets"),
    [
      { label: "Just 1 error", count: buckets.one, tone: "" },
      { label: "2–5 errors", count: buckets.mid, tone: "warn" },
      { label: "6+ errors", count: buckets.many, tone: "danger" },
    ],
    "No failing sessions yet. After a failed run, the error count will appear here.",
    failingTotal
  );

  const topMistakes = stats.analyses.topMistakes || [];
  renderBarList(
    document.getElementById("dashboard-mistakes"),
    topMistakes.map((entry) => ({
      label: PLAIN_MISTAKE_LABELS[entry.category] || entry.category,
      count: entry.count,
      tone: "warn",
    })),
    "No cat explanations saved yet. Ask the cat after a failed run to see your mistake patterns."
  );

  const verdictRows = Object.entries(stats.verdictCounts || {})
    .sort((a, b) => b[1] - a[1])
    .map(([label, count]) => ({
      label: PLAIN_VERDICT_LABELS[label] || label,
      count,
      tone: label === "Accepted" ? "" : "danger",
    }));
  renderBarList(
    document.getElementById("dashboard-verdicts"),
    verdictRows,
    "No verdicts recorded yet. Run or submit a solution on LeetCode to get started."
  );

  renderBarList(
    document.getElementById("dashboard-problems"),
    (stats.mostFailedProblems || []).map((entry) => ({
      label: displayName(entry.problemSlug),
      count: entry.failingSessions,
      tone: "warn",
    })),
    "No failed problems yet."
  );

  const tipsEl = document.getElementById("dashboard-tips");
  if (tipsEl) {
    tipsEl.innerHTML = "";
    for (const tip of buildDashboardTips(stats, buckets, failingTotal)) {
      const item = document.createElement("li");
      item.textContent = tip;
      tipsEl.appendChild(item);
    }
  }
}

// ====================================================================
// SETTINGS
// ====================================================================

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
  const message = data?.error?.message || response.statusText || `HTTP ${response.status}`;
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
    const stored = typedKey ? null : await chrome.storage.local.get(KEY_STORAGE);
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
    const cacheKeys = Object.keys(sessionAll || {}).filter((k) => k.startsWith(cachePrefix));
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

function refreshAll() {
  renderAnalytics().catch((err) => {
    analyticsEl.textContent = `Analytics failed: ${err.message}`;
  });
}

refreshStatsBtn.addEventListener("click", refreshAll);
if (refreshDashboardBtn) refreshDashboardBtn.addEventListener("click", refreshAll);

loadSettings().catch((err) => showStatus(`Settings failed: ${err.message}`));
refreshAll();
