/**
 * Per-problem session persistence in chrome.storage.local with storage caps.
 * Supports injectable storageArea for deterministic node:test verification.
 */
var LC_BISECT_STORAGE = (() => {
  const KEY_PREFIX = "lc_bisect_problem:";
  const ACTIVE_CACHE_PREFIX = "lc_bisect_active:";
  const ANALYSES_KEY = "lc_bisect_analyses";
  const DEFAULT_MAX_BYTES_PER_PROBLEM = 200 * 1024;
  const DEFAULT_MAX_SESSIONS_PER_PROBLEM = 25;
  const DEFAULT_MAX_ANALYSES = 200;

  const writeQueues = new Map();

  function getProblemKey(problemSlug) {
    return `${KEY_PREFIX}${problemSlug}`;
  }

  function defaultStorageArea() {
    if (typeof chrome !== "undefined" && chrome.storage?.local) {
      return chrome.storage.local;
    }
    throw new Error("chrome.storage.local is not available");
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
    const key = `${ACTIVE_CACHE_PREFIX}${session.problemSlug}`;
    await area.set({ [key]: session });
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

  /**
   * Enforces per-problem session count and byte caps by dropping oldest sessions first,
   * then trimming oldest snapshots if a single session still exceeds maxBytes.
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
      const only = {
        ...list[0],
        snapshots: Array.isArray(list[0].snapshots) ? [...list[0].snapshots] : [],
      };
      while (only.snapshots.length > 0 && estimateBytes([only]) > maxBytes) {
        only.snapshots.shift();
      }
      if (estimateBytes([only]) > maxBytes && typeof only.initialCode === "string") {
        only.initialCode = "";
      }
      list[0] = only;
    }

    return list;
  }

  function enqueueWrite(key, task) {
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
      const existing = await getProblemSessions(session.problemSlug, { storageArea });
      const idx = existing.findIndex((s) => s.id === session.id);
      if (idx >= 0) {
        existing[idx] = session;
      } else {
        existing.push(session);
      }

      const capped = enforceProblemCap(existing, maxBytes, maxSessions);
      await storageArea.set({ [key]: capped });
      return capped;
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
      const existing = await getAnalyses({ storageArea, analysesKey: key });
      const next = [...existing, { ...record }].slice(-maxAnalyses);
      await storageArea.set({ [key]: next });
      return next;
    });
  }

  const api = {
    KEY_PREFIX,
    ACTIVE_CACHE_PREFIX,
    ANALYSES_KEY,
    DEFAULT_MAX_ANALYSES,
    DEFAULT_MAX_BYTES_PER_PROBLEM,
    DEFAULT_MAX_SESSIONS_PER_PROBLEM,
    getProblemKey,
    estimateBytes,
    enforceProblemCap,
    getProblemSessions,
    upsertSession,
    getAllProblemSessions,
    getStorageStats,
    getAnalyses,
    appendAnalysis,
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
