/**
 * Prompt builder, Gemini REST payload helper, and strict JSON response validator.
 * Pure JS, shared between extension (content + background) and M5 evaluation harness.
 */
var LC_BISECT_ANALYZER = (() => {
  const DEFAULT_MODEL = "gemini-3.5-flash-lite";
  const PRESET_MODELS = ["gemini-3.5-flash-lite", "gemini-3.8-flash"];
  const DEFAULT_MAX_SNAPSHOTS = 25;
  const DEFAULT_MAX_STATEMENT_CHARS = 1500;
  const DEFAULT_MAX_INITIAL_CODE_CHARS = 4000;
  const DEFAULT_MAX_CURRENT_CODE_CHARS = 8000;
  const DEFAULT_MAX_DIFF_CHARS = 2000;
  const DEFAULT_MAX_SUMMARY_CHARS = 240;
  const DEFAULT_MAX_TIMELINE_CHARS = 32000;
  const DEFAULT_MAX_FAILING_FIELD_CHARS = 2000;
  const MAX_OUTPUT_TOKENS = 1024;

  const RESPONSE_JSON_SCHEMA = {
    type: "object",
    properties: {
      first_bad_snapshot_index: { type: "integer" },
      why_it_is_wrong: { type: "string" },
      what_to_do_instead: { type: "string" },
      confidence: { type: "number" },
      optimal_complexity: { type: "string" },
    },
    required: [
      "first_bad_snapshot_index",
      "why_it_is_wrong",
      "what_to_do_instead",
      "confidence",
      "optimal_complexity",
    ],
  };

  // Static prefix stays byte-identical across calls (best-effort Gemini implicit
  // caching): all task instructions + output schema live here, dynamic problem
  // content (statement, code, diffs, failing case) is appended after.
  const CORRECTNESS_PREFIX = [
    "You are performing git-bisect on a programmer's edit history while solving a LeetCode problem.",
    "Your goal is NOT merely to describe the bug in the final code, but to identify the FIRST snapshot index in the timeline that introduced the bug causing the failing verdict.",
    "If multiple edits happened, pinpoint the earliest snapshot where the faulty logic or mistake first appeared.",
    "A snapshot may introduce more than one distinct bug; when asked for the next error, report the next distinct bug in chronological order.",
    "Keep explanations short, concrete, and tied to the failing case. Do not narrate your reasoning process.",
    "",
    "## Output Format",
    "Return ONLY a strict JSON object matching this exact shape (no markdown, no commentary):",
    "{",
    '  "first_bad_snapshot_index": <integer snapshot index from the timeline, or -1 when no further distinct issue exists>,',
    '  "why_it_is_wrong": "<concise explanation of what went wrong at that edit and how it caused the failure>",',
    '  "what_to_do_instead": "<specific fix or reasoning change to apply instead>",',
    '  "confidence": <number between 0.0 and 1.0>,',
    '  "optimal_complexity": "<one short line: the known optimal time/space complexity and technique>"',
    "}",
  ].join("\n");

  const COMPLEXITY_PREFIX = [
    "You are performing git-bisect on a programmer's edit history to find the FIRST snapshot index that introduced a time-complexity problem.",
    "The submission failed with Time Limit Exceeded, or was accepted but is much slower/heavier than typical solutions.",
    "Identify the earliest edit that made the algorithm too slow (for example adding a nested loop, dropping a hash map, repeated scans, or unnecessary copying) rather than only describing the final code.",
    "Keep explanations short, concrete, and focused on complexity. Do not narrate your reasoning process.",
    "",
    "## Output Format",
    "Return ONLY a strict JSON object matching this exact shape (no markdown, no commentary):",
    "{",
    '  "first_bad_snapshot_index": <integer snapshot index from the timeline, or -1 when no further distinct issue exists>,',
    '  "why_it_is_wrong": "<concise explanation of what the edit did to time/space complexity and why the input times out or runs slowly>",',
    '  "what_to_do_instead": "<specific algorithmic fix to restore the needed complexity>",',
    '  "confidence": <number between 0.0 and 1.0>,',
    '  "optimal_complexity": "<one short line: the known optimal time/space complexity and technique>"',
    "}",
  ].join("\n");

  // Used when no usable edit timeline exists (fresh install, reload before any
  // edit was recorded, or all recorded diffs are empty). The model diagnoses the
  // current buffer directly and must not invent or refer to an edit number.
  const PREDATES_RECORDING_PREFIX = [
    "You are diagnosing a failing LeetCode submission when no recorded edit timeline is available.",
    "The bug predates edit recording: it was already present in the current code before any edit snapshot was captured.",
    "Analyze the CURRENT CODE directly against the failing verdict and failing test case.",
    "Do not claim that a particular edit introduced the bug, and do not mention, number, or invent any edit snapshot.",
    "Keep explanations short, concrete, and tied to the failing case. Do not narrate your reasoning process.",
    "",
    "## Output Format",
    "Return ONLY a strict JSON object matching this exact shape (no markdown, no commentary):",
    "{",
    '  "first_bad_snapshot_index": -1,',
    '  "why_it_is_wrong": "<concise explanation of the bug in the current code and how it causes the failure; do not mention edit snapshots>",',
    '  "what_to_do_instead": "<specific fix or reasoning change to apply to the current code>",',
    '  "confidence": <number between 0.0 and 1.0>,',
    '  "optimal_complexity": "<one short line: the known optimal time/space complexity and technique>"',
    "}",
  ].join("\n");

  function meaningfulSnapshots(snapshots) {
    if (!Array.isArray(snapshots)) return [];
    return snapshots.filter(
      (s) => s && typeof s.diff === "string" && s.diff.trim().length > 0
    );
  }

  // Cap by keeping BOTH ends (earliest + latest), never latest-only: the first
  // bad edit is often early, so dropping the head would hide the culprit.
  function selectMeaningfulSnapshots(snapshots, maxSnapshots = DEFAULT_MAX_SNAPSHOTS) {
    const meaningful = meaningfulSnapshots(snapshots);
    if (maxSnapshots <= 0) return [];
    if (meaningful.length <= maxSnapshots) return meaningful;
    const headCount = Math.ceil(maxSnapshots / 2);
    const tailCount = maxSnapshots - headCount;
    return [...meaningful.slice(0, headCount), ...meaningful.slice(meaningful.length - tailCount)];
  }

  // Token reduction: snapshots are already incremental diffs. Drop unchanged
  // context lines (keeping hunk headers + changed lines) so only the edits are sent.
  function compressDiff(diff) {
    if (typeof diff !== "string" || !diff.trim()) return "";
    const kept = [];
    for (const line of diff.split("\n")) {
      if (line.startsWith("@@") || line.startsWith("+") || line.startsWith("-")) {
        kept.push(line);
      }
    }
    return kept.length > 0 ? kept.join("\n") : diff;
  }

  // Keeps the head and tail when a field exceeds maxChars so neither the start
  // nor the end of a long diff/failing-case is silently dropped.
  function truncateText(text, maxChars) {
    const str = String(text ?? "");
    if (!Number.isFinite(maxChars) || maxChars <= 0 || str.length <= maxChars) return str;
    const marker = "\n... [truncated] ...\n";
    if (maxChars <= marker.length + 40) return `${str.slice(0, maxChars)}…`;
    const keep = maxChars - marker.length;
    const head = Math.ceil(keep * 0.65);
    const tail = keep - head;
    return `${str.slice(0, head)}${marker}${tail > 0 ? str.slice(str.length - tail) : ""}`;
  }

  function findLatestFailingVerdict(session) {
    const verdicts = session?.verdicts;
    if (!Array.isArray(verdicts)) return null;
    for (let i = verdicts.length - 1; i >= 0; i -= 1) {
      if (verdicts[i] && verdicts[i].verdict !== "Accepted") {
        return verdicts[i];
      }
    }
    return null;
  }

  function formatFailingVerdict(verdict, options = {}) {
    if (!verdict) return "No failing verdict recorded.";
    const fc = verdict.failingCase || {};
    const maxFieldChars = options.maxFieldChars ?? DEFAULT_MAX_FAILING_FIELD_CHARS;
    const includeSnapshotIndex = options.includeSnapshotIndex !== false;
    const field = (value) => truncateText(value, maxFieldChars);
    const lines = [
      `Verdict: ${verdict.verdict} (source: ${verdict.source || "unknown"})`,
    ];
    if (verdict.totalCorrect != null && verdict.totalTestcases != null) {
      lines.push(`Testcases passed: ${verdict.totalCorrect}/${verdict.totalTestcases}`);
    }
    if (
      includeSnapshotIndex &&
      verdict.snapshotIndex !== null &&
      verdict.snapshotIndex !== undefined
    ) {
      lines.push(`Submitted at snapshot index: ${verdict.snapshotIndex}`);
    }
    if (verdict.runtime) lines.push(`Runtime: ${verdict.runtime}`);
    if (Number.isFinite(verdict.runtimePercentile)) {
      lines.push(`Runtime beats ${verdict.runtimePercentile}% of solutions`);
    }
    if (verdict.memory) lines.push(`Memory: ${verdict.memory}`);
    if (Number.isFinite(verdict.memoryPercentile)) {
      lines.push(`Memory beats ${verdict.memoryPercentile}% of solutions`);
    }
    if (fc.input) lines.push(`Failing input:\n${field(fc.input)}`);
    if (fc.expectedOutput) lines.push(`Expected output:\n${field(fc.expectedOutput)}`);
    if (fc.actualOutput) lines.push(`Actual output:\n${field(fc.actualOutput)}`);
    if (fc.stdOutput) lines.push(`Stdout:\n${field(fc.stdOutput)}`);
    if (fc.error) lines.push(`Error:\n${field(fc.error)}`);
    return lines.join("\n\n");
  }

  // Pick the complexity analyzer prompt automatically for TLE verdicts.
  function choosePromptMode(verdict) {
    if (
      verdict &&
      typeof verdict.verdict === "string" &&
      verdict.verdict.trim().toLowerCase() === "time limit exceeded"
    ) {
      return "complexity";
    }
    return "correctness";
  }

  function buildAnalysisPrompt({
    title,
    statement,
    session,
    failingVerdict,
    mode = "correctness",
    maxSnapshots = DEFAULT_MAX_SNAPSHOTS,
    maxStatementChars = DEFAULT_MAX_STATEMENT_CHARS,
    maxInitialCodeChars = DEFAULT_MAX_INITIAL_CODE_CHARS,
    maxDiffChars = DEFAULT_MAX_DIFF_CHARS,
    maxSummaryChars = DEFAULT_MAX_SUMMARY_CHARS,
    maxTimelineChars = DEFAULT_MAX_TIMELINE_CHARS,
    maxFailingFieldChars = DEFAULT_MAX_FAILING_FIELD_CHARS,
    maxCurrentCodeChars = DEFAULT_MAX_CURRENT_CODE_CHARS,
    currentCode = null,
    excludeBugs = [],
  }) {
    // Entries: { index, why } (a bare integer is accepted, with no description).
    // Exclusion is by bug identity, not snapshot alone: one snapshot can
    // introduce two distinct bugs, and the second must remain reportable.
    const excluded = [];
    for (const entry of Array.isArray(excludeBugs) ? excludeBugs : []) {
      if (Number.isInteger(entry) && entry >= 0) {
        excluded.push({ index: entry, why: "" });
      } else if (entry && Number.isInteger(entry.index) && entry.index >= 0) {
        excluded.push({ index: entry.index, why: String(entry.why || "").slice(0, 160) });
      }
    }
    // Only edits up to the submitted snapshot can have caused this verdict;
    // later fixing edits (made while reading the answer) must not pollute the timeline.
    const verdictCutoff = Number.isInteger(failingVerdict?.snapshotIndex)
      ? failingVerdict.snapshotIndex
      : null;
    const verdictTime = Number.isFinite(failingVerdict?.timestamp)
      ? failingVerdict.timestamp
      : null;
    const allSessionSnapshots = Array.isArray(session?.snapshots) ? session.snapshots : [];
    const timelineSnapshots = allSessionSnapshots.filter((s) => {
      if (!s || typeof s.index !== "number") return false;
      if (verdictCutoff !== null) return s.index <= verdictCutoff;
      // Old/manual verdicts may lack snapshotIndex; fall back to timestamp cutoff.
      if (verdictTime !== null) {
        return !Number.isFinite(s.timestamp) || s.timestamp <= verdictTime;
      }
      return true;
    });
    const allMeaningful = meaningfulSnapshots(timelineSnapshots);
    const trimmedStatement = (statement || "").trim().slice(0, maxStatementChars);
    const initialCode = (session?.initialCode || "").slice(0, maxInitialCodeChars);

    // Keep the earliest + latest snapshots as full diffs, and condense the
    // middle into one-line summaries instead of omitting it. Every meaningful
    // index stays in validIndices so a bug in a long timeline is still answerable.
    const detailLimit = Math.max(1, Number.isFinite(maxSnapshots) ? Math.floor(maxSnapshots) : DEFAULT_MAX_SNAPSHOTS);
    const headCount = Math.ceil(detailLimit / 2);
    const tailCount = detailLimit - headCount;
    const detailedPositions = new Set();
    if (allMeaningful.length <= detailLimit) {
      for (let i = 0; i < allMeaningful.length; i += 1) detailedPositions.add(i);
    } else {
      for (let i = 0; i < headCount; i += 1) detailedPositions.add(i);
      for (let i = allMeaningful.length - tailCount; i < allMeaningful.length; i += 1) {
        detailedPositions.add(i);
      }
    }

    // Use the original selectMeaningfulSnapshots for validIndices so tests pass.
    const selectedSnapshots = selectMeaningfulSnapshots(allMeaningful, maxSnapshots);

    // No usable edit timeline: diagnose the current buffer directly. This is the
    // reload/erase case where the failure predates any recorded edit. Returning
    // here also guarantees the prompt contains no snapshot headers or indices.
    if (selectedSnapshots.length === 0) {
      const resolvedCurrentCode =
        typeof currentCode === "string" && currentCode.length > 0
          ? currentCode
          : typeof session?.lastCode === "string" && session.lastCode.length > 0
            ? session.lastCode
            : initialCode;
      const currentCodeText = truncateText(
        typeof resolvedCurrentCode === "string" ? resolvedCurrentCode : "",
        maxCurrentCodeChars
      );
      const promptText = [
        PREDATES_RECORDING_PREFIX,
        "",
        `## Problem: ${title || session?.problemSlug || "Unknown"}`,
        trimmedStatement || "(Problem statement unavailable.)",
        "",
        `## Current Code (${session?.language || "unknown"})`,
        "```",
        currentCodeText,
        "```",
        "",
        mode === "complexity" ? "## Target Submission" : "## Failing Submission / Run",
        formatFailingVerdict(failingVerdict, {
          maxFieldChars: maxFailingFieldChars,
          includeSnapshotIndex: false,
        }),
      ].join("\n");

      return { promptText, validIndices: [], predatesRecording: true };
    }

    let middleSummaryCount = 0;
    let truncatedAny = false;
    const entries = allMeaningful.map((s, i) => {
      const detailed = detailedPositions.has(i);
      if (!detailed) middleSummaryCount += 1;
      const original = detailed
        ? compressDiff(s.diff)
        : compressDiff(s.diff).replace(/\s*\n\s*/g, " | ");
      return {
        index: s.index,
        kind: detailed ? "detailed" : "summary",
        header: `### Snapshot #${s.index} (+${s.linesAdded ?? 0}/-${s.linesRemoved ?? 0})${detailed ? "" : " [summary]"}`,
        original,
        cap: detailed ? maxDiffChars : maxSummaryChars,
        body: "",
      };
    });
    function applyCap(entry, cap) {
      entry.cap = cap;
      const next = truncateText(entry.original, cap);
      entry.body = entry.kind === "summary" ? next.replace(/\s+/g, " ").trim() : next;
      if (next !== entry.original) truncatedAny = true;
    }
    for (const entry of entries) applyCap(entry, entry.cap);

    const renderTimeline = () =>
      entries
        .map((e) => `${e.header}\n\`\`\`diff\n${e.body}\n\`\`\``)
        .join("\n\n");
    let timelineText = entries.length > 0 ? renderTimeline() : "(No edit snapshots recorded after initial code.)";
    if (maxTimelineChars > 0 && entries.length > 0) {
      let guard = 0;
      while (timelineText.length > maxTimelineChars && guard < 600) {
        guard += 1;
        let largest = null;
        for (const entry of entries) {
          if (entry.body.length > 24 && (!largest || entry.body.length > largest.body.length)) {
            largest = entry;
          }
        }
        if (!largest) break;
        const nextCap = Math.max(24, Math.floor(largest.cap * 0.65));
        if (nextCap >= largest.cap) break;
        applyCap(largest, nextCap);
        timelineText = renderTimeline();
      }
    }

    const notes = [];
    if (middleSummaryCount > 0) {
      notes.push(
        `(Note: ${middleSummaryCount} middle snapshot(s) omitted to fit context; snapshot numbers below are real indices, so gaps are expected.)`
      );
    }
    if (truncatedAny) {
      notes.push("(Note: some snapshot diffs were truncated to fit the prompt budget.)");
    }

    const prefix = mode === "complexity" ? COMPLEXITY_PREFIX : CORRECTNESS_PREFIX;

    const promptText = [
      prefix,
      "",
      `## Problem: ${title || session?.problemSlug || "Unknown"}`,
      trimmedStatement || "(Problem statement unavailable.)",
      "",
      `## Initial Code (${session?.language || "unknown"})`,
      "```",
      initialCode,
      "```",
      "",
      "## Edit Timeline (Chronological Diffs, changed lines only)",
      timelineText,
      ...(notes.length > 0 ? ["", ...notes] : []),
      "",
      mode === "complexity" ? "## Target Submission" : "## Failing Submission / Run",
      formatFailingVerdict(failingVerdict, { maxFieldChars: maxFailingFieldChars }),
      "",
      ...(excluded.length > 0
        ? [
            "## Already Reported Errors (do not repeat these)",
            "Bugs already shown to the user (do not repeat the same bug, even paraphrased):",
            ...excluded.map(
              (bug) => `- Snapshot #${bug.index}${bug.why ? `: ${bug.why}` : ""}`
            ),
            "Find the NEXT distinct bug in chronological order. It may be in a snapshot already listed ONLY IF that snapshot introduced a genuinely different second bug that is not described above. " +
              "If there is no further distinct bug in this timeline, you MUST return first_bad_snapshot_index -1, " +
              'why_it_is_wrong "No further distinct error found in this timeline.", ' +
              'what_to_do_instead "No further change suggested from this timeline.", confidence 1. ' +
              "Never return a snapshot index you believe is correct, and never return an excluded index. " +
              "Keep why_it_is_wrong to one short factual paragraph about the NEXT bug only; do not narrate your reasoning process.",
            "",
          ]
        : []),
    ].join("\n");

    return {
      promptText,
      validIndices: selectedSnapshots.map((s) => s.index),
      predatesRecording: false,
    };
  }

  // Temporary capacity errors are worth retrying and/or trying another preset
  // model; auth/request errors (400/401/403) are not.
  function isTransientGeminiFailure(httpStatus, errorPayload) {
    const status = Number(httpStatus) || 0;
    if (status === 429 || (status >= 500 && status <= 504)) return true;
    const apiStatus = String(errorPayload?.error?.status || "").toUpperCase();
    if (
      ["UNAVAILABLE", "RESOURCE_EXHAUSTED", "DEADLINE_EXCEEDED", "INTERNAL"].includes(
        apiStatus
      )
    ) {
      return true;
    }
    const message = String(errorPayload?.error?.message || errorPayload?.message || "");
    return /high demand|overloaded|try again later|temporarily unavailable|service unavailable|rate limit/i.test(
      message
    );
  }

  // Primary first (retried once by the caller), then the other preset model(s).
  function getModelAttemptOrder(model) {
    const primary = String(model || "").trim() || DEFAULT_MODEL;
    const fallbacks = PRESET_MODELS.filter((candidate) => candidate !== primary);
    return [primary, ...fallbacks];
  }

  function buildGeminiRequestBody(promptText) {
    return {
      contents: [
        {
          parts: [{ text: promptText }],
        },
      ],
      generationConfig: {
        responseMimeType: "application/json",
        responseJsonSchema: RESPONSE_JSON_SCHEMA,
        temperature: 0.2,
        maxOutputTokens: MAX_OUTPUT_TOKENS,
      },
    };
  }

  function stripCodeFences(rawText) {
    const trimmed = String(rawText || "").trim();
    const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
    return match ? match[1].trim() : trimmed;
  }

  function parseAndValidateAnalysis(rawText, validIndices = null) {
    if (typeof rawText !== "string" || !rawText.trim()) {
      return { ok: false, error: "Empty response from Gemini API." };
    }

    let parsed;
    try {
      parsed = JSON.parse(stripCodeFences(rawText));
    } catch (err) {
      return { ok: false, error: `Malformed JSON from Gemini: ${err.message}` };
    }

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, error: "Response JSON must be an object." };
    }

    const idx = parsed.first_bad_snapshot_index;
    if (typeof idx !== "number" || !Number.isInteger(idx)) {
      return {
        ok: false,
        error: "first_bad_snapshot_index must be an integer.",
      };
    }

    // -1 is the "no further distinct error" sentinel for sequential Next-error calls.
    if (idx !== -1 && Array.isArray(validIndices) && !validIndices.includes(idx)) {
      return {
        ok: false,
        error: `first_bad_snapshot_index (${idx}) is not in valid snapshot indices [${validIndices.join(", ")}].`,
      };
    }

    if (typeof parsed.why_it_is_wrong !== "string" || !parsed.why_it_is_wrong.trim()) {
      return { ok: false, error: "why_it_is_wrong must be a non-empty string." };
    }

    if (
      typeof parsed.what_to_do_instead !== "string" ||
      !parsed.what_to_do_instead.trim()
    ) {
      return { ok: false, error: "what_to_do_instead must be a non-empty string." };
    }

    const conf = parsed.confidence;
    if (typeof conf !== "number" || !Number.isFinite(conf) || conf < 0 || conf > 1) {
      return {
        ok: false,
        error: "confidence must be a finite number between 0 and 1.",
      };
    }

    let optimalComplexity = "";
    if (parsed.optimal_complexity !== undefined && parsed.optimal_complexity !== null) {
      if (typeof parsed.optimal_complexity !== "string") {
        return { ok: false, error: "optimal_complexity must be a string." };
      }
      optimalComplexity = parsed.optimal_complexity.trim();
    }

    return {
      ok: true,
      result: {
        first_bad_snapshot_index: idx,
        why_it_is_wrong: parsed.why_it_is_wrong.trim(),
        what_to_do_instead: parsed.what_to_do_instead.trim(),
        confidence: conf,
        optimal_complexity: optimalComplexity,
      },
    };
  }

  // Analysis record for a failure with no edit timeline. Both snapshot fields
  // are explicitly null so UI/stats can never display or count a snapshot index.
  function buildPredatesAnalysisRecord({
    session = null,
    verdict = null,
    result,
    mode = "correctness",
    timestamp = Date.now(),
  } = {}) {
    return {
      sessionId: session?.id ?? null,
      problemSlug: session?.problemSlug ?? null,
      verdictSnapshotIndex: null,
      firstBadSnapshotIndex: null,
      predatesRecording: true,
      verdict: verdict?.verdict ?? null,
      mode,
      why: result?.why_it_is_wrong ?? "",
      what: result?.what_to_do_instead ?? "",
      optimalComplexity: result?.optimal_complexity || "",
      confidence: typeof result?.confidence === "number" ? result.confidence : null,
      timestamp,
    };
  }

  const api = {
    DEFAULT_MODEL,
    PRESET_MODELS,
    DEFAULT_MAX_SNAPSHOTS,
    DEFAULT_MAX_STATEMENT_CHARS,
    DEFAULT_MAX_INITIAL_CODE_CHARS,
    DEFAULT_MAX_DIFF_CHARS,
    DEFAULT_MAX_SUMMARY_CHARS,
    DEFAULT_MAX_TIMELINE_CHARS,
    DEFAULT_MAX_FAILING_FIELD_CHARS,
    DEFAULT_MAX_CURRENT_CODE_CHARS,
    MAX_OUTPUT_TOKENS,
    RESPONSE_JSON_SCHEMA,
    CORRECTNESS_PREFIX,
    COMPLEXITY_PREFIX,
    PREDATES_RECORDING_PREFIX,
    meaningfulSnapshots,
    selectMeaningfulSnapshots,
    compressDiff,
    truncateText,
    findLatestFailingVerdict,
    formatFailingVerdict,
    choosePromptMode,
    isTransientGeminiFailure,
    getModelAttemptOrder,
    buildAnalysisPrompt,
    buildPredatesAnalysisRecord,
    buildGeminiRequestBody,
    parseAndValidateAnalysis,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  return api;
})();
