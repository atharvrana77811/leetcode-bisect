const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeVerdict } = require("../src/verdict.js");

test("returns null for PENDING or unfinished check responses", () => {
  assert.equal(normalizeVerdict({ state: "PENDING" }), null);
  assert.equal(normalizeVerdict({ state: "STARTED", finished: false }), null);
  assert.equal(normalizeVerdict(null), null);
});

test("normalizes observed Accepted submit payload with null failingCase", () => {
  const payload = {
    status_code: 10,
    lang: "cpp",
    pretty_lang: "C++",
    status_runtime: "11 ms",
    finished: true,
    total_correct: 110,
    total_testcases: 110,
    submission_id: "2215700137",
    status_msg: "Accepted",
    state: "SUCCESS",
    last_testcase: "",
    expected_output: "",
    code_output: "",
  };

  const res = normalizeVerdict(payload, { source: "submit", now: () => 5000 });
  assert.deepEqual(res, {
    verdict: "Accepted",
    statusCode: 10,
    source: "submit",
    submissionId: "2215700137",
    language: "C++",
    timestamp: 5000,
    totalCorrect: 110,
    totalTestcases: 110,
    runtime: "11 ms",
    runtimePercentile: null,
    memory: null,
    memoryPercentile: null,
    snapshotIndex: null,
    failingCase: null,
  });
});

test("captures runtime/memory percentiles for Accepted-but-slow feedback", () => {
  const res = normalizeVerdict(
    {
      status_code: 10,
      status_msg: "Accepted",
      state: "SUCCESS",
      finished: true,
      status_runtime: "544 ms",
      runtime_percentile: 12.5,
      status_memory: "43.1 MB",
      memory_percentile: 28,
      total_correct: 50,
      total_testcases: 50,
    },
    { source: "submit" }
  );
  assert.equal(res.verdict, "Accepted");
  assert.equal(res.runtime, "544 ms");
  assert.equal(res.runtimePercentile, 12.5);
  assert.equal(res.memory, "43.1 MB");
  assert.equal(res.memoryPercentile, 28);
});

test("normalizes observed Wrong Answer payload and extracts failingCase", () => {
  const payload = {
    status_code: 11,
    lang: "cpp",
    status_runtime: "N/A",
    code_output: "-4",
    std_output: "",
    last_testcase: "[-1,2,1,-4]\n1",
    expected_output: "2",
    finished: true,
    total_correct: 18,
    total_testcases: 110,
    submission_id: 2215699847,
  };

  const res = normalizeVerdict(payload, { source: "submit", now: () => 6000 });
  assert.equal(res.verdict, "Wrong Answer");
  assert.equal(res.submissionId, "2215699847");
  assert.deepEqual(res.failingCase, {
    input: "[-1,2,1,-4]\n1",
    expectedOutput: "2",
    actualOutput: "-4",
    stdOutput: "",
    error: null,
  });
});

test("extracts runtime_error / compile_error and array outputs when present", () => {
  const rePayload = {
    status_code: 15,
    status_msg: "Runtime Error",
    state: "SUCCESS",
    last_testcase: "[1,2]",
    full_runtime_error: "AddressSanitizer: heap-buffer-overflow",
  };
  const re = normalizeVerdict(rePayload, { source: "submit", checkId: "999" });
  assert.equal(re.verdict, "Runtime Error");
  assert.equal(re.failingCase.input, "[1,2]");
  assert.equal(re.failingCase.error, "AddressSanitizer: heap-buffer-overflow");

  const runPayload = {
    status_msg: "Wrong Answer",
    finished: true,
    code_answer: ["[0,1]"],
    expected_code_answer: ["[1,0]"],
    last_testcase: "[2,7,11,15]\n9",
  };
  const run = normalizeVerdict(runPayload, { source: "run", checkId: "runcode_1" });
  assert.equal(run.source, "run");
  assert.equal(run.failingCase.actualOutput, "[0,1]");
  assert.equal(run.failingCase.expectedOutput, "[1,0]");
});

test("Run payloads with status Accepted but total_correct < total_testcases are Wrong Answer", () => {
  // Observed live (3sum-closest Run): UI showed Wrong Answer with 1/2 cases
  // passing, while the check payload reported status_code 10 / "Accepted".
  const payload = {
    status_code: 10,
    status_msg: "Accepted",
    state: "SUCCESS",
    finished: true,
    status_runtime: "0 ms",
    total_correct: 1,
    total_testcases: 2,
    last_testcase: "[-1,2,1,-4]\n1",
    code_answer: ["-4"],
    expected_code_answer: ["2"],
  };

  const res = normalizeVerdict(payload, { source: "run", checkId: "runcode_1797115423" });
  assert.equal(res.verdict, "Wrong Answer");
  assert.equal(res.statusCode, 10);
  assert.equal(res.totalCorrect, 1);
  assert.equal(res.totalTestcases, 2);
  assert.deepEqual(res.failingCase, {
    input: "[-1,2,1,-4]\n1",
    expectedOutput: "2",
    actualOutput: "-4",
    stdOutput: "",
    error: null,
  });
});

test("Accepted verdict is kept when totals are equal or absent", () => {
  const equalTotals = normalizeVerdict(
    {
      status_code: 10,
      status_msg: "Accepted",
      state: "SUCCESS",
      finished: true,
      total_correct: 2,
      total_testcases: 2,
    },
    { source: "run", checkId: "runcode_eq" }
  );
  assert.equal(equalTotals.verdict, "Accepted");
  assert.equal(equalTotals.failingCase, null);

  const noTotals = normalizeVerdict(
    { status_code: 10, status_msg: "Accepted", state: "SUCCESS", finished: true },
    { source: "run", checkId: "runcode_none" }
  );
  assert.equal(noTotals.verdict, "Accepted");
  assert.equal(noTotals.totalCorrect, null);
});
