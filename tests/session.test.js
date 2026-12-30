const test = require("node:test");
const assert = require("node:assert/strict");
const diffLib = require("../src/diff.js");
const {
  createSessionRecorder,
  applyVerdictToSession,
  findResumableSession,
  isSessionResumable,
  exportSessionJson,
  anonymizeSession,
  anonymizeSessionsForSharing,
  MAX_STORED_STATEMENT_CHARS,
} = require("../src/session.js");

function createFakeClock() {
  let time = 1000;
  let nextId = 1;
  const timers = new Map();

  return {
    now: () => time,
    scheduleTimer(fn, ms) {
      const id = nextId++;
      timers.set(id, { fn, runAt: time + ms });
      return id;
    },
    clearTimer(id) {
      timers.delete(id);
    },
    advanceBy(ms) {
      const target = time + ms;
      while (true) {
        let earliest = null;
        for (const [id, entry] of timers.entries()) {
          if (entry.runAt <= target && (!earliest || entry.runAt < earliest.runAt)) {
            earliest = { id, ...entry };
          }
        }
        if (!earliest) break;
        time = earliest.runAt;
        timers.delete(earliest.id);
        earliest.fn();
      }
      time = target;
    },
    pendingCount: () => timers.size,
  };
}

test("sets baseline without creating a fake diff for initial template load", () => {
  const clock = createFakeClock();
  const updates = [];
  const rec = createSessionRecorder({
    problemSlug: "two-sum",
    diffLib,
    now: clock.now,
    scheduleTimer: clock.scheduleTimer,
    clearTimer: clock.clearTimer,
    onSessionUpdate: (s, snap) => updates.push({ s, snap }),
  });

  // Matches LeetCode behavior: empty init followed quickly by starter template.
  rec.handleCodeUpdate("", "cpp", "init");
  rec.handleCodeUpdate("class Solution {\n};", "cpp", "change");

  clock.advanceBy(1999);
  assert.equal(rec.getSession().initialCode, null);

  clock.advanceBy(1);
  const session = rec.getSession();
  assert.equal(session.initialCode, "class Solution {\n};");
  assert.equal(session.snapshots.length, 0);
  assert.equal(updates.at(-1).snap, null);
});

test("non-empty init baseline cancels a stale empty-init timer", () => {
  const clock = createFakeClock();
  const rec = createSessionRecorder({
    problemSlug: "two-sum",
    diffLib,
    now: clock.now,
    scheduleTimer: clock.scheduleTimer,
    clearTimer: clock.clearTimer,
  });

  rec.handleCodeUpdate("", "cpp", "init");
  // Simulates a model swap/re-init before the empty-init debounce fires.
  rec.handleCodeUpdate("int solve() { return 0; }", "cpp", "init");
  assert.equal(rec.getSession().initialCode, "int solve() { return 0; }");

  clock.advanceBy(5000);
  const session = rec.getSession();
  assert.equal(session.snapshots.length, 0);
  assert.equal(session.initialCode, "int solve() { return 0; }");
});

test("debounces rapid typing into one snapshot after 2s pause", () => {
  const clock = createFakeClock();
  const rec = createSessionRecorder({
    problemSlug: "two-sum",
    diffLib,
    now: clock.now,
    scheduleTimer: clock.scheduleTimer,
    clearTimer: clock.clearTimer,
  });

  rec.handleCodeUpdate("int solve() {\n}", "cpp", "init");
  assert.equal(rec.getSession().initialCode, "int solve() {\n}");

  rec.handleCodeUpdate("int solve() {\n  return", "cpp", "change");
  clock.advanceBy(1000);
  rec.handleCodeUpdate("int solve() {\n  return 1;", "cpp", "change");
  clock.advanceBy(1000);
  rec.handleCodeUpdate("int solve() {\n  return 42;\n}", "cpp", "change");

  // Not yet 2s after last edit.
  clock.advanceBy(1999);
  assert.equal(rec.getSession().snapshots.length, 0);

  clock.advanceBy(1);
  const session = rec.getSession();
  assert.equal(session.snapshots.length, 1);
  assert.equal(session.snapshots[0].index, 0);
  assert.match(session.snapshots[0].diff, /\+  return 42;/);
});

