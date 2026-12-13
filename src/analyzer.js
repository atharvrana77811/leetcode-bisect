/**
 * Prompt builder, Gemini REST payload helper, and strict JSON response validator.
 * Pure JS, shared between extension (content + background) and M5 evaluation harness.
 */
var LC_BISECT_ANALYZER = (() => {
  const DEFAULT_MODEL = "gemini-3.5-flash-lite";
  const DEFAULT_MAX_SNAPSHOTS = 25;
  const DEFAULT_MAX_STATEMENT_CHARS = 3000;

  const RESPONSE_JSON_SCHEMA = {
    type: "object",
    properties: {
      first_bad_snapshot_index: { type: "integer" },
      why_it_is_wrong: { type: "string" },
      what_to_do_instead: { type: "string" },
      confidence: { type: "number" },
    },
    required: [
      "first_bad_snapshot_index",
      "why_it_is_wrong",
      "what_to_do_instead",
      "confidence",
    ],
  };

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

  function formatFailingVerdict(verdict) {
    if (!verdict) return "No failing verdict recorded.";
    const fc = verdict.failingCase || {};
    const lines = [
      `Verdict: ${verdict.verdict} (source: ${verdict.source || "unknown"})`,
    ];
    if (verdict.totalCorrect !== null && verdict.totalTestcases !== null) {
      lines.push(`Testcases passed: ${verdict.totalCorrect}/${verdict.totalTestcases}`);
    }
    if (verdict.snapshotIndex !== null && verdict.snapshotIndex !== undefined) {
      lines.push(`Submitted at snapshot index: ${verdict.snapshotIndex}`);
    }
    if (fc.input) lines.push(`Failing input:\n${fc.input}`);
    if (fc.expectedOutput) lines.push(`Expected output:\n${fc.expectedOutput}`);
    if (fc.actualOutput) lines.push(`Actual output:\n${fc.actualOutput}`);
    if (fc.stdOutput) lines.push(`Stdout:\n${fc.stdOutput}`);
    if (fc.error) lines.push(`Error:\n${fc.error}`);
    return lines.join("\n\n");
  }

  function buildAnalysisPrompt({
    title,
    statement,
    session,
    failingVerdict,
    maxSnapshots = DEFAULT_MAX_SNAPSHOTS,
    maxStatementChars = DEFAULT_MAX_STATEMENT_CHARS,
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
    const timelineSnapshots =
      verdictCutoff === null
        ? session?.snapshots
        : (Array.isArray(session?.snapshots) ? session.snapshots : []).filter(
            (s) => s && typeof s.index === "number" && s.index <= verdictCutoff
          );
    const selectedSnapshots = selectMeaningfulSnapshots(timelineSnapshots, maxSnapshots);
    const omittedSnapshotCount =
      meaningfulSnapshots(timelineSnapshots).length - selectedSnapshots.length;
    const trimmedStatement = (statement || "").trim().slice(0, maxStatementChars);

    const timelineText =
      selectedSnapshots.length > 0
        ? selectedSnapshots
            .map(
              (s) =>
                `### Snapshot #${s.index} (+${s.linesAdded ?? 0}/-${s.linesRemoved ?? 0})\n\`\`\`diff\n${s.diff}\n\`\`\``
            )
            .join("\n\n")
        : "(No edit snapshots recorded after initial code.)";

    const promptText = [
      "You are performing git-bisect on a programmer's edit history while solving a LeetCode problem.",
      "Your goal is NOT merely to describe the bug in the final code, but to identify the FIRST snapshot index in the timeline that introduced the bug causing the failing verdict.",
      "If multiple edits happened, pinpoint the earliest snapshot where the faulty logic or mistake first appeared.",
      "",
      `## Problem: ${title || session?.problemSlug || "Unknown"}`,
      trimmedStatement || "(Problem statement unavailable.)",
      "",
      `## Initial Code (${session?.language || "unknown"})`,
      "```",
      session?.initialCode || "",
      "```",
      "",
      "## Edit Timeline (Chronological Diffs)",
      timelineText,
      ...(omittedSnapshotCount > 0
        ? [
            `(Note: ${omittedSnapshotCount} middle snapshot(s) omitted to fit context; snapshot numbers below are real indices, so gaps are expected.)`,
          ]
        : []),
      "",
      "## Failing Submission / Run",
      formatFailingVerdict(failingVerdict),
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
      "## Output Format",
      "Return strict JSON matching this exact shape:",
      "{",
      '  "first_bad_snapshot_index": <integer snapshot index from the timeline above>,',
      '  "why_it_is_wrong": "<concise explanation of what went wrong at that edit and how it caused the failure>",',
      '  "what_to_do_instead": "<specific fix or reasoning change to apply instead>",',
      '  "confidence": <number between 0.0 and 1.0>',
      "}",
    ].join("\n");

    return {
      promptText,
      validIndices: selectedSnapshots.map((s) => s.index),
    };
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
    if (
      idx !== -1 &&
      Array.isArray(validIndices) &&
      validIndices.length > 0 &&
      !validIndices.includes(idx)
    ) {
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

    return {
      ok: true,
      result: {
        first_bad_snapshot_index: idx,
        why_it_is_wrong: parsed.why_it_is_wrong.trim(),
        what_to_do_instead: parsed.what_to_do_instead.trim(),
        confidence: conf,
      },
    };
  }

  const api = {
    DEFAULT_MODEL,
    DEFAULT_MAX_SNAPSHOTS,
    RESPONSE_JSON_SCHEMA,
    meaningfulSnapshots,
    selectMeaningfulSnapshots,
    findLatestFailingVerdict,
    buildAnalysisPrompt,
    buildGeminiRequestBody,
    parseAndValidateAnalysis,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  return api;
})();
