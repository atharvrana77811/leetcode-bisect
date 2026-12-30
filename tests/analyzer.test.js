const test = require("node:test");
const assert = require("node:assert/strict");
const {
  selectMeaningfulSnapshots,
  compressDiff,
  findLatestFailingVerdict,
  formatFailingVerdict,
  choosePromptMode,
  buildAnalysisPrompt,
  buildPredatesAnalysisRecord,
  buildGeminiRequestBody,
  parseAndValidateAnalysis,
  isTransientGeminiFailure,
  getModelAttemptOrder,
  DEFAULT_MODEL,
  PRESET_MODELS,
  DEFAULT_MAX_STATEMENT_CHARS,
  MAX_OUTPUT_TOKENS,
} = require("../src/analyzer.js");

test("selectMeaningfulSnapshots filters empty diffs, caps count head+tail, preserves original indices", () => {
  const snapshots = [
    { index: 0, diff: "   ", linesAdded: 0, linesRemoved: 0 },
    { index: 1, diff: "@@ -1 +1 @@\n+a", linesAdded: 1, linesRemoved: 0 },
    { index: 2, diff: "@@ -1 +1 @@\n+b", linesAdded: 1, linesRemoved: 0 },
    { index: 3, diff: "@@ -1 +1 @@\n+c", linesAdded: 1, linesRemoved: 0 },
  ];

  // Cap 2 keeps earliest + latest (never latest-only, which would hide an early culprit).
  const picked = selectMeaningfulSnapshots(snapshots, 2);
  assert.deepEqual(
    picked.map((s) => s.index),
    [1, 3]
  );

  const many = Array.from({ length: 30 }, (_, i) => ({
    index: i,
    diff: `@@ -1 +1 @@\n+line${i}`,
    linesAdded: 1,
    linesRemoved: 0,
  }));
  const capped = selectMeaningfulSnapshots(many, 25);
  assert.equal(capped.length, 25);
  assert.deepEqual(capped.slice(0, 2).map((s) => s.index), [0, 1]);
  assert.deepEqual(capped.slice(-2).map((s) => s.index), [28, 29]);
  assert.ok(!capped.some((s) => s.index === 15), "middle snapshot is the omitted one");

  const { promptText, validIndices } = buildAnalysisPrompt({
    title: "T",
    statement: "S",
    session: { problemSlug: "t", language: "cpp", initialCode: "", snapshots: many, verdicts: [] },
    failingVerdict: null,
    maxSnapshots: 4,
  });
  assert.deepEqual(validIndices, [0, 1, 28, 29]);
  assert.match(promptText, /26 middle snapshot\(s\) omitted/);
});

