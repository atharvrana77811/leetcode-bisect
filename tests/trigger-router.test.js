const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createTriggerRouter,
  planVerdictDelivery,
  slugFromUrl,
  isEventBeforeErase,
} = require("../src/trigger-router.js");
const { applyVerdictToSession } = require("../src/session.js");

test("slugFromUrl extracts problem slugs and ignores non-problem URLs", () => {
  assert.equal(slugFromUrl("https://leetcode.com/problems/two-sum/submit/"), "two-sum");
  assert.equal(slugFromUrl("https://leetcode.com/problems/valid-parentheses/description/"), "valid-parentheses");
  assert.equal(slugFromUrl("https://leetcode.com/submissions/detail/123/"), null);
  assert.equal(slugFromUrl(""), null);
});

test("router resolves verdict by triggerId even after route context changes", () => {
  const router = createTriggerRouter();
  router.recordStart(
    {
      triggerId: "trg_1",
      kind: "submit",
      url: "https://leetcode.com/problems/two-sum/submit/",
      pageUrl: "https://leetcode.com/problems/two-sum/",
      startedAt: 1000,
    },
    { sessionId: "sess_a", boundary: 2 }
  );
  router.recordStart(
    {
      triggerId: "trg_2",
      kind: "run",
      url: "https://leetcode.com/problems/valid-palindrome/interpret_solution/",
      pageUrl: "https://leetcode.com/problems/valid-palindrome/",
      startedAt: 2000,
    },
    { sessionId: "sess_b", boundary: 0 }
  );

  const ctx = router.resolveVerdict({
    triggerId: "trg_1",
    originSlug: "two-sum",
    originUrl: "https://leetcode.com/problems/two-sum/",
    sourceType: "submit",
    triggeredAt: 1000,
  });
  assert.equal(ctx.sessionId, "sess_a");
  assert.equal(ctx.slug, "two-sum");
  assert.equal(ctx.boundary, 2);
});

test("router resolves origin slug without triggerId and ignores mismatched slug", () => {
  const router = createTriggerRouter();
  router.recordStart(
    {
      triggerId: "trg_a",
      kind: "run",
      url: "https://leetcode.com/problems/two-sum/interpret_solution/",
      startedAt: 500,
    },
    { sessionId: "sess_a", boundary: 1 }
  );

  const bySlug = router.resolveVerdict({
    originSlug: "two-sum",
    sourceType: "run",
    triggeredAt: 500,
  });
  assert.equal(bySlug.triggerId, "trg_a");

  const wrongSlug = router.resolveVerdict({
    triggerId: "trg_a",
    originSlug: "three-sum",
    sourceType: "run",
    triggeredAt: 500,
  });
  assert.equal(wrongSlug, null);
});

test("planVerdictDelivery keeps active session and passes submission-start boundary", () => {
  const router = createTriggerRouter();
  router.recordStart(
    { triggerId: "trg_1", kind: "submit", slug: "two-sum", startedAt: 100 },
    { sessionId: "sess_1", boundary: 4 }
  );
  const plan = planVerdictDelivery({
    event: { triggerId: "trg_1", originSlug: "two-sum", sourceType: "submit" },
    router,
    active: { slug: "two-sum", sessionId: "sess_1" },
  });
  assert.equal(plan.target, "active");
  assert.deepEqual(plan.boundaryOptions, { snapshotIndex: 4 });
});

test("planVerdictDelivery routes to origin stored session when active session moved on", () => {
  const router = createTriggerRouter();
  router.recordStart(
    { triggerId: "trg_1", kind: "submit", slug: "two-sum", startedAt: 100 },
    { sessionId: "sess_origin", boundary: 2 }
  );
  const plan = planVerdictDelivery({
    event: { triggerId: "trg_1", originSlug: "two-sum", sourceType: "submit" },
    router,
    active: { slug: "valid-palindrome", sessionId: "sess_other" },
  });
  assert.equal(plan.target, "stored");
  assert.equal(plan.slug, "two-sum");
  assert.equal(plan.sessionId, "sess_origin");
  assert.deepEqual(plan.boundaryOptions, { snapshotIndex: 2 });
});

test("planVerdictDelivery never creates a session when no trigger or active session matches", () => {
  const router = createTriggerRouter();
  const plan = planVerdictDelivery({
    event: { originSlug: "two-sum", sourceType: "run", triggeredAt: 100 },
    router,
    active: null,
  });
  assert.equal(plan.target, "none");
});

test("late Run after Accepted submit is rejected and cannot resurrect a session", () => {
  const router = createTriggerRouter();
  router.recordStart(
    { triggerId: "trg_run", kind: "run", slug: "two-sum", startedAt: 100 },
    { sessionId: "sess_1", boundary: 1 }
  );
  router.recordStart(
    { triggerId: "trg_submit", kind: "submit", slug: "two-sum", startedAt: 200 },
    { sessionId: "sess_1", boundary: 1 }
  );

  const plan = planVerdictDelivery({
    event: {
      triggerId: "trg_run",
      originSlug: "two-sum",
      originUrl: "https://leetcode.com/problems/two-sum/",
      sourceType: "run",
      triggeredAt: 100,
    },
    router,
    // Accepted submit already ended the recorder.
    active: null,
  });
  assert.equal(plan.target, "stored");
  assert.equal(plan.sessionId, "sess_1");

  const acceptedSession = {
    id: "sess_1",
    problemSlug: "two-sum",
    startedAt: 50,
    endedAt: 250,
    endReason: "accepted",
    snapshots: [{ index: 0 }],
    verdicts: [{ verdict: "Accepted", source: "submit", snapshotIndex: 1 }],
  };
  const lateRun = applyVerdictToSession(
    acceptedSession,
    { verdict: "Wrong Answer", source: "run", submissionId: "runcode_1" },
    plan.boundaryOptions
  );
  assert.equal(lateRun, null);
});

test("stored verdict attaches to navigation-ended origin session with boundary pin", () => {
  const endedByNav = {
    id: "sess_1",
    problemSlug: "two-sum",
    startedAt: 50,
    endedAt: 300,
    endReason: "navigation",
    snapshots: [{ index: 0 }, { index: 1 }, { index: 2 }],
    verdicts: [],
  };
  const applied = applyVerdictToSession(
    endedByNav,
    { verdict: "Wrong Answer", source: "submit", snapshotIndex: null },
    { snapshotIndex: 1 }
  );
  assert.ok(applied);
  assert.equal(applied.verdict.snapshotIndex, 1);
  assert.equal(applied.session.verdicts.length, 1);
  assert.equal(applied.session.endReason, "navigation");
});

test("isEventBeforeErase compares timestamps against a positive marker", () => {
  assert.equal(isEventBeforeErase(100, 200), true);
  assert.equal(isEventBeforeErase(200, 200), false);
  assert.equal(isEventBeforeErase(300, 200), false);
  assert.equal(isEventBeforeErase(null, 200), false);
  assert.equal(isEventBeforeErase(100, 0), false);
});
