/**
 * Normalizes LeetCode /submissions/detail/<id>/check/ JSON payloads into session verdicts.
 * Pure JS, zero DOM/Chrome dependencies, tested via node:test.
 */
var LC_BISECT_VERDICT = (() => {
  const OBSERVED_STATUS_CODES = {
    10: "Accepted",
    11: "Wrong Answer",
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

    const verdict = resolveVerdictName(payload);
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
      totalCorrect: payload.total_correct ?? null,
      totalTestcases: payload.total_testcases ?? null,
      runtime: payload.status_runtime ?? null,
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