test("suppresses no-op edit when code returns to last committed state before debounce", () => {
  const clock = createFakeClock();
  const rec = createSessionRecorder({
    problemSlug: "valid-parentheses",
    diffLib,
    now: clock.now,
    scheduleTimer: clock.scheduleTimer,
    clearTimer: clock.clearTimer,
  });

  rec.handleCodeUpdate("bool isValid() { return true; }", "cpp", "init");
  rec.handleCodeUpdate("bool isValid() { return false; }", "cpp", "change");
  clock.advanceBy(500);
  rec.handleCodeUpdate("bool isValid() { return true; }", "cpp", "change");

  clock.advanceBy(2500);
  assert.equal(rec.getSession().snapshots.length, 0);
});

test("endSession flushes pending edits and exportSessionJson serializes cleanly", () => {
  const clock = createFakeClock();
  const rec = createSessionRecorder({
    problemSlug: "merge-two-sorted-lists",
    diffLib,
    now: clock.now,
    scheduleTimer: clock.scheduleTimer,
    clearTimer: clock.clearTimer,
  });

  rec.handleCodeUpdate("ListNode* merge() {}", "cpp", "init");
  rec.handleCodeUpdate("ListNode* merge() { return nullptr; }", "cpp", "change");

  const finalSession = rec.endSession("leave");
  assert.equal(finalSession.endReason, "leave");
  assert.ok(finalSession.endedAt !== null);
  assert.equal(finalSession.snapshots.length, 1);
  assert.equal(clock.pendingCount(), 0);

  const parsed = JSON.parse(exportSessionJson(finalSession));
  assert.equal(parsed.problemSlug, "merge-two-sorted-lists");
  assert.equal(parsed.snapshots.length, 1);
});

test("problem context defaults to null and setProblemContext is first-wins per field", () => {
  const clock = createFakeClock();
  const updates = [];
  const rec = createSessionRecorder({
    problemSlug: "two-sum",
    diffLib,
    now: clock.now,
    scheduleTimer: clock.scheduleTimer,
    clearTimer: clock.clearTimer,
    onSessionUpdate: (s, snap, verdict) => updates.push({ s, snap, verdict }),
  });

  assert.equal(rec.getSession().problemTitle, null);
  assert.equal(rec.getSession().problemStatement, null);

  // Empty / whitespace / non-string captures are ignored and do not persist.
  assert.equal(rec.setProblemContext({ title: "  ", statement: "" }), false);
  assert.equal(rec.setProblemContext({ title: null, statement: 42 }), false);
  assert.equal(rec.setProblemContext(null), false);
  assert.equal(updates.length, 0);

  assert.equal(
    rec.setProblemContext({ title: " 1. Two Sum ", statement: "Given an array..." }),
    true
  );
  let session = rec.getSession();
  assert.equal(session.problemTitle, "1. Two Sum");
  assert.equal(session.problemStatement, "Given an array...");
  assert.equal(updates.length, 1);
  assert.equal(updates[0].snap, null);
  assert.equal(updates[0].s.problemTitle, "1. Two Sum");

  // First non-empty capture wins; a later capture cannot overwrite either field.
  assert.equal(
    rec.setProblemContext({ title: "Other Title", statement: "Other statement" }),
    false
  );
  session = rec.getSession();
  assert.equal(session.problemTitle, "1. Two Sum");
  assert.equal(session.problemStatement, "Given an array...");
  assert.equal(updates.length, 1);
});

test("setProblemContext fills fields independently and truncates stored statement", () => {
  const clock = createFakeClock();
  const rec = createSessionRecorder({
    problemSlug: "two-sum",
    problemTitle: "1. Two Sum",
    problemStatement: `  ${"x".repeat(MAX_STORED_STATEMENT_CHARS + 500)}  `,
    diffLib,
    now: clock.now,
    scheduleTimer: clock.scheduleTimer,
    clearTimer: clock.clearTimer,
  });

  const session = rec.getSession();
  assert.equal(session.problemTitle, "1. Two Sum");
  assert.equal(session.problemStatement.length, MAX_STORED_STATEMENT_CHARS);

  // Statement already-filled is kept; title was given at creation, nothing changes.
  assert.equal(rec.setProblemContext({ title: "2. Other", statement: "short" }), false);
  assert.equal(rec.getSession().problemStatement.length, MAX_STORED_STATEMENT_CHARS);

  // Ended sessions no longer accept context.
  const rec2 = createSessionRecorder({
    problemSlug: "valid-parentheses",
    diffLib,
    now: clock.now,
    scheduleTimer: clock.scheduleTimer,
    clearTimer: clock.clearTimer,
  });
  rec2.endSession("leave");
  assert.equal(rec2.setProblemContext({ title: "T", statement: "S" }), false);
  assert.equal(rec2.getSession().problemTitle, null);

  const parsed = JSON.parse(exportSessionJson(rec2.getSession()));
  assert.equal(parsed.problemTitle, null);
  assert.equal(parsed.problemStatement, null);
});

