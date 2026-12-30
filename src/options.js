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

const SVG_NS = "http://www.w3.org/2000/svg";

const PIE_COLORS = [
  "#00d4aa",
  "#ffa502",
  "#ff5c6c",
  "#4da3ff",
  "#a78bfa",
  "#f472b6",
  "#5eead4",
  "#facc15",
  "#94a3b8",
  "#fb923c",
];

const VERDICT_COLORS = {
  Accepted: "#00d4aa",
  "Wrong Answer": "#ff5c6c",
  "Runtime Error": "#4da3ff",
  "Compile Error": "#a78bfa",
  "Time Limit Exceeded": "#ffa502",
  "Memory Limit Exceeded": "#f472b6",
  "Output Limit Exceeded": "#facc15",
};

const BUCKET_COLORS = {
  "0": "#00d4aa",
  "1-2": "#4da3ff",
  "3-5": "#ffa502",
  "6+": "#ff5c6c",
  unknown: "#94a3b8",
};

function createSvgElement(tag, attributes) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes || {})) {
    el.setAttribute(name, String(value));
  }
  return el;
}

function addAnalyticsPieChart(container, title, rows, centerLabel) {
  const visibleRows = (rows || []).filter((row) => row && row.count > 0);
  if (visibleRows.length === 0) return;

  const total = visibleRows.reduce((sum, row) => sum + row.count, 0);
  const card = document.createElement("section");
  card.className = "pie-card";

  const heading = document.createElement("h3");
  heading.textContent = title;
  card.appendChild(heading);

  const wrap = document.createElement("div");
  wrap.className = "pie-wrap";

  const figure = document.createElement("div");
  figure.className = "pie-figure";

  const summary = visibleRows
    .map((row) => `${row.label}: ${row.count} (${Math.round((row.count / total) * 100)}%)`)
    .join("; ");
  const svg = createSvgElement("svg", {
    viewBox: "0 0 120 120",
    class: "pie-svg",
    role: "img",
    "aria-label": `${title} — ${summary}`,
  });

  // Base track behind the slices.
  svg.appendChild(
    createSvgElement("circle", {
      cx: 60,
      cy: 60,
      r: 42,
      fill: "none",
      stroke: "#1a2631",
      "stroke-width": 18,
    })
  );

  const radius = 42;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;

  visibleRows.forEach((row, index) => {
    const segment = (row.count / total) * circumference;
    const color = row.color || PIE_COLORS[index % PIE_COLORS.length];
    const pct = Math.round((row.count / total) * 100);
    const visible = visibleRows.length > 1 ? Math.max(0.5, segment - 1.5) : circumference;

    const slice = createSvgElement("circle", {
      cx: 60,
      cy: 60,
      r: radius,
      fill: "none",
      stroke: color,
      "stroke-width": 18,
      "stroke-dasharray": `${visible} ${Math.max(0, circumference - visible)}`,
      "stroke-dashoffset": -offset,
      transform: "rotate(-90 60 60)",
      class: "pie-slice",
    });
    const titleEl = createSvgElement("title");
    titleEl.textContent = `${row.label}: ${row.count} (${pct}%)`;
    slice.appendChild(titleEl);
    svg.appendChild(slice);
    offset += segment;
  });

  const center = document.createElement("div");
  center.className = "pie-center";
  center.setAttribute("aria-hidden", "true");
  const totalEl = document.createElement("strong");
  totalEl.textContent = String(total);
  const centerSub = document.createElement("span");
  centerSub.textContent = centerLabel || "total";
  center.append(totalEl, centerSub);

  figure.append(svg, center);

  const legend = document.createElement("ul");
  legend.className = "pie-legend";
  visibleRows.forEach((row, index) => {
    const color = row.color || PIE_COLORS[index % PIE_COLORS.length];
    const pct = Math.round((row.count / total) * 100);
    const item = document.createElement("li");
    item.title = `${row.label}: ${row.count} (${pct}%)`;
    const dot = document.createElement("span");
    dot.className = "pie-dot";
    dot.style.background = color;
    const name = document.createElement("span");
    name.className = "pie-name";
    name.textContent = row.label;
    const value = document.createElement("span");
    value.className = "pie-val";
    value.textContent = `${row.count} · ${pct}%`;
    item.append(dot, name, value);
    legend.appendChild(item);
  });

  wrap.append(figure, legend);
  card.appendChild(wrap);
  container.appendChild(card);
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

  const pieGrid = document.createElement("div");
  pieGrid.className = "pie-grid";

  const verdictEntries = Object.entries(stats.verdictCounts).sort((a, b) => b[1] - a[1]);
  if (verdictEntries.length > 0) {
    addAnalyticsPieChart(
      pieGrid,
      "What usually goes wrong when you run/submit?",
      verdictEntries.map(([label, count], index) => ({
        label: PLAIN_VERDICT_LABELS[label] || label,
        count,
        color: VERDICT_COLORS[label] || PIE_COLORS[index % PIE_COLORS.length],
      })),
      "verdicts"
    );
  }

  const histogramEntries = Object.entries(stats.firstFailureHistogram).filter(
    ([, count]) => count > 0
  );
  if (histogramEntries.length > 0) {
    addAnalyticsPieChart(
      pieGrid,
      "When does your code usually break?",
      histogramEntries.map(([bucket, count], index) => ({
        label: PLAIN_BUCKET_LABELS[bucket] || bucket,
        count,
        color: BUCKET_COLORS[bucket] || PIE_COLORS[index % PIE_COLORS.length],
      })),
      "failures"
    );
  }

  if (stats.analyses.total > 0 && stats.analyses.topMistakes.length > 0) {
    addAnalyticsPieChart(
      pieGrid,
      "Mistake steps the cat found most often",
      stats.analyses.topMistakes.map((entry, index) => ({
        label: PLAIN_MISTAKE_LABELS[entry.category] || entry.category,
        count: entry.count,
        color: PIE_COLORS[index % PIE_COLORS.length],
      })),
      "answers"
    );
  }

  if (pieGrid.childElementCount > 0) analyticsEl.appendChild(pieGrid);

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
    wrap.title = row.title || `${row.label}: ${row.count}`;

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

const DASHBOARD_RANGES = [
  { key: "all", label: "All time", ms: 0 },
  { key: "7d", label: "Last 7 days", ms: 7 * 24 * 60 * 60 * 1000 },
  { key: "30d", label: "Last 30 days", ms: 30 * 24 * 60 * 60 * 1000 },
];

const ERROR_BUCKET_META = [
  { key: "one", label: "Just 1 error", tone: "" },
  { key: "mid", label: "2–5 errors", tone: "warn" },
  { key: "many", label: "6+ errors", tone: "danger" },
];

const dashboardState = {
  range: "all",
  bucket: "all",
  expandedProblem: null,
  showAllProblems: false,
};

let dashboardRaw = { sessionsData: {}, analyses: [] };

function sessionTime(session) {
  const value = session?.endedAt ?? session?.updatedAt ?? session?.startedAt ?? 0;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function failingBucketKey(failedRuns) {
  if (failedRuns === 1) return "one";
  if (failedRuns >= 2 && failedRuns <= 5) return "mid";
  if (failedRuns > 5) return "many";
  return null;
}

function bucketLabel(key) {
  return ERROR_BUCKET_META.find((bucket) => bucket.key === key)?.label || "";
}

function listDashboardSessions(sessionsData) {
  const list = [];
  for (const [keySlug, sessions] of Object.entries(sessionsData || {})) {
    if (!Array.isArray(sessions)) continue;
    for (const session of sessions) {
      if (!session || typeof session !== "object") continue;
      list.push(
        session.problemSlug ? session : { ...session, problemSlug: keySlug }
      );
    }
  }
  return list;
}

function filterDashboardRange(sessionsData, analyses, rangeKey) {
  const range = DASHBOARD_RANGES.find((item) => item.key === rangeKey);
  if (!range || !range.ms) {
    return { sessionsData: sessionsData || {}, analyses: Array.isArray(analyses) ? analyses : [] };
  }
  const cutoff = Date.now() - range.ms;
  const filteredData = {};
  for (const [slug, list] of Object.entries(sessionsData || {})) {
    if (!Array.isArray(list)) continue;
    const kept = list.filter((session) => sessionTime(session) >= cutoff);
    if (kept.length > 0) filteredData[slug] = kept;
  }
  const filteredAnalyses = (Array.isArray(analyses) ? analyses : []).filter(
    (analysis) => Number.isFinite(analysis?.timestamp) && analysis.timestamp >= cutoff
  );
  return { sessionsData: filteredData, analyses: filteredAnalyses };
}

function formatDashboardDate(timestamp) {
  if (!timestamp) return "Unknown";
  try {
    return new Date(timestamp).toLocaleString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return new Date(timestamp).toLocaleString();
  }
}

function renderErrorBuckets(container, buckets, failingTotal, selectedKey) {
  if (!container) return;
  container.innerHTML = "";
  if (failingTotal === 0) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent =
      "No failing sessions yet. After a failed run, the error count will appear here.";
    container.appendChild(empty);
    return;
  }
  const maxCount = Math.max(1, buckets.one, buckets.mid, buckets.many);
  for (const meta of ERROR_BUCKET_META) {
    const count = buckets[meta.key];
    const pct = Math.round((count / failingTotal) * 100);
    const active = selectedKey === meta.key;

    const button = document.createElement("button");
    button.type = "button";
    button.className = "bucket-row";
    button.setAttribute("aria-pressed", active ? "true" : "false");
    button.title = active
      ? `${count} of ${failingTotal} failing sessions — click to clear this filter`
      : `${count} of ${failingTotal} failing sessions — click to filter the problems and verdicts below`;

    const head = document.createElement("div");
    head.className = "bar-head";
    const label = document.createElement("span");
    label.textContent = meta.label;
    const value = document.createElement("strong");
    value.textContent = `${count} (${pct}%)`;
    head.append(label, value);

    const track = document.createElement("div");
    track.className = "bar-track";
    const fill = document.createElement("div");
    fill.className = `bar-fill${meta.tone ? ` ${meta.tone}` : ""}`;
    fill.style.width =
      count > 0 ? `${Math.max(4, Math.round((count / maxCount) * 100))}%` : "0%";
    track.appendChild(fill);

    button.append(head, track);
    button.addEventListener("click", () => {
      dashboardState.bucket = dashboardState.bucket === meta.key ? "all" : meta.key;
      renderDashboardView();
    });
    container.appendChild(button);
  }
}

function collectProblemStats(sessions, analyses) {
  const problems = new Map();
  const sessionSlugById = new Map();

  for (const session of sessions) {
    const slug = session.problemSlug || "unknown";
    if (session.id) sessionSlugById.set(session.id, slug);
    let entry = problems.get(slug);
    if (!entry) {
      entry = {
        slug,
        title: session.problemTitle || "",
        total: 0,
        solved: 0,
        failing: 0,
        failedRuns: 0,
        catAsks: 0,
        verdicts: {},
        lastAt: 0,
      };
      problems.set(slug, entry);
    }
    if (!entry.title && session.problemTitle) entry.title = session.problemTitle;
    entry.total += 1;
    if (isSolvedSession(session)) entry.solved += 1;
    const failedRuns = countFailingVerdicts(session);
    if (failedRuns > 0) {
      entry.failing += 1;
      entry.failedRuns += failedRuns;
    }
    const verdicts = Array.isArray(session.verdicts) ? session.verdicts : [];
    for (const verdict of verdicts) {
      if (verdict && typeof verdict.verdict === "string") {
        entry.verdicts[verdict.verdict] = (entry.verdicts[verdict.verdict] || 0) + 1;
      }
    }
    entry.lastAt = Math.max(entry.lastAt, sessionTime(session));
  }

  for (const analysis of analyses) {
    const slug = analysis?.problemSlug || sessionSlugById.get(analysis?.sessionId);
    const entry = slug ? problems.get(slug) : null;
    if (entry) entry.catAsks += 1;
  }

  return Array.from(problems.values());
}

function renderProblemList(container, problems) {
  if (!container) return;
  container.innerHTML = "";

  const toggle = document.getElementById("dashboard-problems-toggle");
  if (problems.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent =
      dashboardState.bucket === "all"
        ? "No failed problems yet."
        : `No problems with ${bucketLabel(dashboardState.bucket).toLowerCase()} in this range.`;
    container.appendChild(empty);
    if (toggle) toggle.hidden = true;
    return;
  }

  const limit = dashboardState.showAllProblems ? problems.length : 5;
  const shown = problems.slice(0, limit);

  for (const problem of shown) {
    const expanded = dashboardState.expandedProblem === problem.slug;
    const item = document.createElement("div");
    item.className = `problem-item${expanded ? " open" : ""}`;

    const toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.className = "problem-toggle";
    toggleBtn.setAttribute("aria-expanded", expanded ? "true" : "false");
    toggleBtn.title = expanded ? "Hide problem details" : "Show problem details";

    const title = document.createElement("span");
    title.className = "problem-title";
    title.textContent = problem.title || problem.slug;
    const meta = document.createElement("span");
    meta.className = "problem-meta";
    meta.textContent = `${problem.failing} failing`;
    const caret = document.createElement("span");
    caret.className = "problem-caret";
    caret.setAttribute("aria-hidden", "true");
    toggleBtn.append(title, meta, caret);
    toggleBtn.addEventListener("click", () => {
      dashboardState.expandedProblem = expanded ? null : problem.slug;
      renderDashboardView();
    });
    item.appendChild(toggleBtn);

    if (expanded) {
      const detail = document.createElement("div");
      detail.className = "problem-detail";
      const grid = document.createElement("div");
      grid.className = "detail-grid";

      const addDetail = (label, value) => {
        const block = document.createElement("div");
        block.className = "detail-item";
        const labelEl = document.createElement("span");
        labelEl.className = "detail-label";
        labelEl.textContent = label;
        const valueEl = document.createElement("span");
        valueEl.className = "detail-value";
        valueEl.textContent = value;
        block.append(labelEl, valueEl);
        grid.appendChild(block);
      };

      addDetail(
        "Sessions",
        `${problem.total} total · ${problem.solved} solved · ${problem.failing} failing`
      );
      addDetail("Failed runs", String(problem.failedRuns));
      addDetail(
        "Asked the cat",
        `${problem.catAsks} time${problem.catAsks === 1 ? "" : "s"}`
      );
      addDetail("Last activity", formatDashboardDate(problem.lastAt));

      const verdictText = Object.entries(problem.verdicts)
        .sort((a, b) => b[1] - a[1])
        .map(([label, count]) => `${PLAIN_VERDICT_LABELS[label] || label} ×${count}`)
        .join(", ");
      addDetail("Verdicts", verdictText || "None recorded");

      detail.appendChild(grid);
      item.appendChild(detail);
    }
    container.appendChild(item);
  }

  if (toggle) {
    toggle.hidden = problems.length <= 5;
    toggle.textContent = dashboardState.showAllProblems
      ? "Show top 5 problems"
      : `Show all ${problems.length} problems`;
  }
}

function buildDashboardTips(stats, buckets, failingTotal) {
  const tips = [];

  if (stats.totalSessions === 0) {
    tips.push(
      "Solve a problem on LeetCode first. Snapshots are saved after short pauses in typing, and Run/Submit verdicts appear here after a submission."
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

function renderDashboardView() {
  if (typeof LC_BISECT_STATS === "undefined") return;

  const filtered = filterDashboardRange(
    dashboardRaw.sessionsData,
    dashboardRaw.analyses,
    dashboardState.range
  );
  const stats = LC_BISECT_STATS.computeStats(filtered.sessionsData, filtered.analyses);
  const sessions = listDashboardSessions(filtered.sessionsData);

  const titleBySlug = {};
  for (const session of sessions) {
    if (session.problemSlug && session.problemTitle && !titleBySlug[session.problemSlug]) {
      titleBySlug[session.problemSlug] = session.problemTitle;
    }
  }

  const buckets = { one: 0, mid: 0, many: 0 };
  for (const session of sessions) {
    const key = failingBucketKey(countFailingVerdicts(session));
    if (key) buckets[key] += 1;
  }
  const failingTotal = buckets.one + buckets.mid + buckets.many;

  const setText = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(value);
  };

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

  renderErrorBuckets(
    document.getElementById("error-buckets"),
    buckets,
    failingTotal,
    dashboardState.bucket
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

  const bucketedSessions =
    dashboardState.bucket === "all"
      ? sessions
      : sessions.filter(
          (session) =>
            failingBucketKey(countFailingVerdicts(session)) === dashboardState.bucket
        );

  const verdictCounts = {};
  for (const session of bucketedSessions) {
    const verdicts = Array.isArray(session.verdicts) ? session.verdicts : [];
    for (const verdict of verdicts) {
      if (verdict && typeof verdict.verdict === "string") {
        verdictCounts[verdict.verdict] = (verdictCounts[verdict.verdict] || 0) + 1;
      }
    }
  }
  const verdictRows = Object.entries(verdictCounts)
    .sort((a, b) => b[1] - a[1])
    .map(([label, count]) => ({
      label: PLAIN_VERDICT_LABELS[label] || label,
      count,
      tone: label === "Accepted" ? "" : "danger",
      title: `${PLAIN_VERDICT_LABELS[label] || label}: ${count} recorded`,
    }));
  const verdictCaption = document.getElementById("verdict-caption");
  if (verdictCaption) {
    verdictCaption.textContent =
      dashboardState.bucket === "all"
        ? "Every Run and Submit verdict in this view."
        : `Verdicts from failing sessions with ${bucketLabel(dashboardState.bucket).toLowerCase()}.`;
  }
  renderBarList(
    document.getElementById("dashboard-verdicts"),
    verdictRows,
    dashboardState.bucket === "all"
      ? "No verdicts recorded yet. Run or submit a solution on LeetCode to get started."
      : `No verdicts recorded for ${bucketLabel(dashboardState.bucket).toLowerCase()} in this range.`
  );

  const problems = collectProblemStats(bucketedSessions, filtered.analyses)
    .filter((problem) => problem.failing > 0)
    .map((problem) => ({
      ...problem,
      title: problem.title || titleBySlug[problem.slug] || problem.slug,
    }))
    .sort(
      (a, b) =>
        b.failing - a.failing ||
        b.failedRuns - a.failedRuns ||
        b.total - a.total ||
        a.slug.localeCompare(b.slug)
    );

  const problemsCaption = document.getElementById("problems-caption");
  if (problemsCaption) {
    problemsCaption.textContent =
      dashboardState.bucket === "all"
        ? "Problems with the most failing sessions. Click a problem for details."
        : `Problems with ${bucketLabel(dashboardState.bucket).toLowerCase()} in this range. Click a problem for details.`;
  }
  renderProblemList(document.getElementById("dashboard-problems"), problems);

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

function renderDashboard(sessionsData, analyses) {
  dashboardRaw = {
    sessionsData: sessionsData || {},
    analyses: Array.isArray(analyses) ? analyses : [],
  };
  renderDashboardView();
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
  // Stamp before deleting so open tabs' stale queued writes hit the storage
  // erase-marker guard (the service worker is unavailable in this fallback).
  await chrome.storage.local.set({ lc_bisect_erased_at: Date.now() });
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
  return { ok: true, sessions: sessionCount, analyses: analysisCount, tabsNotified: 0 };
}

eraseBtn.addEventListener("click", async () => {
  try {
    const confirmed = window.confirm(
      "Erase all recorded sessions and your saved API key from this browser? This cannot be undone."
    );
    if (!confirmed) return;

    // The service worker stamps an erase marker, asks open problem tabs to
    // discard live state and settle in-flight writes, then deletes storage.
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

const rangeChips = Array.from(document.querySelectorAll(".chip[data-range]"));

function syncRangeChips() {
  for (const chip of rangeChips) {
    chip.setAttribute(
      "aria-pressed",
      chip.dataset.range === dashboardState.range ? "true" : "false"
    );
  }
}

for (const chip of rangeChips) {
  chip.addEventListener("click", () => {
    dashboardState.range = chip.dataset.range;
    dashboardState.bucket = "all";
    dashboardState.showAllProblems = false;
    syncRangeChips();
    renderDashboardView();
  });
}

const problemsToggleBtn = document.getElementById("dashboard-problems-toggle");
if (problemsToggleBtn) {
  problemsToggleBtn.addEventListener("click", () => {
    dashboardState.showAllProblems = !dashboardState.showAllProblems;
    renderDashboardView();
  });
}

refreshStatsBtn.addEventListener("click", refreshAll);
if (refreshDashboardBtn) refreshDashboardBtn.addEventListener("click", refreshAll);

loadSettings().catch((err) => showStatus(`Settings failed: ${err.message}`));
refreshAll();
