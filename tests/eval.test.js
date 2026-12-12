const test = require("node:test");
const assert = require("node:assert/strict");
const EVAL = require("../src/eval.js");
const { runEval, parseArgs } = require("../scripts/eval.js");

function makeSession(overrides = {}) {
  return {
    id: "sess_test_1",
    problemSlug: "two-sum",
    problemTitle: "1. Two Sum",
    problemStatement: "Given an array of integers nums, return indices of two numbers that add up to target.",
    language: "cpp",
    initialCode: "class Solution {};",
    snapshots: [
      { index: 0, timestamp: 1, diff: "+ int x = 0;", linesAdded: 1, linesRemoved: 0 },
      { index: 1, timestamp: 2, diff: "+ return i;", linesAdded: 1, linesRemoved: 0 },
      { index: 2, timestamp: 3, diff: "+ return -1;", linesAdded: 1, linesRemoved: 1 },
    ],
    verdicts: [
      {
        verdict: "Wrong Answer",
        source: "submit",
        snapshotIndex: 2,
        failingCase: { input: "nums=[2,7,11,15]", expectedOutput: "[0,1]", actualOutput: "[-1]", error: null },
      },
    ],
    ...overrides,
  };
}

test("flattenSessions accepts grouped export, flat array, and single session", () => {
  const a = makeSession({ id: "a" });
  const b = makeSession({ id: "b" });
  assert.deepEqual(EVAL.flattenSessions({ "two-sum": [a, b] }).map((s) => s.id), ["a", "b"]);
  assert.deepEqual(EVAL.flattenSessions([a]).map((s) => s.id), ["a"]);
  assert.deepEqual(EVAL.flattenSessions(a).map((s) => s.id), ["a"]);
  assert.throws(() => EVAL.flattenSessions(42), /Unsupported sessions export shape/);
  assert.throws(() => EVAL.flattenSessions(null), /Unsupported sessions export shape/);
});

test("parseLabels accepts integer and object forms, rejects malformed entries before any API spend", () => {
  const labels = EVAL.parseLabels({
    sess_a: 0,
    sess_b: { firstBadSnapshotIndex: 2, holdout: true },
    sess_c: { first_bad_snapshot_index: 1 },
  });
  assert.deepEqual(labels.sess_a, { sessionId: "sess_a", firstBadSnapshotIndex: 0, holdout: false });
  assert.deepEqual(labels.sess_b, { sessionId: "sess_b", firstBadSnapshotIndex: 2, holdout: true });
  assert.deepEqual(labels.sess_c, { sessionId: "sess_c", firstBadSnapshotIndex: 1, holdout: false });

  assert.throws(() => EVAL.parseLabels([]), /mapping sessionId/);
  assert.throws(() => EVAL.parseLabels({ sess_a: -1 }), /Invalid label for session sess_a/);
  assert.throws(() => EVAL.parseLabels({ sess_a: 1.5 }), /Invalid label for session sess_a/);
  assert.throws(() => EVAL.parseLabels({ sess_a: "1" }), /Invalid label for session sess_a/);
  assert.throws(() => EVAL.parseLabels({ sess_a: { holdout: true } }), /Invalid label for session sess_a/);
});

test("getEligibility requires meaningful snapshots, a failing verdict, and stored statement", () => {
  assert.deepEqual(EVAL.getEligibility(makeSession()), { eligible: true, reasons: [] });
  assert.equal(EVAL.getEligibility(null).eligible, false);

  const legacy = makeSession({ problemTitle: null, problemStatement: null });
  assert.deepEqual(EVAL.getEligibility(legacy), {
    eligible: false,
    reasons: ["missing-problem-statement"],
  });

  const acceptedOnly = makeSession({ verdicts: [{ verdict: "Accepted", source: "run" }] });
  assert.deepEqual(EVAL.getEligibility(acceptedOnly).reasons, ["no-failing-verdict"]);

  const noSnapshots = makeSession({ snapshots: [] });
  assert.deepEqual(EVAL.getEligibility(noSnapshots).reasons, ["no-snapshots"]);

  const blankDiffs = makeSession({ snapshots: [{ index: 0, diff: "  " }] });
  assert.deepEqual(EVAL.getEligibility(blankDiffs).reasons, ["no-meaningful-snapshots"]);
});

