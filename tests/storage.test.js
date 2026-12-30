const test = require("node:test");
const assert = require("node:assert/strict");
const {
  upsertSession,
  getProblemSessions,
  getAllProblemSessions,
  getStorageStats,
  enforceProblemCap,
  estimateBytes,
  getAnalyses,
  appendAnalysis,
  cacheActiveSession,
  getCachedSession,
  clearCachedSession,
  writeBatch,
  updateSession,
  readEraseMarker,
  whenIdle,
  ERASE_MARKER_KEY,
  ANALYSES_KEY,
} = require("../src/storage.js");
const { findResumableSession } = require("../src/session.js");

function createMockStorageArea() {
  const store = new Map();
  return {
    async get(key) {
      if (key === null || key === undefined) {
        return Object.fromEntries(store.entries());
      }
      if (typeof key === "string") {
        return store.has(key) ? { [key]: structuredClone(store.get(key)) } : {};
      }
      return {};
    },
    async set(obj) {
      for (const [k, v] of Object.entries(obj)) {
        store.set(k, structuredClone(v));
      }
    },
    async remove(keys) {
      for (const key of [].concat(keys || [])) {
        store.delete(key);
      }
    },
  };
}

test("upsertSession updates existing session by id without duplicating", async () => {
  const storageArea = createMockStorageArea();
  const s1 = { id: "sess_1", problemSlug: "two-sum", snapshots: [] };
  await upsertSession(s1, { storageArea });

  const s1Updated = {
    id: "sess_1",
    problemSlug: "two-sum",
    snapshots: [{ index: 0, diff: "+int x;" }],
  };
  await upsertSession(s1Updated, { storageArea });

  const list = await getProblemSessions("two-sum", { storageArea });
  assert.equal(list.length, 1);
  assert.equal(list[0].snapshots.length, 1);
});

test("enforces per-problem session count and byte cap by evicting oldest sessions", async () => {
  const storageArea = createMockStorageArea();
  const maxBytes = 600;

  for (let i = 0; i < 6; i += 1) {
    await upsertSession(
      {
        id: `sess_${i}`,
        problemSlug: "two-sum",
        snapshots: [{ index: 0, diff: "x".repeat(120) }],
      },
      { storageArea, maxBytes, maxSessions: 10 }
    );
  }

  const stats = await getStorageStats("two-sum", { storageArea, maxBytes });
  assert.ok(stats.bytesUsed <= maxBytes, `Expected ${stats.bytesUsed} <= ${maxBytes}`);
  const sessions = await getProblemSessions("two-sum", { storageArea });
  assert.equal(sessions.at(-1).id, "sess_5");
  assert.ok(sessions.length < 6);
});

test("trims oldest snapshots if a single session exceeds maxBytes", () => {
  const bigSession = {
    id: "sess_big",
    problemSlug: "big-prob",
    initialCode: "start",
    snapshots: Array.from({ length: 10 }, (_, i) => ({
      index: i,
      diff: `diff_${i}_` + "a".repeat(80),
    })),
  };

  const capped = enforceProblemCap([bigSession], 450, 5);
  assert.equal(capped.length, 1);
  assert.ok(estimateBytes(capped) <= 450);
  assert.ok(capped[0].snapshots.length < 10);
});

test("cap drops the resume-only lastCode before the analyzer initialCode", () => {
  const code = "x".repeat(1000);
  const session = {
    id: "sess_code_cap",
    problemSlug: "big-prob",
    initialCode: code,
    lastCode: code,
    snapshots: [],
    verdicts: [],
  };

  const capped = enforceProblemCap([session], 1500, 5);
  assert.equal(capped.length, 1);
  assert.equal(capped[0].lastCode, "");
  assert.equal(capped[0].initialCode, code);
  assert.ok(estimateBytes(capped) <= 1500);
});

