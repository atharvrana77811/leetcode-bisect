/**
 * Compact unified line diff for code snapshots.
 * Pure JS, zero dependencies, shared between extension and node:test suite.
 */
var LC_BISECT_DIFF = (() => {
  const DEFAULT_CONTEXT_LINES = 2;
  const MAX_LCS_CELLS = 250000;

  function toLines(text) {
    if (!text) return [];
    return text.replace(/\r\n/g, "\n").split("\n");
  }

  function trimCommonEnds(a, b) {
    let prefix = 0;
    const minLen = Math.min(a.length, b.length);
    while (prefix < minLen && a[prefix] === b[prefix]) {
      prefix += 1;
    }

    let suffix = 0;
    while (
      suffix < minLen - prefix &&
      a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
    ) {
      suffix += 1;
    }

    return { prefix, suffix };
  }

  function diffMiddleLcs(aMid, bMid) {
    const m = aMid.length;
    const n = bMid.length;

    // Guard against O(m*n) memory spikes on huge single-shot pastes.
    if (m * n > MAX_LCS_CELLS) {
      const ops = [];
      for (const line of aMid) ops.push({ type: "-", line });
      for (const line of bMid) ops.push({ type: "+", line });
      return ops;
    }

    const dp = Array.from({ length: m + 1 }, () => new Int32Array(n + 1));
    for (let i = m - 1; i >= 0; i -= 1) {
      for (let j = n - 1; j >= 0; j -= 1) {
        if (aMid[i] === bMid[j]) {
          dp[i][j] = dp[i + 1][j + 1] + 1;
        } else {
          dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
        }
      }
    }

    const ops = [];
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (aMid[i] === bMid[j]) {
        ops.push({ type: " ", line: aMid[i] });
        i += 1;
        j += 1;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        ops.push({ type: "-", line: aMid[i] });
        i += 1;
      } else {
        ops.push({ type: "+", line: bMid[j] });
        j += 1;
      }
    }
    while (i < m) {
      ops.push({ type: "-", line: aMid[i] });
      i += 1;
    }
    while (j < n) {
      ops.push({ type: "+", line: bMid[j] });
      j += 1;
    }
    return ops;
  }

  function buildFullOps(a, b) {
    const { prefix, suffix } = trimCommonEnds(a, b);
    const ops = [];

    for (let i = 0; i < prefix; i += 1) {
      ops.push({ type: " ", line: a[i], oldLine: i + 1, newLine: i + 1 });
    }

    const aMid = a.slice(prefix, a.length - suffix);
    const bMid = b.slice(prefix, b.length - suffix);
    const midOps = diffMiddleLcs(aMid, bMid);

    let oldLine = prefix + 1;
    let newLine = prefix + 1;
    for (const op of midOps) {
      if (op.type === " ") {
        ops.push({ type: " ", line: op.line, oldLine, newLine });
        oldLine += 1;
        newLine += 1;
      } else if (op.type === "-") {
        ops.push({ type: "-", line: op.line, oldLine, newLine });
        oldLine += 1;
      } else {
        ops.push({ type: "+", line: op.line, oldLine, newLine });
        newLine += 1;
      }
    }

    for (let k = 0; k < suffix; k += 1) {
      const idxA = a.length - suffix + k;
      ops.push({ type: " ", line: a[idxA], oldLine, newLine });
      oldLine += 1;
      newLine += 1;
    }

    return ops;
  }

  function formatHunks(ops, contextLines) {
    const changeIndices = [];
    for (let i = 0; i < ops.length; i += 1) {
      if (ops[i].type !== " ") changeIndices.push(i);
    }
    if (changeIndices.length === 0) return "";

    const hunks = [];
    let hunkStart = Math.max(0, changeIndices[0] - contextLines);
    let hunkEnd = Math.min(ops.length - 1, changeIndices[0] + contextLines);

    for (let idx = 1; idx < changeIndices.length; idx += 1) {
      const nextStart = Math.max(0, changeIndices[idx] - contextLines);
      const nextEnd = Math.min(ops.length - 1, changeIndices[idx] + contextLines);
      if (nextStart <= hunkEnd + 1) {
        hunkEnd = nextEnd;
      } else {
        hunks.push([hunkStart, hunkEnd]);
        hunkStart = nextStart;
        hunkEnd = nextEnd;
      }
    }
    hunks.push([hunkStart, hunkEnd]);

    return hunks
      .map(([start, end]) => {
        const slice = ops.slice(start, end + 1);
        let oldCount = 0;
        let newCount = 0;
        const body = [];

        for (const op of slice) {
          if (op.type === " ") {
            oldCount += 1;
            newCount += 1;
          } else if (op.type === "-") {
            oldCount += 1;
          } else {
            newCount += 1;
          }
          body.push(`${op.type}${op.line}`);
        }

        // Unified-diff convention: an empty side uses the line before the
        // change (so a pure insertion at line 1 is "-0,0", not "-1,0").
        const oldStart =
          oldCount === 0 ? Math.max(0, slice[0].oldLine - 1) : slice[0].oldLine;
        const newStart =
          newCount === 0 ? Math.max(0, slice[0].newLine - 1) : slice[0].newLine;

        return `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@\n${body.join("\n")}`;
      })
      .join("\n");
  }

  /**
   * Computes a compact unified line diff between prevText and nextText.
   */
  function computeLineDiff(prevText, nextText, contextLines = DEFAULT_CONTEXT_LINES) {
    const prevNorm = (prevText ?? "").replace(/\r\n/g, "\n");
    const nextNorm = (nextText ?? "").replace(/\r\n/g, "\n");

    if (prevNorm === nextNorm) {
      return { changed: false, patch: "", linesAdded: 0, linesRemoved: 0 };
    }

    const a = toLines(prevNorm);
    const b = toLines(nextNorm);
    const ops = buildFullOps(a, b);

    let linesAdded = 0;
    let linesRemoved = 0;
    for (const op of ops) {
      if (op.type === "+") linesAdded += 1;
      else if (op.type === "-") linesRemoved += 1;
    }

    return {
      changed: true,
      patch: formatHunks(ops, contextLines),
      linesAdded,
      linesRemoved,
    };
  }

  const api = { computeLineDiff };
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  return api;
})();
