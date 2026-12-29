/**
 * Normalizes LeetCode /submissions/detail/<id>/check/ JSON payloads into session verdicts.
 * Pure JS, zero DOM/Chrome dependencies, tested via node:test.
 */
var LC_BISECT_VERDICT = (() => {
  // LeetCode status_code table (used only when status_msg is blank/missing).
  const OBSERVED_STATUS_CODES = {
    10: "Accepted",
    11: "Wrong Answer",
    12: "Memory Limit Exceeded",
    13: "Output Limit Exceeded",
    14: "Time Limit Exceeded",
    15: "Runtime Error",
    16: "Internal Error",
    17: "Compile Error",
    20: "Compile Error",
    21: "Unknown Error",
  };

  function firstNonEmptyString(values) {
    for (const val of values) {
      if (typeof val === "string" && val.length > 0) return val;
    }
    return "";
  }

  function joinIfArray(val) {
    if (Array.isArray(val)) return val.join("\n");
    if (typeof val === "string") return val;
    return "";
  }

  function finitePercentile(value) {
    if (value === null || value === undefined || value === "") return null;
    const num = typeof value === "number" ? value : Number(value);
    return Number.isFinite(num) ? num : null;
  }

  function resolveVerdictName(payload) {
    if (typeof payload.status_msg === "string" && payload.status_msg.trim().length > 0) {
      return payload.status_msg.trim();
    }
    const code = payload.status_code;
    if (code !== undefined && code !== null && OBSERVED_STATUS_CODES[code]) {
      return OBSERVED_STATUS_CODES[code];
    }
    return "Unknown";
  }

  function extractFailingCase(payload) {
    const input = firstNonEmptyString([
      payload.last_testcase,
      payload.input,
      joinIfArray(payload.testcase),
    ]);
    const expectedOutput = firstNonEmptyString([
      payload.expected_output,
      joinIfArray(payload.expected_code_answer),
    ]);
    const actualOutput = firstNonEmptyString([
      payload.code_output,
      joinIfArray(payload.code_answer),
    ]);
    const stdOutput = firstNonEmptyString([
      payload.std_output,
      joinIfArray(payload.std_output_list),
    ]);
    const error = firstNonEmptyString([
      payload.full_runtime_error,
      payload.runtime_error,
      payload.full_compile_error,
      payload.compile_error,
    ]);

    return {
      input,
      expectedOutput,
      actualOutput,
      stdOutput,
      error: error || null,
    };
  }

  /**
   * Converts a completed LeetCode check JSON response into a verdict record.
   * Returns null if the check is still PENDING / STARTED.
   */
  function normalizeVerdict(payload, context = {}) {
    if (!payload || typeof payload !== "object") return null;
    if (payload.finished !== true && payload.state !== "SUCCESS") return null;

    let verdict = resolveVerdictName(payload);
    const totalCorrect = payload.total_correct ?? null;
    const totalTestcases = payload.total_testcases ?? null;
    // Verified live on Run checks: LeetCode reports status_msg "Accepted"
    // (execution finished) even when total_correct < total_testcases and the
    // UI shows Wrong Answer. Totals are authoritative over status_msg here.
    if (
      verdict === "Accepted" &&
      typeof totalCorrect === "number" &&
      typeof totalTestcases === "number" &&
      Number.isFinite(totalCorrect) &&
      Number.isFinite(totalTestcases) &&
      totalCorrect < totalTestcases
    ) {
      verdict = "Wrong Answer";
    }
    const isAccepted = verdict === "Accepted";
    const now = typeof context.now === "function" ? context.now : () => Date.now();

    return {
      verdict,
      statusCode: payload.status_code ?? null,
      source: context.source || "unknown",
      submissionId:
        payload.submission_id !== undefined && payload.submission_id !== null
          ? String(payload.submission_id)
          : context.checkId ?? null,
      language: payload.pretty_lang || payload.lang || null,
      timestamp: now(),
      totalCorrect,
      totalTestcases,
      runtime: payload.status_runtime ?? null,
      runtimePercentile: finitePercentile(payload.runtime_percentile),
      memory: payload.status_memory ?? null,
      memoryPercentile: finitePercentile(payload.memory_percentile),
      snapshotIndex: context.snapshotIndex ?? null,
      failingCase: isAccepted ? null : extractFailingCase(payload),
    };
  }

  const api = {
    normalizeVerdict,
    resolveVerdictName,
    extractFailingCase,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  return api;
})();
