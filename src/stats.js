/**
 * Personal analytics for the dashboard: aggregates stored sessions (V1) and
 * saved cat analyses (V2) into counts the Options page renders.
 * Pure JS, no DOM/network, shared shape with node:test.
 * Mistake-step categories are a transparent keyword heuristic over the
 * model's explanation text — useful for spotting patterns, not ground truth.
 */
var LC_BISECT_STATS = (() => {
  const MISTAKE_CATEGORIES = [
    "syntax / compile error",
    "off-by-one / bounds",
    "edge case / null",
    "wrong condition",
    "wrong variable / name",
    "other logic",
  ];

  const CATEGORY_KEYWORDS = [
    [
      "syntax / compile error",
      ["undeclared", "syntax", "compile error", "missing ';'", "missing semicolon", "expected ';'", "does not name a type", "cannot find symbol"],
    ],
    [
      "off-by-one / bounds",
      ["off-by-one", "off by one", "out of bounds", "boundar", "skips the element", "skipping the element", "i + 2", "i+2", "loop initialization", "loop starting", "starts at i", "start at i"],
    ],
    [
      "edge case / null",
      ["edge case", "empty array", "empty input", "null", "single element", "length less", "size 0", "size 1", "overflow"],
    ],
    [
      "wrong condition",
      ["condition", "comparison", "instead of <", "instead of >", "instead of <==", "instead of >=", "== instead", "logic of"],
    ],
    [
      "wrong variable / name",
      ["variable", "wrong variable", "identifier", "renamed", "misnamed", "wrong name"],
    ],
  ];

  const SHORT_MISTAKE_LABELS = {
    "off-by-one / bounds": "off-by-one",
    "wrong condition": "wrong-condition",
    "wrong variable / name": "wrong-variable",
    "edge case / null": "edge-case",
    "syntax / compile error": "syntax",
    "other logic": "logic",
  };

  const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

  function classifyMistake(whyText, whatText = "") {
    const text = `${whyText || ""} ${whatText || ""}`.toLowerCase();
    for (const [category, keywords] of CATEGORY_KEYWORDS) {
      if (keywords.some((k) => text.includes(k))) return category;
    }
    return "other logic";
  }

  function ordinal(n) {
    const rem100 = n % 100;
    if (rem100 >= 11 && rem100 <= 13) return `${n}th`;
    switch (n % 10) {
      case 1:
        return `${n}st`;
      case 2:
        return `${n}nd`;
      case 3:
        return `${n}rd`;
      default:
        return `${n}th`;
    }
  }

  // Inline coaching for the cat panel: "This is your 4th off-by-one this week."
  // analyses is the list already stored (before saving currentAnalysis).
  function mistakeCoaching(analyses, currentAnalysis, now = Date.now()) {
    if (!currentAnalysis) return null;
    const category = classifyMistake(currentAnalysis.why || "", currentAnalysis.what || "");
    const list = Array.isArray(analyses) ? analyses : [];
    let count = 1;
    for (const entry of list) {
      if (!entry || !Number.isInteger(entry.firstBadSnapshotIndex) || entry.firstBadSnapshotIndex < 0) {
        continue;
      }
      if (!Number.isFinite(entry.timestamp)) continue;
      const age = now - entry.timestamp;
      if (age < 0 || age > WEEK_MS) continue;
      if (classifyMistake(entry.why || "", entry.what || "") !== category) continue;
      count += 1;
    }
    if (count < 2) return null;
    const label = SHORT_MISTAKE_LABELS[category] || category;
    return {
      category,
      count,
      message: `This is your ${ordinal(count)} ${label} this week.`,
    };
  }

  // Pure heuristic after an Accepted submission: show runtime/memory percentiles
  // and flag bottom-30% runs, with no extra API call.
  function acceptedPerformanceFeedback(verdict) {
    if (!verdict || verdict.verdict !== "Accepted") return null;
    const rp = Number.isFinite(verdict.runtimePercentile) ? verdict.runtimePercentile : null;
    const mp = Number.isFinite(verdict.memoryPercentile) ? verdict.memoryPercentile : null;
    if (rp === null && mp === null) return null;

    const parts = [];
    if (rp !== null) {
      parts.push(
        `runtime beats ${rp}% of accepted solutions${verdict.runtime ? ` (${verdict.runtime})` : ""}`
      );
    }
    if (mp !== null) {
      parts.push(`memory beats ${mp}%${verdict.memory ? ` (${verdict.memory})` : ""}`);
    }
    const slow = rp !== null && rp <= 30;
    const heavy = mp !== null && mp <= 30;
    let hint = null;
    if (slow) {
      hint =
        "Runtime is in the bottom 30% — look for a nested loop or repeated scan that a hash map, sorting, or two pointers could avoid.";
    } else if (heavy) {
      hint =
        "Memory is in the bottom 30% — check for arrays/maps you can reuse or avoid copying the input.";
    }
    return {
      runtimePercentile: rp,
      memoryPercentile: mp,
      slow,
      heavy,
      summary: parts.join("; "),
      hint,
    };
  }

  function flattenSessions(data) {
    if (Array.isArray(data)) return data.filter((s) => s && typeof s === "object");
    if (data && typeof data === "object") {
      if (typeof data.id === "string") return [data];
      const out = [];
      for (const value of Object.values(data)) {
        if (Array.isArray(value)) out.push(...value.filter((s) => s && typeof s === "object"));
        else if (value && typeof value === "object" && typeof value.id === "string") out.push(value);
      }
      return out;
    }
    return [];
  }

  function isFailingVerdict(v) {
    return v && typeof v.verdict === "string" && v.verdict !== "Accepted";
  }

  function firstFailingVerdict(session) {
    const verdicts = Array.isArray(session?.verdicts) ? session.verdicts : [];
    return verdicts.find(isFailingVerdict) || null;
  }

  function isSolved(session) {
    if (session?.endReason === "accepted") return true;
    const verdicts = Array.isArray(session?.verdicts) ? session.verdicts : [];
    return verdicts.some((v) => v && v.verdict === "Accepted" && v.source === "submit");
  }

  function firstFailureBucket(session) {
    const first = firstFailingVerdict(session);
    if (!first) return null;
    const idx = first.snapshotIndex;
    if (!Number.isInteger(idx) || idx < 0) return "unknown";
    if (idx === 0) return "0";
    if (idx <= 2) return "1-2";
    if (idx <= 5) return "3-5";
    return "6+";
  }

  function topCounts(countsByKey, limit = 5) {
    return Object.entries(countsByKey)
      .map(([key, count]) => ({ key, count }))
      .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
      .slice(0, limit);
  }

  function computeStats(sessionsData, analyses = []) {
    const sessions = flattenSessions(sessionsData);
    const problemSlugs = new Set();
    const verdictCounts = {};
    const languageCounts = {};
    const failedByProblem = {};
    const firstFailureHistogram = { "0": 0, "1-2": 0, "3-5": 0, "6+": 0, unknown: 0 };

    let solvedSessions = 0;
    let failingSessions = 0;
    let failingSnapshotTotal = 0;

    for (const session of sessions) {
      if (session.problemSlug) problemSlugs.add(session.problemSlug);
      if (isSolved(session)) solvedSessions += 1;
      if (session.language) {
        languageCounts[session.language] = (languageCounts[session.language] || 0) + 1;
      }
      const verdicts = Array.isArray(session.verdicts) ? session.verdicts : [];
      for (const v of verdicts) {
        if (v && typeof v.verdict === "string") {
          verdictCounts[v.verdict] = (verdictCounts[v.verdict] || 0) + 1;
        }
      }
      if (firstFailingVerdict(session)) {
        failingSessions += 1;
        failingSnapshotTotal += Array.isArray(session.snapshots) ? session.snapshots.length : 0;
        if (session.problemSlug) {
          failedByProblem[session.problemSlug] = (failedByProblem[session.problemSlug] || 0) + 1;
        }
        const bucket = firstFailureBucket(session);
        if (bucket) firstFailureHistogram[bucket] += 1;
      }
    }

    const analysisList = (Array.isArray(analyses) ? analyses : []).filter(
      (a) => a && Number.isInteger(a.firstBadSnapshotIndex) && a.firstBadSnapshotIndex >= 0
    );
    const mistakeCounts = {};
    for (const category of MISTAKE_CATEGORIES) mistakeCounts[category] = 0;
    let confidenceTotal = 0;
    let confidenceCount = 0;
    for (const analysis of analysisList) {
      const category = classifyMistake(analysis.why || "", analysis.what || "");
      mistakeCounts[category] += 1;
      if (typeof analysis.confidence === "number" && Number.isFinite(analysis.confidence)) {
        confidenceTotal += analysis.confidence;
        confidenceCount += 1;
      }
    }

    return {
      totalSessions: sessions.length,
      problemsAttempted: problemSlugs.size,
      solvedSessions,
      failingSessions,
      successRate:
        sessions.length > 0 ? Math.round((solvedSessions / sessions.length) * 1000) / 10 : 0,
      verdictCounts,
      languageCounts,
      avgSnapshotsPerFailingSession:
        failingSessions > 0
          ? Math.round((failingSnapshotTotal / failingSessions) * 10) / 10
          : 0,
      mostFailedProblems: topCounts(failedByProblem, 5).map(({ key, count }) => ({
        problemSlug: key,
        failingSessions: count,
      })),
      firstFailureHistogram,
      analyses: {
        total: analysisList.length,
        byMistake: mistakeCounts,
        topMistakes: topCounts(mistakeCounts, 5)
          .filter((entry) => entry.count > 0)
          .map(({ key, count }) => ({ category: key, count })),
        avgConfidence:
          confidenceCount > 0 ? Math.round((confidenceTotal / confidenceCount) * 100) / 100 : null,
      },
    };
  }

  const api = {
    MISTAKE_CATEGORIES,
    SHORT_MISTAKE_LABELS,
    classifyMistake,
    mistakeCoaching,
    acceptedPerformanceFeedback,
    flattenSessions,
    computeStats,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  return api;
})();