test("appendAnalysis stores records under the analyses key, capped to the newest entries", async () => {
  const storageArea = createMockStorageArea();
  assert.deepEqual(await getAnalyses({ storageArea }), []);

  await appendAnalysis({ firstBadSnapshotIndex: 0, why: "a" }, { storageArea });
  const capped = await appendAnalysis(
    { firstBadSnapshotIndex: 1, why: "b" },
    { storageArea, maxAnalyses: 1 }
  );
  assert.equal(capped.length, 1);
  assert.equal(capped[0].why, "b");

  const sessions = await getAllProblemSessions({ storageArea });
  assert.deepEqual(sessions, {}, "analyses must not leak into the sessions export shape");
  assert.ok(ANALYSES_KEY.startsWith("lc_bisect_analyses"));
});

test("session cache stores, reads, and clears the active session without touching local", async () => {
  const cacheArea = createMockStorageArea();
  cacheArea.remove = async (key) => {
    cacheArea._removed = (cacheArea._removed || []).concat(key);
  };
  const session = { id: "s1", problemSlug: "two-sum", snapshots: [{ index: 0 }] };
  assert.equal(await cacheActiveSession(session, { cacheArea }), true);
  const cached = await getCachedSession("two-sum", { cacheArea });
  assert.equal(cached.id, "s1");
  assert.equal(await clearCachedSession("two-sum", { cacheArea }), true);
  assert.ok(cacheArea._removed[0].startsWith("lc_bisect_active:"));
  assert.equal(await cacheActiveSession(session, { cacheArea: null }), false);
});

test("writeBatch performs one storageArea.set call for multiple keys", async () => {
  const storageArea = createMockStorageArea();
  let setCalls = 0;
  const origSet = storageArea.set;
  storageArea.set = async (obj) => {
    setCalls += 1;
    return origSet(obj);
  };
  await writeBatch({ a: 1, b: 2 }, { storageArea });
  assert.equal(setCalls, 1);
  assert.deepEqual(await storageArea.get(null), { a: 1, b: 2 });
});

test("write queue recovers after a rejected write without leaking the queue entry", async () => {
  const base = createMockStorageArea();
  let shouldFail = true;
  const storageArea = {
    ...base,
    async set(obj) {
      if (shouldFail) {
        shouldFail = false;
        throw new Error("QUOTA_BYTES exceeded");
      }
      return base.set(obj);
    },
  };

  await assert.rejects(
    () => upsertSession({ id: "s1", problemSlug: "two-sum", snapshots: [] }, { storageArea }),
    /QUOTA_BYTES/
  );
  await upsertSession({ id: "s2", problemSlug: "two-sum", snapshots: [] }, { storageArea });

  const list = await getProblemSessions("two-sum", { storageArea });
  assert.equal(list.length, 1);
  assert.equal(list[0].id, "s2");
});

test("getAllProblemSessions returns sessions grouped by problem slug", async () => {
  const storageArea = createMockStorageArea();
  await upsertSession({ id: "s1", problemSlug: "two-sum", snapshots: [] }, { storageArea });
  await upsertSession({ id: "s2", problemSlug: "valid-parentheses", snapshots: [] }, { storageArea });

  const all = await getAllProblemSessions({ storageArea });
  assert.deepEqual(Object.keys(all).sort(), ["two-sum", "valid-parentheses"]);
});

test("erase marker rejects stale session, analysis, and cache writes but allows new ones", async () => {
  const storageArea = createMockStorageArea();
  const cacheArea = createMockStorageArea();

  const oldSession = {
    id: "sess_old",
    problemSlug: "two-sum",
    startedAt: 1000,
    snapshots: [],
    verdicts: [],
  };
  await upsertSession(oldSession, { storageArea });

  const erasedAt = 2000;
  await storageArea.set({ [ERASE_MARKER_KEY]: erasedAt });

  // Stale upsert/update from a tab that missed the broadcast must be ignored.
  assert.equal(
    await upsertSession({ ...oldSession, snapshots: [{ index: 0 }] }, { storageArea }),
    null
  );
  assert.equal(
    await updateSession(
      "two-sum",
      "sess_old",
      (s) => ({ ...s, endReason: "accepted" }),
      { storageArea }
    ),
    null
  );
  assert.equal(
    await appendAnalysis(
      { problemSlug: "two-sum", timestamp: 1500, why: "stale" },
      { storageArea }
    ),
    null
  );
  assert.equal(
    await cacheActiveSession(oldSession, { storageArea, cacheArea }),
    false
  );

  // Sessions/analyses/caches created after the erase marker still write.
  const newSession = {
    id: "sess_new",
    problemSlug: "two-sum",
    startedAt: 3000,
    snapshots: [],
    verdicts: [],
  };
  const saved = await upsertSession(newSession, { storageArea });
  assert.ok(Array.isArray(saved));
  assert.ok(saved.some((s) => s.id === "sess_new"));

  const updated = await updateSession(
    "two-sum",
    "sess_new",
    (s) => ({ ...s, endReason: "accepted", endedAt: 4000 }),
    { storageArea }
  );
  assert.equal(updated.endReason, "accepted");

  const analyses = await appendAnalysis(
    { problemSlug: "two-sum", timestamp: 3500, why: "fresh" },
    { storageArea }
  );
  assert.equal(analyses.length, 1);
  assert.equal(
    await cacheActiveSession(newSession, { storageArea, cacheArea }),
    true
  );
});

