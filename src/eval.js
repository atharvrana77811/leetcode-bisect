/**
 * M5 accuracy-gate scoring: label parsing, session eligibility, hit scoring.
 * Pure JS (no DOM, no network) so node:test covers it and scripts/eval.js stays thin.
 * Hit definition: predicted first_bad_snapshot_index exact, or within +/-1 of the label.
 */
var LC_BISECT_EVAL = (() => {
  const GATE_MIN_HITS = 10;
  const GATE_MIN_SESSIONS = 20;

  // Accepts the exported shape ({ slug: [sessions] }), a flat array, or a single session.
  function flattenSessions(data) {
    if (Array.isArray(data)) {
      return data.filter((s) => s && typeof s === "object");
    }
    if (data && typeof data === "object") {
      if (typeof data.id === "string") return [data];
      const out = [];
      for (const value of Object.values(data)) {
        if (Array.isArray(value)) {
          out.push(...value.filter((s) => s && typeof s === "object"));
        } else if (value && typeof value === "object" && typeof value.id === "string") {
          out.push(value);
        }
      }
      return out;
    }
    throw new Error("Unsupported sessions export shape: expected grouped object, array, or session.");
  }

  function normalizeLabel(value) {
    if (Number.isInteger(value) && value >= 0) {
      return { firstBadSnapshotIndex: value, holdout: false };
    }
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const idx = value.firstBadSnapshotIndex ?? value.first_bad_snapshot_index;
      // holdout is optional, but if present it must be a real boolean so
      // strings like "true" cannot silently leak holdout rows into dev.
      if (
        Object.prototype.hasOwnProperty.call(value, "holdout") &&
        typeof value.holdout !== "boolean"
      ) {
        return null;
      }
      if (Number.isInteger(idx) && idx >= 0) {
        return { firstBadSnapshotIndex: idx, holdout: value.holdout === true };
      }
    }
    return null;
  }

  /**
   * labels.json: { "<sessionId>": <index> | { firstBadSnapshotIndex, holdout? } }
   * Returns { "<sessionId>": { sessionId, firstBadSnapshotIndex, holdout } }.
   * Throws on any malformed entry so a bad label aborts before spending API calls.
   */
  function parseLabels(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new Error(
        "labels must be a JSON object mapping sessionId -> first_bad_snapshot_index."
      );
    }
    const labels = {};
    for (const [sessionId, value] of Object.entries(raw)) {
      if (!sessionId.trim()) throw new Error("labels contains an empty sessionId key.");
      const normalized = normalizeLabel(value);
      if (!normalized) {
        throw new Error(
          `Invalid label for session ${sessionId}: expected a non-negative integer ` +
            `or { firstBadSnapshotIndex, holdout? }.`
        );
      }
      labels[sessionId] = { sessionId, ...normalized };
    }
    return labels;
  }

  function findSessionById(sessions, sessionId) {
    const list = Array.isArray(sessions) ? sessions : [];
    return list.find((s) => s && s.id === sessionId) || null;
  }

  /**
   * A session counts toward the gate only if it can be fairly scored:
   * meaningful snapshots, a failing verdict, and stored problem context.
   */
  function getEligibility(session) {
    const reasons = [];
    if (!session || typeof session !== "object") {
      return { eligible: false, reasons: ["session-not-found"] };
    }
    const snapshots = Array.isArray(session.snapshots) ? session.snapshots : [];
    if (snapshots.length === 0) reasons.push("no-snapshots");
    else if (!snapshots.some((s) => s && typeof s.diff === "string" && s.diff.trim().length > 0)) {
      reasons.push("no-meaningful-snapshots");
    }
    const verdicts = Array.isArray(session.verdicts) ? session.verdicts : [];
    if (!verdicts.some((v) => v && typeof v.verdict === "string" && v.verdict !== "Accepted")) {
      reasons.push("no-failing-verdict");
    }
    if (typeof session.problemStatement !== "string" || !session.problemStatement.trim()) {
      reasons.push("missing-problem-statement");
    }
    return { eligible: reasons.length === 0, reasons };
  }

  function scorePrediction({ predictedIndex, labelIndex, validIndices = null }) {
    if (!Number.isInteger(labelIndex) || labelIndex < 0) {
      throw new TypeError("labelIndex must be a non-negative integer.");
    }
    if (predictedIndex === null || predictedIndex === undefined) {
      return { outcome: "no-prediction", validPrediction: false, hitExact: false, hitWithin1: false };
    }
    if (!Number.isInteger(predictedIndex)) {
      return { outcome: "invalid", validPrediction: false, hitExact: false, hitWithin1: false };
    }
    if (Array.isArray(validIndices) && !validIndices.includes(predictedIndex)) {
      return { outcome: "invalid", validPrediction: false, hitExact: false, hitWithin1: false };
    }
    const diff = Math.abs(predictedIndex - labelIndex);
    if (diff === 0) {
      return { outcome: "exact", validPrediction: true, hitExact: true, hitWithin1: true };
    }
    if (diff === 1) {
      return { outcome: "within-1", validPrediction: true, hitExact: false, hitWithin1: true };
    }
    return { outcome: "miss", validPrediction: true, hitExact: false, hitWithin1: false };
  }

  function resolveLabel(label) {
    if (Number.isInteger(label)) {
      return { firstBadSnapshotIndex: label, holdout: false };
    }
    if (label && typeof label === "object") {
      const normalized = normalizeLabel(label);
      if (normalized) return normalized;
    }
    throw new TypeError("label must be a non-negative integer or a normalized label object.");
  }

  function scoreSession({ session, label, prediction = null, error = null, validIndices = null }) {
    const resolved = resolveLabel(label);
    const predictedIndex =
      prediction && typeof prediction === "object"
        ? prediction.first_bad_snapshot_index ?? prediction.predictedIndex ?? null
        : null;

    let scored;
    if (typeof error === "string" && error.length > 0) {
      scored = { outcome: "error", validPrediction: false, hitExact: false, hitWithin1: false };
    } else {
      scored = scorePrediction({
        predictedIndex,
        labelIndex: resolved.firstBadSnapshotIndex,
        validIndices,
      });
    }

    return {
      sessionId: session?.id ?? label?.sessionId ?? null,
      problemSlug: session?.problemSlug ?? null,
      holdout: resolved.holdout,
      labelIndex: resolved.firstBadSnapshotIndex,
      predictedIndex: Number.isInteger(predictedIndex) ? predictedIndex : null,
      outcome: scored.outcome,
      validPrediction: scored.validPrediction,
      hitExact: scored.hitExact,
      hitWithin1: scored.hitWithin1,
      confidence:
        prediction && typeof prediction.confidence === "number" ? prediction.confidence : null,
      error: error || null,
    };
  }

  const SCORED_OUTCOMES = new Set(["exact", "within-1", "miss", "invalid", "error", "no-prediction"]);

  /**
   * No-model baselines over the same eligible labeled sessions, using the same
   * valid snapshot indices the model saw. entries: [{ labelIndex, validIndices }]
   * The tool only counts as beating chance if it beats always-first AND always-last;
   * on short timelines ±1 makes these baselines deceptively strong.
   */
  function scoreBaselines(entries) {
    const list = Array.isArray(entries) ? entries : [];
    const summarize = (pick) => {
      let eligible = 0;
      let exactHits = 0;
      let hitsWithin1 = 0;
      for (const entry of list) {
        const validIndices = entry?.validIndices;
        if (!Array.isArray(validIndices) || validIndices.length === 0) continue;
        if (!Number.isInteger(entry.labelIndex)) continue;
        eligible += 1;
        const scored = scorePrediction({
          predictedIndex: pick(validIndices),
          labelIndex: entry.labelIndex,
          validIndices,
        });
        if (scored.hitExact) exactHits += 1;
        if (scored.hitWithin1) hitsWithin1 += 1;
      }
      return { eligible, exactHits, hitsWithin1 };
    };
    return {
      alwaysFirst: summarize((validIndices) => validIndices[0]),
      alwaysLast: summarize((validIndices) => validIndices[validIndices.length - 1]),
    };
  }

  function summarizeGroup(rows) {
    const summary = {
      eligible: 0,
      exactHits: 0,
      hitsWithin1: 0,
      misses: 0,
      invalid: 0,
      errors: 0,
      noPrediction: 0,
      excluded: 0,
      missing: 0,
      dryRun: 0,
    };
    for (const row of rows) {
      if (SCORED_OUTCOMES.has(row.outcome)) summary.eligible += 1;
      if (row.outcome === "exact") summary.exactHits += 1;
      if (row.hitWithin1) summary.hitsWithin1 += 1;
      else if (row.outcome === "miss") summary.misses += 1;
      if (row.outcome === "invalid") summary.invalid += 1;
      if (row.outcome === "error") summary.errors += 1;
      if (row.outcome === "no-prediction") summary.noPrediction += 1;
      if (row.outcome === "excluded") summary.excluded += 1;
      if (row.outcome === "session-not-found") summary.missing += 1;
      if (row.outcome === "dry-run") summary.dryRun += 1;
    }
    return summary;
  }

  function summarizeRows(rows, baselines = null) {
    const list = Array.isArray(rows) ? rows : [];
    const all = summarizeGroup(list);
    const beatsBaselines = baselines
      ? all.hitsWithin1 > baselines.alwaysFirst.hitsWithin1 &&
        all.hitsWithin1 > baselines.alwaysLast.hitsWithin1
      : null;
    const gate = {
      requiredSessions: GATE_MIN_SESSIONS,
      requiredHits: GATE_MIN_HITS,
      eligible: all.eligible,
      hitsWithin1: all.hitsWithin1,
      sufficientData: all.eligible >= GATE_MIN_SESSIONS,
      beatsBaselines,
      passed:
        all.hitsWithin1 >= GATE_MIN_HITS &&
        all.eligible >= GATE_MIN_SESSIONS &&
        (baselines ? beatsBaselines : true),
    };
    return {
      totalRows: list.length,
      ...all,
      dev: summarizeGroup(list.filter((r) => r.holdout !== true)),
      holdout: summarizeGroup(list.filter((r) => r.holdout === true)),
      baselines: baselines || null,
      gate,
    };
  }

  const api = {
    GATE_MIN_HITS,
    GATE_MIN_SESSIONS,
    flattenSessions,
    parseLabels,
    findSessionById,
    getEligibility,
    scorePrediction,
    scoreSession,
    scoreBaselines,
    summarizeRows,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  return api;
})();