test("anonymize removes the problem statement while keeping eval-relevant fields", () => {
  const session = {
    id: "s1",
    problemSlug: "two-sum",
    problemTitle: "1. Two Sum",
    problemStatement: "copyrighted statement",
    snapshots: [{ index: 0, diff: "+a" }],
    verdicts: [{ verdict: "Wrong Answer" }],
  };
  const anon = anonymizeSession(session);
  assert.equal(anon.problemStatement, null);
  assert.equal(anon.anonymized, true);
  assert.equal(anon.id, "s1");
  assert.equal(anon.snapshots.length, 1);
  assert.equal(session.problemStatement, "copyrighted statement", "input not mutated");

  const grouped = anonymizeSessionsForSharing({ "two-sum": [session] });
  assert.equal(grouped["two-sum"][0].problemStatement, null);
  assert.equal(anonymizeSessionsForSharing([session])[0].problemStatement, null);
  assert.equal(anonymizeSessionsForSharing(session).problemStatement, null);
  assert.equal(MAX_STORED_STATEMENT_CHARS, 1500);
});

test("recordVerdict flushes pending edits, attaches snapshotIndex, and ends only on Accepted submit", () => {
  const clock = createFakeClock();
  const updates = [];
  const rec = createSessionRecorder({
    problemSlug: "3sum-closest",
    diffLib,
    now: clock.now,
    scheduleTimer: clock.scheduleTimer,
    clearTimer: clock.clearTimer,
    onSessionUpdate: (s, snap, verdict) => updates.push({ s, snap, verdict }),
  });

  rec.handleCodeUpdate("int solve() { return 0; }", "cpp", "init");
  // User edits and clicks Run/Submit within 500ms (before 2s debounce expires).
  rec.handleCodeUpdate("int solve() { return -4; }", "cpp", "change");
  clock.advanceBy(500);

  const wa = rec.recordVerdict({
    verdict: "Wrong Answer",
    source: "submit",
    failingCase: { input: "1", expectedOutput: "2", actualOutput: "-4", error: null },
  });
  assert.equal(wa.snapshotIndex, 0);
  assert.equal(rec.getSession().endedAt, null);
  assert.equal(rec.getSession().snapshots.length, 1);

  // Accepted from sample Run keeps session open.
  const runOk = rec.recordVerdict({ verdict: "Accepted", source: "run", failingCase: null });
  assert.equal(runOk.snapshotIndex, 0);
  assert.equal(rec.getSession().endedAt, null);

  // Accepted from Submit ends the session.
  rec.handleCodeUpdate("int solve() { return 2; }", "cpp", "change");
  const subOk = rec.recordVerdict({ verdict: "Accepted", source: "submit", failingCase: null });
  assert.equal(subOk.snapshotIndex, 1);
  assert.equal(rec.getSession().endReason, "accepted");
  assert.ok(rec.getSession().endedAt !== null);
  assert.equal(rec.getSession().verdicts.length, 3);
});

