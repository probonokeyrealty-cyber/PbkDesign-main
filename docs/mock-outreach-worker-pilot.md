# Mock outreach worker pilot

This disposable test fixture uses synthetic leads and writes only mock receipts.
It has no carrier or email SDK, and its database binding comes from the isolated
Postgres harness, not an environment variable or a manually chosen URL.

- The operator approves a synthetic lane through PBK's existing approval API.
- The worker polls that lane, takes one job at a time, and checks the same
  approval, scope, consent, window, budget, and stop state on each attempt.
- Requesting worker shutdown or reaching the run deadline stops new claims.
  It does not cancel an in-flight transaction or disable the lane for other workers.
- Use the lane's saved stop to block future dispatches across all workers. It
  does not undo a mock receipt that was committed before the stop.
- A worker error ends the loop. An unfinished job becomes eligible again after
  its lease expires. The mock receipt and completed state commit together.

Run locally with the disposable Postgres image already available:

```sh
node --test --test-concurrency=1 scripts/pbk-mock-outreach-worker.node-test.mjs scripts/pbk-outreach-autonomy-pilot.node-test.mjs scripts/pbk-outreach-postgres.node-test.mjs
```

The branch-only Mock Outreach Postgres Staging workflow runs the same command on
a disposable runner. Neither path installs a permanent service, enables an
actual sender, or changes production approval rules.