test("whenIdle waits for an in-flight storage write to settle", async () => {
  const base = createMockStorageArea();
  let releaseGate;
  const gate = new Promise((resolve) => {
    releaseGate = resolve;
  });
  let setStarted = false;
  const storageArea = {
    ...base,
    async set(obj) {
      setStarted = true;
      await gate;
      return base.set(obj);
    },
  };

  const pending = upsertSession(
    { id: "sess_slow", problemSlug: "two-sum", startedAt: 100, snapshots: [] },
    { storageArea }
  );
  let spins = 0;
  while (!setStarted && spins < 100) {
    await Promise.resolve();
    spins += 1;
  }
  assert.equal(setStarted, true);

  let idle = false;
  const idlePromise = whenIdle().then(() => {
    idle = true;
  });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(idle, false, "whenIdle must not resolve before the write settles");

  releaseGate();
  await pending;
  await idlePromise;
  assert.equal(idle, true);
  const sessions = await getProblemSessions("two-sum", { storageArea });
  assert.equal(sessions.length, 1);
});

test("erase-all deletion and marker ensure erased sessions never resume", async () => {
  const storageArea = createMockStorageArea();
  const erasedSession = {
    id: "sess_erased",
    problemSlug: "two-sum",
    startedAt: 1000,
    lastCode: "same editor code",
    initialCode: "",
    snapshots: [{ index: 0, diff: "+old edit" }],
    verdicts: [],
  };
  await upsertSession(erasedSession, { storageArea });

  const erasedAt = 2000;
  await storageArea.set({ [ERASE_MARKER_KEY]: erasedAt });

  // Mirrors background.eraseAllData(): remove every per-problem key.
  const all = await storageArea.get(null);
  const problemKeys = Object.keys(all).filter((key) =>
    key.startsWith("lc_bisect_problem:")
  );
  await storageArea.remove(problemKeys);

  const afterDelete = await getProblemSessions("two-sum", { storageArea });
  assert.deepEqual(afterDelete, []);
  const markerAfterDelete = await readEraseMarker(storageArea);
  assert.equal(markerAfterDelete, erasedAt);
  assert.equal(
    findResumableSession(afterDelete, {
      slug: "two-sum",
      editorCode: erasedSession.lastCode,
      erasedAt: markerAfterDelete,
    }),
    null
  );

  // If deletion partially failed and the old row remains, the marker still blocks it.
  await storageArea.set({ "lc_bisect_problem:two-sum": [erasedSession] });
  const leftover = await getProblemSessions("two-sum", { storageArea });
  assert.equal(leftover.length, 1);
  assert.equal(
    findResumableSession(leftover, {
      slug: "two-sum",
      editorCode: erasedSession.lastCode,
      erasedAt: await readEraseMarker(storageArea),
    }),
    null
  );

  // A genuinely new post-erase session with matching code remains resumable.
  const newSession = {
    ...erasedSession,
    id: "sess_new",
    startedAt: 3000,
    snapshots: [],
  };
  await upsertSession(newSession, { storageArea });
  const current = await getProblemSessions("two-sum", { storageArea });
  assert.equal(
    findResumableSession(current, {
      slug: "two-sum",
      editorCode: newSession.lastCode,
      erasedAt: await readEraseMarker(storageArea),
    }).id,
    "sess_new"
  );
});
