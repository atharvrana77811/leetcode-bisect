const test = require("node:test");
const assert = require("node:assert/strict");
const {
  selectMeaningfulSnapshots,
  findLatestFailingVerdict,
  buildAnalysisPrompt,
  buildGeminiRequestBody,
  parseAndValidateAnalysis,
} = require("../src/analyzer.js");

test("selectMeaningfulSnapshots filters empty diffs, caps count, and preserves original indices", () => {
  const snapshots = [
    { index: 0, diff: "   ", linesAdded: 0, linesRemoved: 0 },
    { index: 1, diff: "@@ -1 +1 @@\n+a", linesAdded: 1, linesRemoved: 0 },
    { index: 2, diff: "@@ -1 +1 @@\n+b", linesAdded: 1, linesRemoved: 0 },
    { index: 3, diff: "@@ -1 +1 @@\n+c", linesAdded: 1, linesRemoved: 0 },
  ];

  const picked = selectMeaningfulSnapshots(snapshots, 2);
  assert.deepEqual(
    picked.map((s) => s.index),
    [2, 3]
  );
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

test("parseAndValidateAnalysis accepts valid JSON and strips accidental fences", () => {
  const raw =
    '```json\n{"first_bad_snapshot_index": 1, "why_it_is_wrong": "Used = instead of -", "what_to_do_instead": "Use target - closest", "confidence": 0.92}\n```';
  const parsed = parseAndValidateAnalysis(raw, [0, 1, 2]);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.result.first_bad_snapshot_index, 1);
  assert.equal(parsed.result.confidence, 0.92);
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
