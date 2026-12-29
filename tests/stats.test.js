const test = require("node:test");
const assert = require("node:assert/strict");
const {
  computeStats,
  classifyMistake,
  mistakeCoaching,
  acceptedPerformanceFeedback,
  MISTAKE_CATEGORIES,
} = require("../src/stats.js");

function session(overrides = {}) {
  return {
    id: "sess_1",
    problemSlug: "two-sum",
    language: "cpp",
    endReason: null,
    snapshots: [{ index: 0, diff: "+a" }],
    verdicts: [],
    ...overrides,
  };
}

test("classifyMistake buckets explanations by keyword rules, defaulting to other logic", () => {
  assert.equal(
    classifyMistake("use of undeclared identifier 'num'; expected ';' after statement"),
    "syntax / compile error"
  );
  assert.equal(
    classifyMistake("Changing left to i + 2 skips the element right after i"),
    "off-by-one / bounds"
  );
  assert.equal(classifyMistake("Fails on empty array / null input edge case"), "edge case / null");
  assert.equal(classifyMistake("The condition used < instead of <=="), "wrong condition");
  assert.equal(classifyMistake("It updates the wrong variable closest instead of ans"), "wrong variable / name");
  assert.equal(classifyMistake("The algorithm returns the wrong sum entirely"), "other logic");
  assert.equal(MISTAKE_CATEGORIES.length, 6);
});

test("computeStats aggregates sessions, verdicts, solved rate, histogram, and most-failed problems", () => {
  const sessions = {
    "two-sum": [
      session({
        id: "s1",
        snapshots: [{ index: 0 }, { index: 1 }, { index: 2 }],
        verdicts: [
          { verdict: "Wrong Answer", source: "submit", snapshotIndex: 2 },
          { verdict: "Accepted", source: "submit", snapshotIndex: 2 },
        ],
        endReason: "accepted",
      }),
      session({
        id: "s2",
        snapshots: [{ index: 0 }],
        verdicts: [{ verdict: "Compile Error", source: "run", snapshotIndex: 0 }],
      }),
    ],
    "valid-parentheses": [
      session({
        id: "s3",
        problemSlug: "valid-parentheses",
        language: "python",
        snapshots: [{ index: 0 }, { index: 1 }, { index: 2 }, { index: 3 }],
        verdicts: [{ verdict: "Runtime Error", source: "run", snapshotIndex: 4 }],
      }),
      session({
        id: "s4",
        problemSlug: "valid-parentheses",
        language: "python",
        snapshots: [],
        verdicts: [],
      }),
    ],
  };

  const stats = computeStats(sessions, [
    {
      firstBadSnapshotIndex: 2,
      why: "left = i + 2 skips the element after i (off-by-one)",
      what: "use i + 1",
      confidence: 0.9,
    },
    {
      firstBadSnapshotIndex: -1,
      why: "No further distinct error found in this timeline.",
      what: "none",
      confidence: 1,
    },
  ]);

  assert.equal(stats.totalSessions, 4);
  assert.equal(stats.problemsAttempted, 2);
  assert.equal(stats.solvedSessions, 1);
  assert.equal(stats.successRate, 25);
  // s1 failed before solving, so all three non-empty sessions had a failure.
  assert.equal(stats.failingSessions, 3);
  assert.deepEqual(stats.verdictCounts, {
    "Wrong Answer": 1,
    Accepted: 1,
    "Compile Error": 1,
    "Runtime Error": 1,
  });
  assert.deepEqual(stats.languageCounts, { cpp: 2, python: 2 });
  assert.equal(stats.avgSnapshotsPerFailingSession, 2.7);
  assert.deepEqual(stats.firstFailureHistogram, { "0": 1, "1-2": 1, "3-5": 1, "6+": 0, unknown: 0 });
  assert.deepEqual(stats.mostFailedProblems, [
    { problemSlug: "two-sum", failingSessions: 2 },
    { problemSlug: "valid-parentheses", failingSessions: 1 },
  ]);
  // The -1 sentinel record is not a real mistake and is excluded.
  assert.equal(stats.analyses.total, 1);
  assert.equal(stats.analyses.byMistake["off-by-one / bounds"], 1);
  assert.deepEqual(stats.analyses.topMistakes, [{ category: "off-by-one / bounds", count: 1 }]);
  assert.equal(stats.analyses.avgConfidence, 0.9);
});

test("acceptedPerformanceFeedback flags bottom-30% runtime or memory and ignores non-Accepted", () => {
  const slow = acceptedPerformanceFeedback({
    verdict: "Accepted",
    runtime: "544 ms",
    runtimePercentile: 12,
    memory: "43 MB",
    memoryPercentile: 80,
  });
  assert.equal(slow.slow, true);
  assert.equal(slow.heavy, false);
  assert.match(slow.summary, /runtime beats 12%/);
  assert.match(slow.hint, /bottom 30%/);

  const fine = acceptedPerformanceFeedback({
    verdict: "Accepted",
    runtimePercentile: 75,
    memoryPercentile: 60,
  });
  assert.equal(fine.slow, false);
  assert.equal(fine.heavy, false);
  assert.equal(fine.hint, null);

  assert.equal(acceptedPerformanceFeedback({ verdict: "Wrong Answer" }), null);
  assert.equal(acceptedPerformanceFeedback({ verdict: "Accepted" }), null);
});

test("mistakeCoaching counts same-category analyses in the last 7 days and ordinals them", () => {
  const now = 1767000000000;
  const week = 7 * 24 * 60 * 60 * 1000;
  const analyses = [
    { firstBadSnapshotIndex: 0, why: "off-by-one loop bound", what: "use i+1", timestamp: now - week + 1000 },
    { firstBadSnapshotIndex: 1, why: "off by one again", what: "fix", timestamp: now - 1000 },
    { firstBadSnapshotIndex: 2, why: "wrong condition", what: "fix", timestamp: now - 2000 },
    { firstBadSnapshotIndex: 2, why: "old off-by-one", what: "fix", timestamp: now - week - 1 },
    { firstBadSnapshotIndex: -1, why: "off-by-one sentinel", what: "", timestamp: now - 100 },
  ];
  const current = {
    firstBadSnapshotIndex: 3,
    why: "off-by-one at the end",
    what: "use <= n",
    timestamp: now,
  };
  const coaching = mistakeCoaching(analyses, current, now);
  assert.equal(coaching.category, "off-by-one / bounds");
  assert.equal(coaching.count, 3);
  assert.equal(coaching.message, "This is your 3rd off-by-one this week.");

  assert.equal(
    mistakeCoaching([], { why: "other logic entirely", what: "", timestamp: now }, now),
    null
  );
});

test("computeStats handles empty input", () => {
  const stats = computeStats({}, []);
  assert.equal(stats.totalSessions, 0);
  assert.equal(stats.successRate, 0);
  assert.deepEqual(stats.mostFailedProblems, []);
  assert.equal(stats.analyses.total, 0);
  assert.equal(stats.analyses.avgConfidence, null);
});
