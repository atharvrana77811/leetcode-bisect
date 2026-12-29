# Sample sessions (harness smoke test)

These 4 small synthetic sessions + labels let contributors run the evaluation
harness out of the box:

```bash
node scripts/eval.js --sessions samples/sessions.json --labels samples/labels.json --dry-run
```

- `sessions.json` uses the same export shape as **Export all sessions**.
- `labels.json` maps each `sessionId` to the hand-labeled `firstBadSnapshotIndex`
  (the true first bad edit). `sess_sample_twosum_1` label is `1` even though the
  failing verdict was attached at snapshot `2`, because snapshot 2 introduced the
  second bug.
- These are fixtures, **not** real user sessions and **not** part of the ≥10/20
  accuracy gate. Collect 20 real labeled sessions (see `TESTING.md` M5) for that.

To score them live:

```bash
GEMINI_API_KEY=... node scripts/eval.js --sessions samples/sessions.json --labels samples/labels.json --out eval-results.json
```
