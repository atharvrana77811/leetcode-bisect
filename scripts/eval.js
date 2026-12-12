/**
 * M5 accuracy-gate CLI (Node, no deps).
 *
 * Usage:
 *   node scripts/eval.js --sessions <export.json> --labels <labels.json> [--out eval-results.json]
 *                        [--model <id>] [--limit N] [--dry-run]
 *
 * --dry-run builds prompts and checks eligibility/labels without calling Gemini
 * (no API key needed). Live runs read GEMINI_API_KEY from the environment.
 * Labels must be hand-written BEFORE running (see TESTING.md M5).
 */
const fs = require("node:fs");
const ANALYZER = require("../src/analyzer.js");
const EVAL = require("../src/eval.js");

const GEMINI_URL = (model) =>
  `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

function parseArgs(argv) {
  const args = {
    sessions: "sessions.json",
    labels: "labels.json",
    out: "eval-results.json",
    model: process.env.GEMINI_MODEL || ANALYZER.DEFAULT_MODEL,
    limit: null,
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${flag}.`);
      i += 1;
      return argv[i];
    };
    switch (flag) {
      case "--sessions":
        args.sessions = next();
        break;
      case "--labels":
        args.labels = next();
        break;
      case "--out":
        args.out = next();
        break;
      case "--model":
        args.model = next();
        break;
      case "--limit": {
        const n = Number(next());
        if (!Number.isInteger(n) || n <= 0) throw new Error("--limit must be a positive integer.");
        args.limit = n;
        break;
      }
      case "--dry-run":
        args.dryRun = true;
        break;
      default:
        throw new Error(`Unknown argument: ${flag}`);
    }
  }
  return args;
}

async function callGemini({ promptText, validIndices, apiKey, model, fetchFn }) {
  const response = await fetchFn(GEMINI_URL(model), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify(ANALYZER.buildGeminiRequestBody(promptText)),
  });
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const detail = payload?.error?.message || response.statusText || "unknown error";
    return { result: null, error: `Gemini HTTP ${response.status}: ${detail}` };
  }
  const text = (payload?.candidates?.[0]?.content?.parts || [])
    .map((part) => (typeof part?.text === "string" ? part.text : ""))
    .join("");
  const parsed = ANALYZER.parseAndValidateAnalysis(text, validIndices);
  if (!parsed.ok) return { result: null, error: parsed.error };
  return { result: parsed.result, error: null };
}

/**
 * Core runner, injectable fetchFn for node:test. Returns { rows, summary }.
 * Row order follows labels.json entry order (collection order by convention).
 */
