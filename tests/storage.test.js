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
  ANALYSES_KEY,
} = require("../src/storage.js");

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
