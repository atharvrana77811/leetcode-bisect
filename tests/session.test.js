const test = require("node:test");
const assert = require("node:assert/strict");
const diffLib = require("../src/diff.js");
const { createSessionRecorder, exportSessionJson } = require("../src/session.js");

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