test("submission boundary pins verdict snapshot and typing while polling is not blamed", () => {
  const clock = createFakeClock();
  const rec = createSessionRecorder({
    problemSlug: "3sum-closest",
    diffLib,
    now: clock.now,
    scheduleTimer: clock.scheduleTimer,
    clearTimer: clock.clearTimer,
  });

  rec.handleCodeUpdate("int solve() { return 0; }", "cpp", "init");
  rec.handleCodeUpdate("int solve() { return 1; }", "cpp", "change");
  clock.advanceBy(2000);
  assert.equal(rec.getSession().snapshots.length, 1);

  // User edits again and immediately clicks Submit (pending debounce not committed yet).
  rec.handleCodeUpdate("int solve() { return 2; }", "cpp", "change");
  // Submission starts: content flushes to capture the submitted snapshot boundary.
  rec.flush();
  assert.equal(rec.getSession().snapshots.length, 2);
  const boundary = rec.getSession().snapshots.length - 1;

  // User keeps typing while LeetCode polls; this commits another snapshot later.
  rec.handleCodeUpdate("int solve() { return 3; }", "cpp", "change");
  clock.advanceBy(2000);
  assert.equal(rec.getSession().snapshots.length, 3);

  const wa = rec.recordVerdict(
    {
      verdict: "Wrong Answer",
      source: "submit",
      failingCase: { input: "1", expectedOutput: "2", actualOutput: "2", error: null },
    },
    { snapshotIndex: boundary }
  );
  assert.equal(wa.snapshotIndex, 1);
  assert.equal(rec.getSession().snapshots[1].index, 1);
});

test("Accepted submit with boundary drops pending typing instead of committing it", () => {
  const clock = createFakeClock();
  const rec = createSessionRecorder({
    problemSlug: "two-sum",
    diffLib,
    now: clock.now,
    scheduleTimer: clock.scheduleTimer,
    clearTimer: clock.clearTimer,
  });

  rec.handleCodeUpdate("a", "cpp", "init");
  rec.handleCodeUpdate("b", "cpp", "change");
  clock.advanceBy(2000);
  rec.handleCodeUpdate("c", "cpp", "change");
  rec.flush();
  const boundary = rec.getSession().snapshots.length - 1;
  assert.equal(boundary, 1);

  // Typing during the Accepted check poll stays pending; it must be dropped.
  rec.handleCodeUpdate("d", "cpp", "change");
  const accepted = rec.recordVerdict(
    { verdict: "Accepted", source: "submit", failingCase: null },
    { snapshotIndex: boundary }
  );
  assert.equal(accepted.snapshotIndex, 1);
  assert.equal(rec.getSession().snapshots.length, 2);
  assert.equal(clock.pendingCount(), 0);
  assert.equal(rec.getSession().endReason, "accepted");
});

test("discard cancels pending debounce without persisting or ending the session", () => {
  const clock = createFakeClock();
  const updates = [];
  const rec = createSessionRecorder({
    problemSlug: "two-sum",
    diffLib,
    now: clock.now,
    scheduleTimer: clock.scheduleTimer,
    clearTimer: clock.clearTimer,
    onSessionUpdate: (s, snap) => updates.push({ s, snap }),
  });

  rec.handleCodeUpdate("a", "cpp", "init");
  rec.handleCodeUpdate("b", "cpp", "change");
  assert.equal(clock.pendingCount(), 1);
  const before = updates.length;

  rec.discard();
  clock.advanceBy(5000);
  assert.equal(rec.getSession().snapshots.length, 0);
  assert.equal(updates.length, before);
  assert.equal(rec.getSession().endedAt, null);
});

test("applyVerdictToSession rejects late verdicts after Accepted submit", () => {
  const session = {
    id: "sess_1",
    problemSlug: "two-sum",
    startedAt: 100,
    endedAt: 500,
    endReason: "accepted",
    snapshots: [{ index: 0 }],
    verdicts: [{ verdict: "Accepted", source: "submit", snapshotIndex: 0 }],
  };
  assert.equal(
    applyVerdictToSession(session, { verdict: "Runtime Error", source: "run" }),
    null
  );
});