test("buildAnalysisPrompt includes problem, initialCode, diffs, and failingCase", () => {
  const session = {
    problemSlug: "3sum-closest",
    language: "cpp",
    initialCode: "class Solution {};",
    snapshots: [
      { index: 0, diff: "@@ -1 +1 @@\n+sort(nums.begin(), nums.end());", linesAdded: 1, linesRemoved: 0 },
      { index: 1, diff: "@@ -2 +2 @@\n+if (abs(target - sum) < abs(target = closest))", linesAdded: 1, linesRemoved: 0 },
    ],
    verdicts: [
      {
        verdict: "Wrong Answer",
        source: "submit",
        totalCorrect: 18,
        totalTestcases: 110,
        snapshotIndex: 1,
        failingCase: {
          input: "[-1,2,1,-4]\n1",
          expectedOutput: "2",
          actualOutput: "-4",
          stdOutput: "",
          error: null,
        },
      },
    ],
  };

  const failingVerdict = findLatestFailingVerdict(session);
  const { promptText, validIndices } = buildAnalysisPrompt({
    title: "16. 3Sum Closest",
    statement: "Find three integers in nums such that the sum is closest to target.",
    session,
    failingVerdict,
  });

  assert.deepEqual(validIndices, [0, 1]);
  assert.match(promptText, /16\. 3Sum Closest/);
  assert.match(promptText, /Snapshot #1/);
  assert.match(promptText, /target = closest/);
  assert.match(promptText, /Expected output:\n2/);
  assert.match(promptText, /Actual output:\n-4/);

  const req = buildGeminiRequestBody(promptText);
  assert.equal(req.generationConfig.responseMimeType, "application/json");
  assert.ok(req.generationConfig.responseJsonSchema.required.includes("first_bad_snapshot_index"));
});

test("buildAnalysisPrompt excludes snapshots after the failing verdict's submitted snapshot", () => {
  const session = {
    problemSlug: "two-sum",
    language: "cpp",
    initialCode: "class Solution {};",
    snapshots: [0, 1, 2, 3].map((i) => ({
      index: i,
      diff: `@@ -1 +1 @@\n+line${i}`,
      linesAdded: 1,
      linesRemoved: 0,
    })),
    verdicts: [],
  };
  const { validIndices, promptText } = buildAnalysisPrompt({
    title: "T",
    statement: "S",
    session,
    failingVerdict: { verdict: "Wrong Answer", snapshotIndex: 1 },
  });
  assert.deepEqual(validIndices, [0, 1]);
  assert.doesNotMatch(promptText, /Snapshot #2/);
  assert.doesNotMatch(promptText, /Snapshot #3/);
});

test("buildAnalysisPrompt falls back to verdict timestamp when snapshotIndex is missing", () => {
  const session = {
    problemSlug: "two-sum",
    language: "cpp",
    initialCode: "class Solution {};",
    snapshots: [
      { index: 0, timestamp: 100, diff: "@@ -1 +1 @@\n+a", linesAdded: 1, linesRemoved: 0 },
      { index: 1, timestamp: 200, diff: "@@ -1 +1 @@\n+b", linesAdded: 1, linesRemoved: 0 },
      { index: 2, timestamp: 300, diff: "@@ -1 +1 @@\n+c", linesAdded: 1, linesRemoved: 0 },
    ],
    verdicts: [],
  };
  const { validIndices, promptText } = buildAnalysisPrompt({
    title: "T",
    statement: "S",
    session,
    failingVerdict: { verdict: "Wrong Answer", snapshotIndex: null, timestamp: 250 },
  });
  assert.deepEqual(validIndices, [0, 1]);
  assert.doesNotMatch(promptText, /Snapshot #2/);
});

test("buildAnalysisPrompt with excludeBugs asks for the next distinct error or -1", () => {
  const session = {
    problemSlug: "two-sum",
    language: "cpp",
    initialCode: "class Solution {};",
    snapshots: [
      { index: 0, diff: "@@ -1 +1 @@\n+a", linesAdded: 1, linesRemoved: 0 },
      { index: 1, diff: "@@ -1 +1 @@\n+b", linesAdded: 1, linesRemoved: 0 },
    ],
    verdicts: [],
  };
  const { promptText } = buildAnalysisPrompt({
    title: "T",
    statement: "S",
    session,
    failingVerdict: null,
    excludeBugs: [
      { index: 0, why: "loop starts at 1" },
      { index: 2, why: "target plus one" },
      { index: -1, why: "ignored" },
      "x",
    ],
  });
  assert.match(promptText, /Already Reported Errors/);
  assert.match(promptText, /Snapshot #0: loop starts at 1/);
  assert.match(promptText, /Snapshot #2: target plus one/);
  assert.match(promptText, /genuinely different second bug/);
  assert.match(promptText, /MUST return first_bad_snapshot_index -1/);
  assert.match(promptText, /Never return a snapshot index you believe is correct/);
});

test("parseAndValidateAnalysis accepts -1 no-further-error sentinel outside validIndices", () => {
  const parsed = parseAndValidateAnalysis(
    JSON.stringify({
      first_bad_snapshot_index: -1,
      why_it_is_wrong: "No further distinct error found in this timeline.",
      what_to_do_instead: "No further change suggested from this timeline.",
      confidence: 1,
    }),
    [0, 1, 2]
  );
  assert.equal(parsed.ok, true);
  assert.equal(parsed.result.first_bad_snapshot_index, -1);

  const emptyWhy = parseAndValidateAnalysis(
    JSON.stringify({
      first_bad_snapshot_index: -1,
      why_it_is_wrong: " ",
      what_to_do_instead: "x",
      confidence: 1,
    }),
    [0]
  );
  assert.equal(emptyWhy.ok, false);
});

test("parseAndValidateAnalysis accepts valid JSON and strips accidental fences", () => {
  const raw =
    '```json\n{"first_bad_snapshot_index": 1, "why_it_is_wrong": "Used = instead of -", "what_to_do_instead": "Use target - closest", "confidence": 0.92}\n```';
  const parsed = parseAndValidateAnalysis(raw, [0, 1, 2]);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.result.first_bad_snapshot_index, 1);
  assert.equal(parsed.result.confidence, 0.92);
});

test("prompt places static instructions/schema before dynamic content and caps tokens/statement", () => {
  const longStatement = "S".repeat(DEFAULT_MAX_STATEMENT_CHARS + 500);
  const { promptText } = buildAnalysisPrompt({
    title: "T",
    statement: longStatement,
    session: {
      problemSlug: "two-sum",
      language: "cpp",
      initialCode: "class Solution {};",
      snapshots: [{ index: 0, diff: "@@ -1 +1 @@\n-old\n+new", linesAdded: 1, linesRemoved: 1 }],
      verdicts: [],
    },
    failingVerdict: {
      verdict: "Wrong Answer",
      snapshotIndex: 0,
      failingCase: { input: "x", error: null },
    },
  });
  assert.ok(promptText.startsWith("You are performing git-bisect"));
  assert.ok(promptText.indexOf("## Output Format") < promptText.indexOf("## Problem:"));
  assert.ok(promptText.indexOf("optimal_complexity") < promptText.indexOf("## Problem:"));
  assert.equal(DEFAULT_MAX_STATEMENT_CHARS, 1500);
  assert.ok(!promptText.includes("S".repeat(DEFAULT_MAX_STATEMENT_CHARS + 1)));

  const req = buildGeminiRequestBody(promptText);
  assert.equal(req.generationConfig.maxOutputTokens, MAX_OUTPUT_TOKENS);
  assert.ok(req.generationConfig.responseJsonSchema.required.includes("optimal_complexity"));
});

test("compressDiff drops unchanged context lines but keeps hunk headers and edits", () => {
  const diff = "@@ -1,4 +1,4 @@\n context one\n-old line\n+new line\n context two";
  assert.equal(compressDiff(diff), "@@ -1,4 +1,4 @@\n-old line\n+new line");
});

test("complexity mode chooses a complexity prompt for TLE and formats Accepted percentiles", () => {
  assert.equal(choosePromptMode({ verdict: "Time Limit Exceeded" }), "complexity");
  assert.equal(choosePromptMode({ verdict: "Wrong Answer" }), "correctness");

  const { promptText } = buildAnalysisPrompt({
    title: "T",
    statement: "S",
    mode: "complexity",
    session: {
      problemSlug: "two-sum",
      language: "cpp",
      initialCode: "class Solution {};",
      snapshots: [{ index: 0, diff: "@@ -1 +1 @@\n+for nested loop", linesAdded: 1, linesRemoved: 0 }],
      verdicts: [],
    },
    failingVerdict: { verdict: "Time Limit Exceeded", snapshotIndex: 0 },
  });
  assert.match(promptText, /time-complexity problem/);
  assert.match(promptText, /## Target Submission/);

  const acceptedText = formatFailingVerdict({
    verdict: "Accepted",
    source: "submit",
    runtime: "544 ms",
    runtimePercentile: 12,
    memoryPercentile: 25,
    failingCase: null,
  });
  assert.match(acceptedText, /Runtime beats 12% of solutions/);
  assert.match(acceptedText, /Memory beats 25% of solutions/);
});

test("parseAndValidateAnalysis reads optional optimal_complexity and rejects non-string values", () => {
  const ok = parseAndValidateAnalysis(
    JSON.stringify({
      first_bad_snapshot_index: 0,
      why_it_is_wrong: "off-by-one",
      what_to_do_instead: "use i + 1",
      confidence: 0.8,
      optimal_complexity: "O(n) time, O(n) space with a hash map",
    }),
    [0]
  );
  assert.equal(ok.ok, true);
  assert.equal(ok.result.optimal_complexity, "O(n) time, O(n) space with a hash map");

  const bad = parseAndValidateAnalysis(
    JSON.stringify({
      first_bad_snapshot_index: 0,
      why_it_is_wrong: "x",
      what_to_do_instead: "y",
      confidence: 0.5,
      optimal_complexity: 42,
    }),
    [0]
  );
  assert.equal(bad.ok, false);
  assert.match(bad.error, /optimal_complexity/);
});

test("isTransientGeminiFailure distinguishes capacity spikes from auth/request errors", () => {
  assert.equal(
    isTransientGeminiFailure(503, {
      error: {
        status: "UNAVAILABLE",
        message: "This model is currently experiencing high demand. Please try again later.",
      },
    }),
    true
  );
  assert.equal(isTransientGeminiFailure(429, { error: { status: "RESOURCE_EXHAUSTED" } }), true);
  assert.equal(isTransientGeminiFailure(502, null), true);
  assert.equal(
    isTransientGeminiFailure(400, { error: { status: "INVALID_ARGUMENT", message: "API key not valid" } }),
    false
  );
  assert.equal(
    isTransientGeminiFailure(403, { error: { status: "PERMISSION_DENIED", message: "Forbidden" } }),
    false
  );
});

test("getModelAttemptOrder tries the selected model first then falls back to other presets", () => {
  assert.deepEqual(getModelAttemptOrder(DEFAULT_MODEL), [
    DEFAULT_MODEL,
    ...PRESET_MODELS.filter((m) => m !== DEFAULT_MODEL),
  ]);
  const custom = getModelAttemptOrder("gemini-custom-model");
  assert.equal(custom[0], "gemini-custom-model");
  assert.equal(custom.length, PRESET_MODELS.length + 1);
  assert.equal(new Set(custom).size, custom.length);
  assert.deepEqual(getModelAttemptOrder(""), getModelAttemptOrder(DEFAULT_MODEL));
});

test("parseAndValidateAnalysis rejects malformed JSON, out-of-range index, and bad confidence", () => {
  assert.equal(parseAndValidateAnalysis("{not valid json").ok, false);
  assert.equal(
    parseAndValidateAnalysis(
      JSON.stringify({
        first_bad_snapshot_index: 99,
        why_it_is_wrong: "x",
        what_to_do_instead: "y",
        confidence: 0.5,
      }),
      [0, 1]
    ).ok,
    false
  );
  assert.equal(
    parseAndValidateAnalysis(
      JSON.stringify({
        first_bad_snapshot_index: 0,
        why_it_is_wrong: "x",
        what_to_do_instead: "y",
        confidence: 1.5,
      }),
      [0, 1]
    ).ok,
    false
  );
});

test("empty timeline analyzes current code against the failing case as predating recording", () => {
  const currentCode =
    "function twoSum(nums, target) {\n  return [];\n}\n";
  const session = {
    id: "sess_reloaded",
    problemSlug: "two-sum",
    language: "javascript",
    initialCode: "function twoSum(nums, target) {}",
    lastCode: currentCode,
    snapshots: [],
    verdicts: [],
  };
  const failingVerdict = {
    verdict: "Wrong Answer",
    source: "run",
    snapshotIndex: null,
    failingCase: {
      input: "[2,7,11,15]\n9",
      expectedOutput: "[0,1]",
      actualOutput: "[]",
      error: null,
    },
  };

  const prompt = buildAnalysisPrompt({
    title: "1. Two Sum",
    statement: "Return indices of the two numbers such that they add up to target.",
    session,
    currentCode,
    failingVerdict,
  });

  assert.deepEqual(prompt.validIndices, []);
  assert.equal(prompt.predatesRecording, true);
  assert.match(prompt.promptText, /bug predates edit recording/i);
  assert.match(prompt.promptText, /## Current Code/);
  assert.match(prompt.promptText, /return \[\]/);
  assert.match(prompt.promptText, /Failing input:\n\[2,7,11,15\]\n9/);
  assert.match(prompt.promptText, /Expected output:\n\[0,1\]/);
  assert.match(prompt.promptText, /Actual output:\n\[\]/);
  assert.doesNotMatch(prompt.promptText, /## Edit Timeline/);
  assert.doesNotMatch(prompt.promptText, /Snapshot #\d/);
  assert.doesNotMatch(prompt.promptText, /Submitted at snapshot index/);

  const parsed = parseAndValidateAnalysis(
    JSON.stringify({
      first_bad_snapshot_index: -1,
      why_it_is_wrong: "The current function always returns an empty array.",
      what_to_do_instead: "Use a hash map to find the complement.",
      confidence: 0.91,
      optimal_complexity: "O(n) time, O(n) space",
    }),
    prompt.validIndices
  );
  assert.equal(parsed.ok, true);
  assert.equal(parsed.result.first_bad_snapshot_index, -1);

  const record = buildPredatesAnalysisRecord({
    session,
    verdict: failingVerdict,
    result: parsed.result,
    timestamp: 1234,
  });
  assert.equal(record.predatesRecording, true);
  assert.equal(record.firstBadSnapshotIndex, null);
  assert.equal(record.verdictSnapshotIndex, null);
  assert.equal(record.sessionId, "sess_reloaded");
  assert.equal(record.problemSlug, "two-sum");
  assert.equal(record.timestamp, 1234);
  assert.match(record.why, /empty array/);
});