async function runEval({
  sessionsData,
  labelsData,
  apiKey = null,
  model = ANALYZER.DEFAULT_MODEL,
  dryRun = false,
  limit = null,
  fetchFn = globalThis.fetch,
}) {
  const sessions = EVAL.flattenSessions(sessionsData);
  const labels = EVAL.parseLabels(labelsData);
  const entries = Object.values(labels).slice(0, limit ?? undefined);

  if (!dryRun && (typeof fetchFn !== "function" || !apiKey)) {
    throw new Error("Live eval requires GEMINI_API_KEY env var and global fetch (Node 18+).");
  }

  const rows = [];
  const baselineEntries = [];
  for (const label of entries) {
    const session = EVAL.findSessionById(sessions, label.sessionId);
    if (!session) {
      rows.push({
        sessionId: label.sessionId,
        problemSlug: null,
        holdout: label.holdout,
        labelIndex: label.firstBadSnapshotIndex,
        predictedIndex: null,
        outcome: "session-not-found",
        validPrediction: false,
        hitExact: false,
        hitWithin1: false,
        confidence: null,
        error: "Labeled sessionId not present in sessions export.",
      });
      continue;
    }

    const { eligible, reasons } = EVAL.getEligibility(session);
    if (!eligible) {
      rows.push({
        sessionId: session.id,
        problemSlug: session.problemSlug ?? null,
        holdout: label.holdout,
        labelIndex: label.firstBadSnapshotIndex,
        predictedIndex: null,
        outcome: "excluded",
        validPrediction: false,
        hitExact: false,
        hitWithin1: false,
        confidence: null,
        error: null,
        exclusionReasons: reasons,
      });
      continue;
    }

    const failingVerdict = ANALYZER.findLatestFailingVerdict(session);
    const { promptText, validIndices } = ANALYZER.buildAnalysisPrompt({
      title: session.problemTitle || session.problemSlug,
      statement: session.problemStatement || "",
      session,
      failingVerdict,
    });
    baselineEntries.push({ labelIndex: label.firstBadSnapshotIndex, validIndices });

    if (dryRun) {
      rows.push({
        sessionId: session.id,
        problemSlug: session.problemSlug ?? null,
        holdout: label.holdout,
        labelIndex: label.firstBadSnapshotIndex,
        predictedIndex: null,
        outcome: "dry-run",
        validPrediction: false,
        hitExact: false,
        hitWithin1: false,
        confidence: null,
        error: null,
        promptChars: promptText.length,
        validIndices,
      });
      continue;
    }

    if (validIndices.length === 0) {
      rows.push(
        EVAL.scoreSession({
          session,
          label,
          error: "No valid snapshot indices in analysis prompt.",
          validIndices,
        })
      );
      continue;
    }

    try {
      const { result, error } = await callGemini({
        promptText,
        validIndices,
        apiKey,
        model,
        fetchFn,
      });
      rows.push(
        EVAL.scoreSession({ session, label, prediction: result, error, validIndices })
      );
    } catch (err) {
      rows.push(EVAL.scoreSession({ session, label, error: err.message, validIndices }));
    }
  }

  const baselines = EVAL.scoreBaselines(baselineEntries);
  return { rows, summary: EVAL.summarizeRows(rows, baselines) };
}

function formatSummary(summary, dryRun) {
  const lines = [
    `rows=${summary.totalRows} eligible=${summary.eligible} excluded=${summary.excluded} ` +
      `missing=${summary.missing} errors=${summary.errors} invalid=${summary.invalid}`,
    `exact=${summary.exactHits} hitsWithin1=${summary.hitsWithin1} ` +
      `(dev hits=${summary.dev.hitsWithin1}/${summary.dev.eligible}, ` +
      `holdout hits=${summary.holdout.hitsWithin1}/${summary.holdout.eligible})`,
    ...(summary.baselines
      ? [
          `baselines (no model): alwaysFirst=${summary.baselines.alwaysFirst.hitsWithin1}/${summary.baselines.alwaysFirst.eligible} ` +
            `alwaysLast=${summary.baselines.alwaysLast.hitsWithin1}/${summary.baselines.alwaysLast.eligible} hitsWithin1`,
        ]
      : []),
    `gate: ${summary.gate.hitsWithin1}/${summary.gate.requiredHits} hits required, ` +
      `${summary.gate.eligible}/${summary.gate.requiredSessions} eligible sessions` +
      `${summary.gate.beatsBaselines === null ? "" : `, beatsBaselines=${summary.gate.beatsBaselines}`} -> ` +
      (dryRun
        ? "dry-run (not scored)"
        : summary.gate.passed
          ? "PASS"
          : summary.gate.sufficientData
            ? "FAIL"
            : "INSUFFICIENT DATA"),
  ];
  return lines.join("\n");
}

async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const sessionsData = JSON.parse(fs.readFileSync(args.sessions, "utf8"));
  const labelsData = JSON.parse(fs.readFileSync(args.labels, "utf8"));
  const { rows, summary } = await runEval({
    sessionsData,
    labelsData,
    apiKey: process.env.GEMINI_API_KEY || null,
    model: args.model,
    dryRun: args.dryRun,
    limit: args.limit,
  });
  const report = {
    generatedAt: new Date().toISOString(),
    model: args.dryRun ? null : args.model,
    dryRun: args.dryRun,
    summary,
    rows,
  };
  fs.writeFileSync(args.out, JSON.stringify(report, null, 2));
  console.log(formatSummary(summary, args.dryRun));
  console.log(`results written to ${args.out}`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`eval failed: ${err.message}`);
    process.exitCode = 1;
  });
}

module.exports = { parseArgs, runEval, callGemini, formatSummary };