test("resumes a stored session when lastCode matches and keeps its snapshots", () => {
  const clock = createFakeClock();
  const original = createSessionRecorder({
    problemSlug: "two-sum",
    diffLib,
    now: clock.now,
    scheduleTimer: clock.scheduleTimer,
    clearTimer: clock.clearTimer,
  });

  original.handleCodeUpdate("class Solution { }", "cpp", "init");
  original.handleCodeUpdate("class Solution { int a; }", "cpp", "change");
  clock.advanceBy(2000);
  original.handleCodeUpdate("class Solution { int answer; }", "cpp", "change");
  clock.advanceBy(2000);

  const stored = original.endSession("leave");
  assert.equal(stored.snapshots.length, 2);
  assert.equal(typeof stored.lastCode, "string");

  const resumed = createSessionRecorder({
    problemSlug: "two-sum",
    diffLib,
    resumeSession: stored,
    now: clock.now,
    scheduleTimer: clock.scheduleTimer,
    clearTimer: clock.clearTimer,
  });

  const restored = resumed.getSession();
  assert.equal(restored.id, stored.id);
  assert.equal(restored.startedAt, stored.startedAt);
  assert.equal(restored.initialCode, stored.initialCode);
  assert.equal(restored.lastCode, stored.lastCode);
  assert.equal(restored.snapshots.length, 2);
  assert.deepEqual(
    restored.snapshots.map((s) => s.index),
    [0, 1]
  );
  assert.equal(restored.endedAt, null);
  assert.equal(restored.endReason, null);

  // The reload's initial CODE_STATE replays the same buffer; it must not create
  // a duplicate baseline/diff or renumber the preserved timeline.
  resumed.handleCodeUpdate(stored.lastCode, "cpp", "session-init");
  clock.advanceBy(5000);
  assert.equal(resumed.getSession().snapshots.length, 2);

  // New edits continue the same snapshot indices.
  resumed.handleCodeUpdate(`${stored.lastCode}\n// one more edit`, "cpp", "change");
  clock.advanceBy(2000);
  const afterEdit = resumed.getSession();
  assert.equal(afterEdit.snapshots.length, 3);
  assert.equal(afterEdit.snapshots[2].index, 2);
});

test("findResumableSession matches normalized lastCode and skips accepted sessions", () => {
  const base = {
    id: "sess_match",
    problemSlug: "two-sum",
    startedAt: 100,
    lastCode: "const answer = 42;",
    initialCode: "",
    snapshots: [{ index: 0, diff: "+answer" }],
    verdicts: [],
  };

  assert.equal(
    findResumableSession([base], {
      slug: "two-sum",
      editorCode: "const answer = 42;",
    }).id,
    "sess_match"
  );
  assert.equal(
    findResumableSession([base], {
      slug: "two-sum",
      editorCode: "const answer = 43;",
    }),
    null
  );
  assert.equal(
    findResumableSession([base], {
      slug: "other-slug",
      editorCode: base.lastCode,
    }),
    null
  );

  // CRLF/LF differences are line-ending normalization, not a different edit.
  const windowsSession = { ...base, id: "sess_crlf", lastCode: "a\r\nb" };
  assert.equal(
    findResumableSession([windowsSession], {
      slug: "two-sum",
      editorCode: "a\nb",
    }).id,
    "sess_crlf"
  );

  const acceptedByReason = { ...base, id: "sess_accepted_reason", endReason: "accepted" };
  const acceptedByVerdict = {
    ...base,
    id: "sess_accepted_verdict",
    verdicts: [{ verdict: "Accepted", source: "submit", snapshotIndex: 0 }],
  };
  assert.equal(
    findResumableSession([acceptedByReason, acceptedByVerdict], {
      slug: "two-sum",
      editorCode: base.lastCode,
    }),
    null
  );
});

test("erase marker and explicit erasedAt prevent erased sessions from resuming", () => {
  const oldSession = {
    id: "sess_before_erase",
    problemSlug: "two-sum",
    startedAt: 1000,
    endedAt: 1500,
    lastCode: "same current code",
    initialCode: "",
    snapshots: [{ index: 0, diff: "+old" }],
    verdicts: [],
  };
  const options = { slug: "two-sum", editorCode: "same current code" };

  assert.equal(
    findResumableSession([oldSession], { ...options, erasedAt: 2000 }),
    null,
    "sessions started before the erase marker cannot resume"
  );
  assert.equal(
    isSessionResumable({ ...oldSession, erasedAt: 1800 }, options),
    false,
    "an explicit erasedAt marker on the session also blocks resume"
  );

  const newSession = {
    ...oldSession,
    id: "sess_after_erase",
    startedAt: 3000,
    endedAt: null,
  };
  assert.equal(
    findResumableSession([oldSession, newSession], {
      ...options,
      erasedAt: 2000,
    }).id,
    "sess_after_erase"
  );
});
