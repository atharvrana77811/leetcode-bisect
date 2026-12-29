/**
 * Debounced snapshot recorder and session lifecycle manager.
 * Pure JS with injectable timers/clock for deterministic node:test coverage.
 */
var LC_BISECT_SESSION = (() => {
  const DEFAULT_DEBOUNCE_MS = 2000;
  const DEFAULT_MAX_SNAPSHOTS = 200;
  // Token/cost trim: statement is capped tighter than the old 3000-char limit.
  // Keeps stored statement within per-problem byte cap.
  const MAX_STORED_STATEMENT_CHARS = 1500;

  function normalizeTitle(value) {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  function normalizeStatement(value) {
    if (typeof value !== "string") return null;
    const trimmed = value.trim().slice(0, MAX_STORED_STATEMENT_CHARS);
    return trimmed.length > 0 ? trimmed : null;
  }

  function makeSessionId(nowMs, randomFn) {
    const rand = Math.floor((randomFn ? randomFn() : Math.random()) * 0xffffff)
      .toString(16)
      .padStart(6, "0");
    return `sess_${nowMs}_${rand}`;
  }

  function cloneVerdict(v) {
    return {
      ...v,
      failingCase: v.failingCase ? { ...v.failingCase } : null,
    };
  }

  function cloneSession(session) {
    return {
      id: session.id,
      problemSlug: session.problemSlug,
      problemTitle: session.problemTitle ?? null,
      problemStatement: session.problemStatement ?? null,
      language: session.language,
      startedAt: session.startedAt,
      endedAt: session.endedAt,
      endReason: session.endReason,
      initialCode: session.initialCode,
      snapshots: session.snapshots.map((s) => ({ ...s })),
      verdicts: session.verdicts.map(cloneVerdict),
    };
  }

  /**
   * Creates a debounced recorder for one problem-solving session.
   */
  function createSessionRecorder(options) {
    const {
      problemSlug,
      problemTitle = null,
      problemStatement = null,
      language = null,
      diffLib = typeof LC_BISECT_DIFF !== "undefined" ? LC_BISECT_DIFF : null,
      debounceMs = DEFAULT_DEBOUNCE_MS,
      maxSnapshots = DEFAULT_MAX_SNAPSHOTS,
      now = () => Date.now(),
      random = () => Math.random(),
      scheduleTimer = (fn, ms) => setTimeout(fn, ms),
      clearTimer = (id) => clearTimeout(id),
      onSessionUpdate = null,
    } = options || {};

    if (!problemSlug) {
      throw new Error("problemSlug is required to create a session recorder");
    }
    if (!diffLib || typeof diffLib.computeLineDiff !== "function") {
      throw new Error("diffLib.computeLineDiff is required");
    }

    const session = {
      id: makeSessionId(now(), random),
      problemSlug,
      problemTitle: normalizeTitle(problemTitle),
      problemStatement: normalizeStatement(problemStatement),
      language,
      startedAt: now(),
      endedAt: null,
      endReason: null,
      initialCode: null,
      snapshots: [],
      verdicts: [],
    };

    let lastCommittedCode = null;
    let pendingCode = null;
    let pendingLanguage = language;
    let hasPending = false;
    let timerId = null;

    function cancelTimer() {
      if (timerId !== null) {
        clearTimer(timerId);
        timerId = null;
      }
    }

    function commitPending() {
      cancelTimer();
      if (!hasPending) return null;

      const code = pendingCode;
      const lang = pendingLanguage || session.language;
      hasPending = false;

      // First settled buffer becomes the baseline so LeetCode's mount template isn't a diff.
      if (session.initialCode === null) {
        session.initialCode = code;
        session.language = lang;
        lastCommittedCode = code;
        if (onSessionUpdate) onSessionUpdate(cloneSession(session), null, null);
        return null;
      }

      if (code === lastCommittedCode) {
        return null;
      }

      const diffResult = diffLib.computeLineDiff(lastCommittedCode, code);
      if (!diffResult.changed) {
        return null;
      }

      if (session.snapshots.length >= maxSnapshots) {
        return null;
      }

      const snapshot = {
        index: session.snapshots.length,
        timestamp: now(),
        language: lang,
        diff: diffResult.patch,
        linesAdded: diffResult.linesAdded,
        linesRemoved: diffResult.linesRemoved,
        codeLength: code.length,
      };

      session.snapshots.push(snapshot);
      if (lang) session.language = lang;
      lastCommittedCode = code;

      if (onSessionUpdate) onSessionUpdate(cloneSession(session), { ...snapshot }, null);
      return snapshot;
    }

    function handleCodeUpdate(code, nextLanguage, reason) {
      if (session.endedAt !== null) return;
      if (typeof code !== "string") return;

      // If Monaco already mounted with non-empty starter code on init, set baseline right away.
      if (session.initialCode === null && reason === "init" && code.length > 0) {
        // Drop any earlier pending empty-init timer so it cannot commit stale code later.
        cancelTimer();
        hasPending = false;
        pendingCode = null;
        pendingLanguage = nextLanguage || session.language;
        session.initialCode = code;
        session.language = nextLanguage || session.language;
        lastCommittedCode = code;
        if (onSessionUpdate) onSessionUpdate(cloneSession(session), null, null);
        return;
      }

      pendingCode = code;
      pendingLanguage = nextLanguage || pendingLanguage;
      hasPending = true;

      cancelTimer();
      timerId = scheduleTimer(() => {
        timerId = null;
        commitPending();
      }, debounceMs);
    }

    function flush() {
      return commitPending();
    }

    function endSession(endReason = "leave") {
      if (session.endedAt !== null) return cloneSession(session);
      commitPending();
      session.endedAt = now();
      session.endReason = endReason;
      const finalSession = cloneSession(session);
      if (onSessionUpdate) onSessionUpdate(finalSession, null, null);
      return finalSession;
    }

    function recordVerdict(verdictData) {
      if (!verdictData || session.endedAt !== null) return null;

      // Flush pending edits so the submitted code has a snapshot before attaching the verdict.
      commitPending();

      const latestIndex =
        session.snapshots.length > 0 ? session.snapshots.length - 1 : null;
      const savedVerdict = cloneVerdict({
        ...verdictData,
        snapshotIndex:
          verdictData.snapshotIndex !== null && verdictData.snapshotIndex !== undefined
            ? verdictData.snapshotIndex
            : latestIndex,
      });

      session.verdicts.push(savedVerdict);

      if (savedVerdict.verdict === "Accepted" && savedVerdict.source === "submit") {
        endSession("accepted");
      } else if (onSessionUpdate) {
        onSessionUpdate(cloneSession(session), null, cloneVerdict(savedVerdict));
      }

      return savedVerdict;
    }

    // First non-empty capture wins per field; later captures only fill empty fields.
    // This survives SPA navigation to /submissions/.../ where description unmounts.
    function setProblemContext(context) {
      if (session.endedAt !== null || !context || typeof context !== "object") return false;

      let changed = false;
      if (!session.problemTitle) {
        const title = normalizeTitle(context.title ?? context.problemTitle);
        if (title) {
          session.problemTitle = title;
          changed = true;
        }
      }
      if (!session.problemStatement) {
        const statement = normalizeStatement(
          context.statement ?? context.problemStatement
        );
        if (statement) {
          session.problemStatement = statement;
          changed = true;
        }
      }

      if (changed && onSessionUpdate) onSessionUpdate(cloneSession(session), null, null);
      return changed;
    }

    function getSession() {
      return cloneSession(session);
    }

    return {
      handleCodeUpdate,
      flush,
      recordVerdict,
      setProblemContext,
      endSession,
      getSession,
    };
  }

  function exportSessionJson(data) {
    return JSON.stringify(data, null, 2);
  }

  // Shareable copy: strips the copyrighted problem statement (and other
  // non-essential identifying text) while keeping the snapshot/verdict shape
  // the eval harness reads. API keys never live in sessions.
  function anonymizeSession(session) {
    if (!session || typeof session !== "object") return session;
    return {
      ...session,
      problemStatement: null,
      anonymized: true,
    };
  }

  function anonymizeSessionsForSharing(data) {
    if (Array.isArray(data)) return data.map(anonymizeSession);
    if (data && typeof data === "object") {
      if (typeof data.id === "string") return anonymizeSession(data);
      const out = {};
      for (const [key, value] of Object.entries(data)) {
        out[key] = Array.isArray(value) ? value.map(anonymizeSession) : anonymizeSession(value);
      }
      return out;
    }
    return data;
  }

  const api = {
    DEFAULT_DEBOUNCE_MS,
    DEFAULT_MAX_SNAPSHOTS,
    MAX_STORED_STATEMENT_CHARS,
    createSessionRecorder,
    exportSessionJson,
    anonymizeSession,
    anonymizeSessionsForSharing,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  return api;
})();
