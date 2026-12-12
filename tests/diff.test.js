const test = require("node:test");
const assert = require("node:assert/strict");
const { computeLineDiff } = require("../src/diff.js");

test("identical text reports no change", () => {
  const res = computeLineDiff("int x = 1;\nreturn x;", "int x = 1;\nreturn x;");
  assert.equal(res.changed, false);
  assert.equal(res.patch, "");
  assert.equal(res.linesAdded, 0);
  assert.equal(res.linesRemoved, 0);
});

test("CRLF vs LF with identical content reports no change", () => {
  const res = computeLineDiff("a\r\nb\r\n", "a\nb\n");
  assert.equal(res.changed, false);
});

test("computes added, removed, and modified lines with unified hunk header", () => {
  const prev = ["class Solution {", "public:", "  int solve() {", "    return 0;", "  }", "};"].join("\n");
  const next = ["class Solution {", "public:", "  int solve() {", "    int ans = 42;", "    return ans;", "  }", "};"].join("\n");

  const res = computeLineDiff(prev, next);
  assert.equal(res.changed, true);
  assert.equal(res.linesAdded, 2);
  assert.equal(res.linesRemoved, 1);
  assert.match(res.patch, /^@@ -\d+,\d+ \+\d+,\d+ @@/);
  assert.match(res.patch, /-    return 0;/);
  assert.match(res.patch, /\+    int ans = 42;/);
  assert.match(res.patch, /\+    return ans;/);
});

test("separates distant changes into distinct hunks", () => {
  const base = Array.from({ length: 15 }, (_, i) => `line ${i + 1}`);
  const edited = [...base];
  edited[0] = "line 1 edited";
  edited[14] = "line 15 edited";

  const res = computeLineDiff(base.join("\n"), edited.join("\n"));
  assert.equal(res.changed, true);
  assert.equal(res.linesAdded, 2);
  assert.equal(res.linesRemoved, 2);
  const hunkCount = (res.patch.match(/^@@ /gm) || []).length;
  assert.equal(hunkCount, 2);
});

test("handles empty to non-empty and back", () => {
  const add = computeLineDiff("", "a\nb");
  assert.equal(add.changed, true);
  assert.equal(add.linesAdded, 2);
  assert.equal(add.linesRemoved, 0);

  const del = computeLineDiff("a\nb", "");
  assert.equal(del.changed, true);
  assert.equal(del.linesAdded, 0);
  assert.equal(del.linesRemoved, 2);
});
