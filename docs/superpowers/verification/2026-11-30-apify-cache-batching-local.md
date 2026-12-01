# Saved-Dataset Cache Batching: Local Verification

Status: implementation and independent-review fixes verified locally. Final complete unit run passed. Not released or approved for live cache resume.

## Scope

- Original local verification: branch `codex/apify-cache-batching-20261130`, based on `c791fd4f1bb38c3803a248dce8522d06e283f6a4`; subsequently preserved in local commit `e59f61e2`.
- Revision-bound shared snapshots; non-coalescing cache barriers; detached staging; conditional per-key publication; reserved capacity; direct-operator-only batch/proof/recovery modes.
- Shared Node validation/canonicalization, dry PowerShell normalization export, metadata-only saved progress, explicit held-operation recovery and final read-only all-key reconciliation.
- No new dependencies, schema migrations, agent tools, or Ava write authority.

## Verified

- 159/159 targeted node tests passed serially, zero skipped or cancelled (83.256 seconds).
- All 35 original SQL/runtime safety cases retained and passing with explicit revision fixtures.
- Real PostgreSQL-compatible integration: one canonical save for 25 listings using the actual bridge entry builder; lead, draft, approval and Rex-event sentinels unchanged.
- Synthetic 192-record client run: eight changed-batch saves instead of 192 single-record saves. This verifies write counts, not hosted latency or the cause of database restarts.
- Lost acknowledgments, external revisions, queue expiry/backpressure, capacity races, tracked/untracked manual collisions, invalid confirmations, malformed receipts and explicit recovery tested.
- Original six PowerShell sync regressions plus two dry-export safeguards pass; saved-run runner tests preserve reservation time, charge cap, provider completeness and no-Actor resume.
- Four independent-review findings reproduced and fixed: conflict readiness, final reconciliation, receipt contradictions and cache-order false conflicts.
- Targeted ESLint: zero warnings/errors. Bridge syntax and whitespace checks pass.
- No-fallback and bootstrap recovery smoke checks pass. Static Docker packaging check passes (235 imports, 150 files); no image or application build was performed.

## Full Unit Comparison

- Immutable pre-change baseline: 99/100 suites passed; 2729 passed, one failed, 13 skipped (2743 total), 2569.717 seconds.
- Baseline failure: `bounded-census-scale.test.mjs:36` returned `coverage_operation_abandoned` instead of `coverage_source_bootstrap_incomplete`.
- Final aligned run: 100/100 suites passed; 2730 passed, 13 skipped (2743 total), 1609.906 seconds. It uses the original assertions/deadlines, Node GC between files, stripped credential-like environment variables and an outbound-network guard. The baseline census abandonment did not recur.
- An intermediate full run exposed two stale test fixtures, not waived failures: the whole-bridge local fingerprint and the controlled-loop baseline mock. Both were updated without changing production source or deadlines; their complete 49/49 checks and the final complete suite passed. Earlier interrupted runs are not passing evidence.
- Execution logs, RED/GREEN records, source fingerprints and all rulings are retained under `.superpowers/sdd/2026-11-30-apify-cache-batching/`.
- Final evidence: `all-node-final-serial.log`, `unit-fixture-final.log`, `unit-final-aligned.log` and `aligned-source-fingerprints.json` (24 changed/new script and Docker files).

## Boundaries And Release Blockers

- No build, commit, push, deployment, live cache write/resume, Actor run, billing change, lead edit, call, message or outreach occurred in this implementation phase.
- Netlify, demo/investor sites, production drafts and lead data were not touched. Their current hosted settings were not re-certified during this local-only task.
- Live Postgres restart causes and hosted stability remain unverified. External canonical-row changes deliberately block the writer rather than silently adopt a new revision.
- Existing stale-lock and top-level `starting` crash recovery were not changed or certified. No automatic lock deletion or Actor retry was added.
- Same-capture detail backfill remains explicitly disabled in the new protocol. Capacity skips remain explicit; they never imply application of absent data.
- A separately authorized release must verify healthy Postgres, private Netlify production/previews, operator-only capability and durable reconciliation before any saved-dataset resume. Never launch another Actor to recover this dataset.

## Draft PR Preparation

- Follow-up authorization permits committing, pushing and opening a draft PR to `main`, but not merging, deploying, sending, or starting another Actor.
- Branch `codex/cache-batching-draft-20261130` starts from current `main` at `1126eea0`; only the cache-batching patch is transplanted. Seven unrelated earlier local release commits are excluded.
- Current-main Calendar and other existing changes are preserved. The only transplant conflict was the literal whole-bridge fingerprint; its assertion is retained and pinned to the combined local source, not treated as deployment evidence.
- The 100-suite result above belongs to the original verification snapshot. Current-main integration checks are recorded separately below; CI must evaluate the draft PR itself.
- Netlify metadata reports SSO team login required for all pbkcenter deploys; no visitor-access setting was changed. Commit messages retain `[skip netlify] [skip render] [skip preview]` and no auto-merge labels are requested.
- Current-main integration: all 159 node regressions passed (133.106 seconds), plus all 49 checks in the two affected unit suites (35.086 seconds), with synthetic data and outbound traffic blocked.
- Current-main no-fallback and syntax checks pass; static Docker import validation passes (229 imports, 148 files). The full unit suite is not represented as rerun on this newer main base; draft PR CI remains the next full-tree check.
