/**
 * Debounced snapshot recorder and session lifecycle manager.
 * Pure JS with injectable timers/clock for deterministic node:test coverage.
 */
var LC_BISECT_SESSION = (() => {
  const DEFAULT_DEBOUNCE_MS = 2000;
  const DEFAULT_MAX_SNAPSHOTS = 200;
  // Code arriving as part of a session/model initialisation is treated as the
  // baseline immediately, so fast edits right after an SPA switch are not absorbed.
  const IMMEDIATE_BASELINE_REASONS = new Set([
    "init",
    "session-init",
    "model-created",
    "on-demand",
    "url-change",
    "language-change",
  ]);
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
      lastCode: typeof session.lastCode === "string" ? session.lastCode : null,
      snapshots: Array.isArray(session.snapshots)
        ? session.snapshots.map((s) => ({ ...s }))
        : [],
      verdicts: Array.isArray(session.verdicts)
        ? session.verdicts.map(cloneVerdict)
        : [],
    };
  }

  function normalizeCodeForCompare(code) {
    if (typeof code !== "string") return null;
    return code.replace(/\r\n/g, "\n");
  }

  function hasAcceptedSubmit(session) {
    if (!session || typeof session !== "object") return false;
    if (session.endReason === "accepted") return true;
    const verdicts = Array.isArray(session.verdicts) ? session.verdicts : [];
    return verdicts.some(
      (v) => v && v.verdict === "Accepted" && v.source === "submit"
    );
  }

  function isErasedSession(session, erasedAt = 0) {
    if (!session || typeof session !== "object") return true;
    if (session.erased === true || session.endReason === "erased") return true;
    const ownMarker = Number(session.erasedAt);
    if (Number.isFinite(ownMarker) && ownMarker > 0) return true;
    const marker = Number(erasedAt);
    if (Number.isFinite(marker) && marker > 0) {
      const startedAt = Number(session.startedAt);
      if (!Number.isFinite(startedAt) || startedAt < marker) return true;
      if (session.endedAt !== null && session.endedAt !== undefined) {
        const endedAt = Number(session.endedAt);
        if (Number.isFinite(endedAt) && endedAt < marker) return true;
      }
    }
    return false;
  }

  function isSessionResumable(session, options = {}) {
    if (!session || typeof session !== "object") return false;
    if (typeof session.id !== "string" || !session.id) return false;
    if (hasAcceptedSubmit(session)) return false;
    if (isErasedSession(session, options.erasedAt)) return false;
    if (options.slug && session.problemSlug !== options.slug) return false;
    const editorCode = normalizeCodeForCompare(options.editorCode);
    const lastCode = normalizeCodeForCompare(session.lastCode);
    if (editorCode === null || lastCode === null) return false;
    return editorCode === lastCode;
  }

  // Picks the newest stored session whose last observed code still matches the
  // editor. Accepted and pre-erase sessions are never eligible.
  function findResumableSession(sessions, options = {}) {
    const list = Array.isArray(sessions) ? sessions : [];
    for (let i = list.length - 1; i >= 0; i -= 1) {
      if (isSessionResumable(list[i], options)) return list[i];
    }
    return null;
  }

  /**
   * Pure verdict attachment for an already-persisted session (e.g. after SPA
   * navigation ended the in-memory recorder). Applies the same snapshot
   * boundary rules as recordVerdict, but never flushes pending edits because
   * stored sessions have none. Rejects late verdicts once a session has an
   * Accepted submit, so a slow Run check cannot attach to or resurrect it.
   */
  function applyVerdictToSession(session, verdictData, options = {}) {
    if (!session || typeof session !== "object" || !verdictData) return null;
    if (session.endReason === "accepted") return null;

    const verdicts = Array.isArray(session.verdicts) ? session.verdicts : [];
    if (
      verdicts.some(
        (v) => v && v.verdict === "Accepted" && v.source === "submit"
      )
    ) {
      return null;
    }

    const hasBoundary =
      options && Object.prototype.hasOwnProperty.call(options, "snapshotIndex");
    const snapshots = Array.isArray(session.snapshots) ? session.snapshots : [];
    const latestIndex = snapshots.length > 0 ? snapshots.length - 1 : null;
    let snapshotIndex;
    if (verdictData.snapshotIndex !== null && verdictData.snapshotIndex !== undefined) {
      snapshotIndex = verdictData.snapshotIndex;
    } else if (hasBoundary) {
      snapshotIndex = options.snapshotIndex ?? null;
    } else {
      snapshotIndex = latestIndex;
    }

    const savedVerdict = cloneVerdict({ ...verdictData, snapshotIndex });
    const next = {
      ...session,
      snapshots: snapshots.map((s) => ({ ...s })),
      verdicts: [...verdicts, savedVerdict],
    };

    if (savedVerdict.verdict === "Accepted" && savedVerdict.source === "submit") {
      next.endedAt = Number.isFinite(options.now) ? options.now : Date.now();
      next.endReason = "accepted";
    }

    return { session: cloneSession(next), verdict: cloneVerdict(savedVerdict) };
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
      resumeSession = null,
    } = options || {};

    if (!problemSlug) {
      throw new Error("problemSlug is required to create a session recorder");
    }
    if (!diffLib || typeof diffLib.computeLineDiff !== "function") {
      throw new Error("diffLib.computeLineDiff is required");
    }

    const resumed =
      resumeSession && typeof resumeSession === "object"
        ? cloneSession(resumeSession)
        : null;
    const session = resumed
      ? {
          ...resumed,
          problemSlug: resumed.problemSlug || problemSlug,
          problemTitle:
            normalizeTitle(resumed.problemTitle) ?? normalizeTitle(problemTitle),
          problemStatement:
            normalizeStatement(resumed.problemStatement) ??
            normalizeStatement(problemStatement),
          language: resumed.language ?? language,
          startedAt: Number.isFinite(resumed.startedAt) ? resumed.startedAt : now(),
          endedAt: null,
          endReason: null,
          initialCode:
            typeof resumed.initialCode === "string" ? resumed.initialCode : null,
          lastCode: typeof resumed.lastCode === "string" ? resumed.lastCode : null,
          snapshots: Array.isArray(resumed.snapshots)
            ? resumed.snapshots.map((s) => ({ ...s }))
            : [],
          verdicts: Array.isArray(resumed.verdicts)
            ? resumed.verdicts.map(cloneVerdict)
            : [],
        }
      : {
          id: makeSessionId(now(), random),
          problemSlug,
          problemTitle: normalizeTitle(problemTitle),
          problemStatement: normalizeStatement(problemStatement),
          language,
          startedAt: now(),
          endedAt: null,
          endReason: null,
          initialCode: null,
          lastCode: null,
          snapshots: [],
          verdicts: [],
        };

    let lastCommittedCode =
      typeof session.lastCode === "string"
        ? session.lastCode
        : typeof session.initialCode === "string"
          ? session.initialCode
          : null;
    let pendingCode = null;
    let pendingLanguage = session.language || language;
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
        session.lastCode = code;
        session.language = lang;
        lastCommittedCode = code;
        if (onSessionUpdate) onSessionUpdate(cloneSession(session), null, null);
        return null;
      }

      session.lastCode = code;
      if (code === lastCommittedCode) {
        return null;
      }

      const diffResult = diffLib.computeLineDiff(lastCommittedCode, code);
      if (!diffResult.changed) {
        lastCommittedCode = code;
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
      session.lastCode = code;

      // If Monaco already mounted with non-empty starter code on init/session switch,
      // set the baseline right away.
      if (
        session.initialCode === null &&
        IMMEDIATE_BASELINE_REASONS.has(reason) &&
        code.length > 0
      ) {
        // Drop any earlier pending empty-init timer so it cannot commit stale code later.
        cancelTimer();
        hasPending = false;
        pendingCode = null;
        pendingLanguage = nextLanguage || session.language;
        session.initialCode = code;
        session.lastCode = code;
        session.language = nextLanguage || session.language;
        lastCommittedCode = code;
        if (onSessionUpdate) onSessionUpdate(cloneSession(session), null, null);
        return;
      }

      // Returning to the already-committed code (or resuming a session on the
      // same editor buffer) must not schedule a no-op snapshot.
      if (session.initialCode !== null && code === lastCommittedCode) {
        cancelTimer();
        hasPending = false;
        pendingCode = null;
        if (nextLanguage) pendingLanguage = nextLanguage;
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

    // Stops any pending debounce without committing it (used on erase).
    function discard() {
      cancelTimer();
      hasPending = false;
      pendingCode = null;
    }

    // options.snapshotIndex (own property, may be null) pins the verdict to the
    // snapshot boundary captured when the submit/run request started. In that
    // case pending edits made AFTER clicking submit are left alone (and dropped
    // when an Accepted submit ends the session), so they can never become the
    // "submitted" snapshot or pollute the analyzer timeline.
    function recordVerdict(verdictData, options = {}) {
      if (!verdictData || session.endedAt !== null) return null;
      const hasBoundary =
        options && Object.prototype.hasOwnProperty.call(options, "snapshotIndex");

      if (!hasBoundary) {
        // Legacy/direct callers: flush pending edits so submitted code has a snapshot.
        commitPending();
      }

      const latestIndex =
        session.snapshots.length > 0 ? session.snapshots.length - 1 : null;
      let snapshotIndex;
      if (verdictData.snapshotIndex !== null && verdictData.snapshotIndex !== undefined) {
        snapshotIndex = verdictData.snapshotIndex;
      } else if (hasBoundary) {
        snapshotIndex = options.snapshotIndex ?? null;
      } else {
        snapshotIndex = latestIndex;
      }

      const savedVerdict = cloneVerdict({
        ...verdictData,
        snapshotIndex,
      });

      session.verdicts.push(savedVerdict);

      if (savedVerdict.verdict === "Accepted" && savedVerdict.source === "submit") {
        if (hasBoundary) {
          // Ignore typing done while the Accepted check was polling.
          cancelTimer();
          hasPending = false;
          pendingCode = null;
        }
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
      discard,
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
    IMMEDIATE_BASELINE_REASONS,
    createSessionRecorder,
    applyVerdictToSession,
    normalizeCodeForCompare,
    hasAcceptedSubmit,
    isErasedSession,
    isSessionResumable,
    findResumableSession,
    exportSessionJson,
    anonymizeSession,
    anonymizeSessionsForSharing,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  return api;
})();