test("scorePrediction counts exact and +/-1 as hits, out-of-range as invalid", () => {
  assert.deepEqual(
    EVAL.scorePrediction({ predictedIndex: 1, labelIndex: 1, validIndices: [0, 1, 2] }),
    { outcome: "exact", validPrediction: true, hitExact: true, hitWithin1: true }
  );
  assert.equal(
    EVAL.scorePrediction({ predictedIndex: 2, labelIndex: 1, validIndices: [0, 1, 2] }).outcome,
    "within-1"
  );
  assert.equal(EVAL.scorePrediction({ predictedIndex: 2, labelIndex: 1 }).hitWithin1, true);
  assert.equal(
    EVAL.scorePrediction({ predictedIndex: 0, labelIndex: 2, validIndices: [0, 1, 2] }).outcome,
    "miss"
  );
  assert.equal(
    EVAL.scorePrediction({ predictedIndex: 99, labelIndex: 1, validIndices: [0, 1, 2] }).outcome,
    "invalid"
  );
  assert.equal(EVAL.scorePrediction({ predictedIndex: null, labelIndex: 1 }).outcome, "no-prediction");
  assert.equal(EVAL.scorePrediction({ predictedIndex: 1.5, labelIndex: 1 }).outcome, "invalid");
  assert.throws(() => EVAL.scorePrediction({ predictedIndex: 1, labelIndex: -1 }), /labelIndex/);
});

test("scoreSession builds a result row and error overrides outcome", () => {
  const row = EVAL.scoreSession({
    session: makeSession(),
    label: { sessionId: "sess_test_1", firstBadSnapshotIndex: 1, holdout: true },
    prediction: { first_bad_snapshot_index: 2, confidence: 0.7 },
    validIndices: [0, 1, 2],
  });
  assert.equal(row.outcome, "within-1");
  assert.equal(row.hitWithin1, true);
  assert.equal(row.holdout, true);
  assert.equal(row.confidence, 0.7);

  const errRow = EVAL.scoreSession({
    session: makeSession(),
    label: 1,
    prediction: { first_bad_snapshot_index: 1 },
    error: "Gemini HTTP 500: boom",
  });
  assert.equal(errRow.outcome, "error");
  assert.equal(errRow.hitWithin1, false);
});

test("summarizeRows applies the >=10/20 gate and reports dev/holdout separately", () => {
  const rows = [];
  for (let i = 0; i < 20; i += 1) {
    const hit = i < 10;
    rows.push({
      outcome: hit ? "exact" : "miss",
      hitWithin1: hit,
      holdout: i >= 12, // 8 holdout rows
    });
  }
  rows.push({ outcome: "excluded", hitWithin1: false, holdout: false });

  const summary = EVAL.summarizeRows(rows);
  assert.equal(summary.eligible, 20);
  assert.equal(summary.excluded, 1);
  assert.equal(summary.hitsWithin1, 10);
  assert.equal(summary.dev.eligible, 12);
  assert.equal(summary.dev.hitsWithin1, 10);
  assert.equal(summary.holdout.eligible, 8);
  assert.equal(summary.gate.passed, true);

  const insufficient = EVAL.summarizeRows(rows.slice(0, 12));
  assert.equal(insufficient.gate.sufficientData, false);
  assert.equal(insufficient.gate.passed, false);

  const failing = EVAL.summarizeRows(
    rows.map((r, i) => (i === 0 ? { ...r, outcome: "miss", hitWithin1: false } : r))
  );
  assert.equal(failing.gate.sufficientData, true);
  assert.equal(failing.gate.passed, false);
});

test("scoreBaselines scores always-first and always-last with the same ±1 rule", () => {
  const baselines = EVAL.scoreBaselines([
    { labelIndex: 0, validIndices: [0, 1, 2, 3] },
    { labelIndex: 3, validIndices: [0, 1, 2, 3] },
    { labelIndex: 1, validIndices: [0, 1, 2] },
    { labelIndex: 2, validIndices: [] },
  ]);
  assert.deepEqual(baselines.alwaysFirst, { eligible: 3, exactHits: 1, hitsWithin1: 2 });
  assert.deepEqual(baselines.alwaysLast, { eligible: 3, exactHits: 1, hitsWithin1: 2 });
});

test("gate requires beating both baselines when baselines are supplied", () => {
  const rows = [];
  for (let i = 0; i < 20; i += 1) {
    const hit = i < 10;
    rows.push({ outcome: hit ? "exact" : "miss", hitWithin1: hit, holdout: false });
  }
  const tiedWithFirst = EVAL.summarizeRows(rows, {
    alwaysFirst: { eligible: 20, exactHits: 0, hitsWithin1: 10 },
    alwaysLast: { eligible: 20, exactHits: 0, hitsWithin1: 3 },
  });
  assert.equal(tiedWithFirst.gate.beatsBaselines, false);
  assert.equal(tiedWithFirst.gate.passed, false);

  const beatsBoth = EVAL.summarizeRows(rows, {
    alwaysFirst: { eligible: 20, exactHits: 0, hitsWithin1: 9 },
    alwaysLast: { eligible: 20, exactHits: 0, hitsWithin1: 9 },
  });
  assert.equal(beatsBoth.gate.beatsBaselines, true);
  assert.equal(beatsBoth.gate.passed, true);
});

