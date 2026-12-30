/**
 * Per-problem session persistence in chrome.storage.local with storage caps.
 * Supports injectable storageArea for deterministic node:test verification.
 */
var LC_BISECT_STORAGE = (() => {
  const KEY_PREFIX = "lc_bisect_problem:";
  const ACTIVE_CACHE_PREFIX = "lc_bisect_active:";
  const ANALYSES_KEY = "lc_bisect_analyses";
  const ERASE_MARKER_KEY = "lc_bisect_erased_at";
  const DEFAULT_MAX_BYTES_PER_PROBLEM = 200 * 1024;
  const DEFAULT_MAX_SESSIONS_PER_PROBLEM = 25;
  const DEFAULT_MAX_ANALYSES = 200;
  // Keep well under Chrome's 10 MB local-storage quota so normal writes do not
  // fail; if another writer still fills it, the quota error path evicts oldest
  // problem sessions and retries once.
  const DEFAULT_MAX_TOTAL_BYTES = 8 * 1024 * 1024;
  const MAX_STORED_FAILING_FIELD_CHARS = 2048;

  const writeQueues = new Map();
  const pendingOps = new Set();

  function getProblemKey(problemSlug) {
    return `${KEY_PREFIX}${problemSlug}`;
  }

  function defaultStorageArea() {
    if (typeof chrome !== "undefined" && chrome.storage?.local) {
      return chrome.storage.local;
    }
    throw new Error("chrome.storage.local is not available");
  }

  // Erase marker guard: background/options stamp lc_bisect_erased_at at the
  // start of "Erase all my data". Any write originating from a session/analysis
  // that started before the marker is rejected, so a tab that missed the
  // broadcast (asleep/frozen/loading) cannot resurrect erased data.
  async function readEraseMarker(storageArea = null, options = {}) {
    if (options.ignoreEraseMarker) return 0;
    const area =
      storageArea && typeof storageArea.get === "function"
        ? storageArea
        : localStorageArea(options);
    if (!area || typeof area.get !== "function") return 0;
    try {
      const result = await area.get(ERASE_MARKER_KEY);
      const value = Number(result?.[ERASE_MARKER_KEY]);
      return Number.isFinite(value) && value > 0 ? value : 0;
    } catch {
      return 0;
    }
  }

  function isBeforeErase(timestamp, marker) {
    return (
      Number.isFinite(timestamp) &&
      Number.isFinite(marker) &&
      marker > 0 &&
      timestamp < marker
    );
  }

  function localStorageArea(options = {}) {
    if (options.storageArea) return options.storageArea;
    if (typeof chrome !== "undefined" && chrome.storage?.local) {
      return chrome.storage.local;
    }
    return null;
  }

  function trackPending(promise) {
    const tracked = promise.then(
      () => {
        pendingOps.delete(tracked);
      },
      () => {
        pendingOps.delete(tracked);
      }
    );
    pendingOps.add(tracked);
    return promise;
  }

  // Temporary per-problem snapshot cache: chrome.storage.session is memory-backed,
  // faster than local, and auto-clears when the browser session ends.
  function sessionCacheArea(options = {}) {
    if (options.cacheArea) return options.cacheArea;
    if (typeof chrome !== "undefined" && chrome.storage?.session) {
      return chrome.storage.session;
    }
    return null;
  }

  async function cacheActiveSession(session, options = {}) {
    const area = sessionCacheArea(options);
    if (!area || !session || !session.problemSlug) return false;
    const localArea = localStorageArea(options);
    const marker = await readEraseMarker(localArea, options);
    if (isBeforeErase(session.startedAt, marker)) return false;
    const key = `${ACTIVE_CACHE_PREFIX}${session.problemSlug}`;
    await trackPending(
      Promise.resolve(area.set({ [key]: session })).then(() => undefined)
    );
    return true;
  }

  async function getCachedSession(problemSlug, options = {}) {
    const area = sessionCacheArea(options);
    if (!area || !problemSlug) return null;
    const key = `${ACTIVE_CACHE_PREFIX}${problemSlug}`;
    const result = await area.get(key);
    const cached = result?.[key];
    return cached && typeof cached === "object" ? cached : null;
  }

  async function clearCachedSession(problemSlug, options = {}) {
    const area = sessionCacheArea(options);
    if (!area || !problemSlug || typeof area.remove !== "function") return false;
    const key = `${ACTIVE_CACHE_PREFIX}${problemSlug}`;
    await area.remove(key);
    return true;
  }

  // One chrome.storage write for a map of keys (avoids per-key write overhead in loops).
  async function writeBatch(entries, options = {}) {
    const storageArea = options.storageArea || defaultStorageArea();
    if (!entries || typeof entries !== "object") return;
    await storageArea.set(entries);
  }

  function estimateBytes(value) {
    const json = JSON.stringify(value);
    if (typeof TextEncoder !== "undefined") {
      return new TextEncoder().encode(json).length;
    }
    return json.length;
  }

  function trimFailingCaseText(session, maxFieldChars = MAX_STORED_FAILING_FIELD_CHARS) {
    if (!session || !Array.isArray(session.verdicts)) return session;
    let changed = false;
    const verdicts = session.verdicts.map((v) => {
      if (!v || !v.failingCase || typeof v.failingCase !== "object") return v;
      const nextFc = { ...v.failingCase };
      let fcChanged = false;
      for (const field of ["input", "expectedOutput", "actualOutput", "stdOutput", "error"]) {
        if (typeof nextFc[field] === "string" && nextFc[field].length > maxFieldChars) {
          nextFc[field] = `${nextFc[field].slice(0, maxFieldChars)}…[truncated]`;
          fcChanged = true;
        }
      }
      if (!fcChanged) return v;
      changed = true;
      return { ...v, failingCase: nextFc };
    });
    return changed ? { ...session, verdicts } : session;
  }

  /**
   * Enforces per-problem session count and byte caps by dropping oldest sessions first,
   * then trimming failing-case text/snapshots/initialCode/old verdicts if a single
   * session still exceeds maxBytes.
   */
  function enforceProblemCap(
    sessions,
    maxBytes = DEFAULT_MAX_BYTES_PER_PROBLEM,
    maxSessions = DEFAULT_MAX_SESSIONS_PER_PROBLEM
  ) {
    const list = Array.isArray(sessions) ? sessions.map((s) => ({ ...s })) : [];

    while (list.length > maxSessions && list.length > 1) {
      list.shift();
    }

    while (list.length > 1 && estimateBytes(list) > maxBytes) {
      list.shift();
    }

    if (list.length === 1 && estimateBytes(list) > maxBytes) {
      let only = trimFailingCaseText(list[0]);
      only = {
        ...only,
        snapshots: Array.isArray(only.snapshots) ? [...only.snapshots] : [],
      };
      while (only.snapshots.length > 0 && estimateBytes([only]) > maxBytes) {
        only.snapshots.shift();
      }
      // lastCode is a resume-match cache; drop it before the initial code, which
      // the analyzer still uses as its baseline.
      if (estimateBytes([only]) > maxBytes && typeof only.lastCode === "string") {
        only.lastCode = "";
      }
      if (estimateBytes([only]) > maxBytes && typeof only.initialCode === "string") {
        only.initialCode = "";
      }
      // Drop bulky failing-case payloads on older verdicts (keep the latest one intact).
      if (
        estimateBytes([only]) > maxBytes &&
        Array.isArray(only.verdicts) &&
        only.verdicts.length > 1
      ) {
        only.verdicts = only.verdicts.map((v, idx) =>
          idx === only.verdicts.length - 1 || !v?.failingCase
            ? v
            : { ...v, failingCase: null }
        );
      }
      while (
        Array.isArray(only.verdicts) &&
        only.verdicts.length > 1 &&
        estimateBytes([only]) > maxBytes
      ) {
        only.verdicts.shift();
      }
      list[0] = only;
    }

    return list;
  }

  function latestSessionTime(session) {
    const times = [session?.endedAt, session?.startedAt].filter((t) => Number.isFinite(t));
    return times.length > 0 ? Math.max(...times) : 0;
  }

  // Removes oldest non-protected problem-session keys until total estimated
  // bytes fit the budget (and at least one key was removed when possible).
  async function evictOldestProblems(storageArea, options = {}) {
    const maxTotalBytes = options.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES;
    const protectedKeys = options.protectedKeys instanceof Set ? options.protectedKeys : new Set();
    if (typeof storageArea.remove !== "function") {
      return { removedKeys: [], totalBytes: null };
    }
    const all = (await storageArea.get(null)) || {};
    let totalBytes = estimateBytes(all);
    const candidates = Object.keys(all)
      .filter((key) => key.startsWith(KEY_PREFIX) && !protectedKeys.has(key))
      .map((key) => {
        const sessions = Array.isArray(all[key]) ? all[key] : [];
        const newest = sessions.reduce(
          (max, s) => Math.max(max, latestSessionTime(s)),
          0
        );
        return { key, newest, bytes: estimateBytes({ [key]: all[key] }) };
      })
      .sort((a, b) => a.newest - b.newest);

    const removedKeys = [];
    for (const candidate of candidates) {
      if (removedKeys.length > 0 && totalBytes <= maxTotalBytes) break;
      await storageArea.remove(candidate.key);
      removedKeys.push(candidate.key);
      totalBytes = Math.max(0, totalBytes - candidate.bytes);
    }
    return { removedKeys, totalBytes };
  }

  // Attempts a write; on Chrome's QUOTA_BYTES error, evicts oldest problem keys
  // and retries once. Non-quota errors are rethrown immediately.
  async function setWithQuotaEviction(storageArea, entries, options = {}) {
    try {
      await storageArea.set(entries);
    } catch (err) {
      const message = String(err?.message || err || "");
      if (!/quota/i.test(message)) throw err;
      const evicted = await evictOldestProblems(storageArea, {
        maxTotalBytes: options.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES,
        protectedKeys: new Set(Object.keys(entries)),
      });
      if (evicted.removedKeys.length === 0) throw err;
      await storageArea.set(entries);
    }
  }

  function enqueueLocal(key, task) {
    const prev = writeQueues.get(key) || Promise.resolve();
    const next = prev.then(task, task);
    // Keep the queue chain settled even if a write rejects (no unhandled
    // rejection), and clean the map entry once this chain is the tail.
    const tracked = next
      .catch(() => {})
      .then(() => {
        if (writeQueues.get(key) === tracked) writeQueues.delete(key);
      });
    writeQueues.set(key, tracked);
    return next;
  }

  // Serializes writes per key. Web Locks extend serialization across tabs of the
  // same origin (content scripts in two LeetCode tabs); the local queue still
  // covers stores/Node where navigator.locks is unavailable.
  function enqueueWrite(key, task) {
    const locks =
      typeof navigator !== "undefined" &&
      navigator.locks &&
      typeof navigator.locks.request === "function"
        ? navigator.locks
        : null;
    let op;
    if (locks) {
      try {
        op = Promise.resolve(
          locks.request(`leetcode-bisect:${key}`, () => enqueueLocal(key, task))
        );
      } catch {
        op = enqueueLocal(key, task);
      }
    } else {
      op = enqueueLocal(key, task);
    }
    const tracked = op.then(
      () => {
        pendingOps.delete(tracked);
      },
      () => {
        pendingOps.delete(tracked);
      }
    );
    pendingOps.add(tracked);
    return op;
  }

  // Resolves once all writes started in this realm have settled (used before erase).
  function whenIdle() {
    return Promise.all([...pendingOps]).then(() => undefined);
  }

  async function getProblemSessions(problemSlug, options = {}) {
    const storageArea = options.storageArea || defaultStorageArea();
    const key = getProblemKey(problemSlug);
    const result = await storageArea.get(key);
    return Array.isArray(result?.[key]) ? result[key] : [];
  }

  async function upsertSession(session, options = {}) {
    const storageArea = options.storageArea || defaultStorageArea();
    const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES_PER_PROBLEM;
    const maxSessions = options.maxSessions ?? DEFAULT_MAX_SESSIONS_PER_PROBLEM;
    const key = getProblemKey(session.problemSlug);

    return enqueueWrite(key, async () => {
      const marker = await readEraseMarker(storageArea, options);
      if (isBeforeErase(session.startedAt, marker)) return null;
      const existing = await getProblemSessions(session.problemSlug, { storageArea });
      const idx = existing.findIndex((s) => s.id === session.id);
      if (idx >= 0) {
        existing[idx] = session;
      } else {
        existing.push(session);
      }

      const capped = enforceProblemCap(existing, maxBytes, maxSessions);
      await setWithQuotaEviction(storageArea, { [key]: capped }, options);
      return capped;
    });
  }

  // Atomic read-modify-write for one stored session (used to attach a verdict
  // that arrives after SPA navigation ended/closed that session's recorder).
  async function updateSession(problemSlug, sessionId, updater, options = {}) {
    const storageArea = options.storageArea || defaultStorageArea();
    const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES_PER_PROBLEM;
    const maxSessions = options.maxSessions ?? DEFAULT_MAX_SESSIONS_PER_PROBLEM;
    const key = getProblemKey(problemSlug);
    if (!problemSlug || !sessionId || typeof updater !== "function") return null;

    return enqueueWrite(key, async () => {
      const marker = await readEraseMarker(storageArea, options);
      const existing = await getProblemSessions(problemSlug, { storageArea });
      const idx = existing.findIndex((s) => s.id === sessionId);
      if (idx < 0) return null;
      if (isBeforeErase(existing[idx]?.startedAt, marker)) return null;
      const updated = updater(existing[idx]);
      if (!updated) return null;
      existing[idx] = updated;
      const capped = enforceProblemCap(existing, maxBytes, maxSessions);
      await setWithQuotaEviction(storageArea, { [key]: capped }, options);
      return capped.find((s) => s.id === sessionId) || updated;
    });
  }

  async function getAllProblemSessions(options = {}) {
    const storageArea = options.storageArea || defaultStorageArea();
    const all = await storageArea.get(null);
    const byProblem = {};
    for (const [key, value] of Object.entries(all || {})) {
      if (key.startsWith(KEY_PREFIX) && Array.isArray(value)) {
        byProblem[key.slice(KEY_PREFIX.length)] = value;
      }
    }
    return byProblem;
  }

  async function getStorageStats(problemSlug, options = {}) {
    const storageArea = options.storageArea || defaultStorageArea();
    const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES_PER_PROBLEM;
    const sessions = await getProblemSessions(problemSlug, { storageArea });
    return {
      problemSlug,
      sessionCount: sessions.length,
      snapshotCount: sessions.reduce(
        (sum, s) => sum + (Array.isArray(s.snapshots) ? s.snapshots.length : 0),
        0
      ),
      bytesUsed: estimateBytes(sessions),
      capBytes: maxBytes,
    };
  }

  async function getAnalyses(options = {}) {
    const storageArea = options.storageArea || defaultStorageArea();
    const key = options.analysesKey || ANALYSES_KEY;
    const result = await storageArea.get(key);
    return Array.isArray(result?.[key]) ? result[key] : [];
  }

  // Cat analyses are kept separately from sessions (export shape stays sessions-only
  // for the eval harness); dashboard reads them via getAnalyses.
  async function appendAnalysis(record, options = {}) {
    const storageArea = options.storageArea || defaultStorageArea();
    const maxAnalyses = options.maxAnalyses ?? DEFAULT_MAX_ANALYSES;
    const key = options.analysesKey || ANALYSES_KEY;
    if (!record || typeof record !== "object") {
      throw new Error("analysis record is required");
    }
    return enqueueWrite(key, async () => {
      const marker = await readEraseMarker(storageArea, options);
      if (isBeforeErase(record.timestamp, marker)) return null;
      const existing = await getAnalyses({ storageArea, analysesKey: key });
      const next = [...existing, { ...record }].slice(-maxAnalyses);
      await setWithQuotaEviction(storageArea, { [key]: next }, options);
      return next;
    });
  }

  const api = {
    KEY_PREFIX,
    ACTIVE_CACHE_PREFIX,
    ANALYSES_KEY,
    ERASE_MARKER_KEY,
    readEraseMarker,
    isBeforeErase,
    DEFAULT_MAX_ANALYSES,
    DEFAULT_MAX_BYTES_PER_PROBLEM,
    DEFAULT_MAX_SESSIONS_PER_PROBLEM,
    DEFAULT_MAX_TOTAL_BYTES,
    MAX_STORED_FAILING_FIELD_CHARS,
    getProblemKey,
    estimateBytes,
    trimFailingCaseText,
    enforceProblemCap,
    evictOldestProblems,
    getProblemSessions,
    upsertSession,
    updateSession,
    getAllProblemSessions,
    getStorageStats,
    getAnalyses,
    appendAnalysis,
    whenIdle,
    cacheActiveSession,
    getCachedSession,
    clearCachedSession,
    writeBatch,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  return api;
})();