test("parseArgs defaults and validation", () => {
  const args = parseArgs(["--dry-run", "--limit", "3"]);
  assert.equal(args.dryRun, true);
  assert.equal(args.limit, 3);
  assert.equal(args.sessions, "sessions.json");
  assert.throws(() => parseArgs(["--nope"]), /Unknown argument/);
  assert.throws(() => parseArgs(["--limit", "0"]), /positive integer/);
});

test("runEval dry-run scores nothing but reports eligibility, exclusions, and missing sessions", async () => {
  const eligible = makeSession({ id: "sess_ok" });
  const legacy = makeSession({ id: "sess_legacy", problemTitle: null, problemStatement: null });
  const { rows, summary } = await runEval({
    sessionsData: { "two-sum": [eligible, legacy] },
    labelsData: { sess_ok: 1, sess_legacy: 0, sess_missing: 2 },
    dryRun: true,
  });

  const byId = Object.fromEntries(rows.map((r) => [r.sessionId, r]));
  assert.equal(byId.sess_ok.outcome, "dry-run");
  assert.ok(byId.sess_ok.promptChars > 0);
  assert.deepEqual(byId.sess_ok.validIndices, [0, 1, 2]);
  assert.equal(byId.sess_legacy.outcome, "excluded");
  assert.deepEqual(byId.sess_legacy.exclusionReasons, ["missing-problem-statement"]);
  assert.equal(byId.sess_missing.outcome, "session-not-found");
  assert.equal(summary.eligible, 0);
  assert.equal(summary.dryRun, 1);
  assert.equal(summary.excluded, 1);
  assert.equal(summary.missing, 1);
  // Dry-run still scores no-model baselines for the one eligible session (label 1,
  // valid [0,1,2]): both always-first (0) and always-last (2) are within +/-1.
  assert.deepEqual(summary.baselines.alwaysFirst, { eligible: 1, exactHits: 0, hitsWithin1: 1 });
  assert.deepEqual(summary.baselines.alwaysLast, { eligible: 1, exactHits: 0, hitsWithin1: 1 });
});

function geminiResponse(text) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }),
  };
}

test("runEval live mode calls Gemini with the analyzer prompt and scores within-1 as a hit", async () => {
  const calls = [];
  const fetchFn = async (url, options) => {
    calls.push({ url, options });
    return geminiResponse(
      JSON.stringify({
        first_bad_snapshot_index: 2,
        why_it_is_wrong: "bad return introduced here",
        what_to_do_instead: "return the pair of indices",
        confidence: 0.9,
      })
    );
  };

  const { rows, summary } = await runEval({
    sessionsData: [makeSession({ id: "sess_ok" })],
    labelsData: { sess_ok: { firstBadSnapshotIndex: 1, holdout: true } },
    apiKey: "test-key",
    fetchFn,
  });

  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /models\/gemini-3\.5-flash-lite:generateContent/);
  assert.equal(calls[0].options.headers["x-goog-api-key"], "test-key");
  const body = JSON.parse(calls[0].options.body);
  assert.match(body.contents[0].parts[0].text, /Given an array of integers nums/);
  assert.match(body.contents[0].parts[0].text, /Wrong Answer/);

  assert.equal(rows[0].outcome, "within-1");
  assert.equal(summary.hitsWithin1, 1);
  assert.equal(summary.holdout.hitsWithin1, 1);
  assert.equal(summary.gate.passed, false); // insufficient sessions, by design
});

test("runEval live mode turns invalid Gemini indices and HTTP failures into error rows, not crashes", async () => {
  const sessionsData = [makeSession({ id: "sess_ok" })];
  const labelsData = { sess_ok: 1 };

  const invalidIndex = await runEval({
    sessionsData,
    labelsData,
    apiKey: "k",
    fetchFn: async () =>
      geminiResponse(
        JSON.stringify({
          first_bad_snapshot_index: 99,
          why_it_is_wrong: "x",
          what_to_do_instead: "y",
          confidence: 0.5,
        })
      ),
  });
  assert.equal(invalidIndex.rows[0].outcome, "error");
  assert.match(invalidIndex.rows[0].error, /not in valid snapshot indices/);

  const httpFail = await runEval({
    sessionsData,
    labelsData,
    apiKey: "k",
    fetchFn: async () => ({
      ok: false,
      status: 429,
      statusText: "Too Many Requests",
      json: async () => ({ error: { message: "quota" } }),
    }),
  });
  assert.equal(httpFail.rows[0].outcome, "error");
  assert.match(httpFail.rows[0].error, /Gemini HTTP 429: quota/);

  await assert.rejects(
    runEval({ sessionsData, labelsData, apiKey: null, fetchFn: async () => geminiResponse("{}") }),
    /GEMINI_API_KEY/
  );
});
