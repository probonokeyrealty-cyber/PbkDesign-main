# Saved-Dataset Cache Batching Implementation Plan

> **For agentic workers:** REQUIRED WORKFLOW: Use superpowers:subagent-driven-development to implement this plan task-by-task after review. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reduce the saved 90210 refresh's canonical-state write amplification while retaining cache/lead/draft safeguards and durable completion proof.

**Architecture:** First bind the shared canonical snapshot writer to its actual baseline revision and add detached cache staging through the existing queue. Then extend the existing authenticated property-cache HTTP handler, reusing cache-entry construction. Keep batch/proof/recovery modes out of Ava's tool catalog and return compact database-confirmed receipts.

**Tech Stack:** Existing Node.js ESM runtime, `pg`, native `node:test`, existing PGlite tests, PowerShell 7 sync adapter, native Codex MCP OAuth runner. No dependencies or migrations.

**Spec:** `docs/superpowers/specs/2026-11-30-apify-cache-batching-design.md`

**Status:** Completed and verified on the original local snapshot: 159/159 node regressions, 49/49 adapted fixture checks, and 100/100 unit suites (2730 passed, 13 skipped). Independent-review findings were reproduced and fixed. Follow-up authorization permits commit, push and a draft PR only; no merge, deployment, live writes, sends or Actor runs. See the verification receipt for current-main PR integration checks.

**Review:** Design blockers and the capacity race were resolved before approval. The implementation now has revision-bound writes, detached staging, per-key tracked publication, explicit recovery, and a shared Node batch client. Review/test evidence is recorded in the local execution ledger; local test success does not authorize a hosted release or cache write.

## Global Constraints

- No new Actor run, provider scraping, lead import, call, message, external notification, automatic deployment, or billing change.
- Netlify staff production and previews remain private; demo/investor sites are unchanged.
- Preserve existing query, statement, operation, HTTP, and runner deadlines and existing retry bounds. No timeout inflation or outer POST retry loop.
- Use only synthetic fixtures for implementation verification. No live cache writes during local implementation.
- Preserve the single-record API and Ava's existing tool schemas/authority.
- Batch bounds: 1-25 records, 256 KiB, ZIP `90210`, existing capacity 320. Enforce source/provider/status as `apify-for-sale`/`apify`/`listing-only`.
- No whole-state rollback after an ambiguous save; do not use cached state as durable proof.

## Review Focus

- A concurrent manual cache update must survive batch failure/reconciliation; Task 2 tests this.
- A cached record following a failed save must not be counted unchanged without durable proof; Tasks 2 and 3 test this.
- Misleading health or malformed receipts must stop client application without per-record fallback; Task 3 tests this.
- Capacity decisions must preserve all existing identities and newer evidence, including normalized-address collisions; Task 1 tests this.
- The generic agent invocation path must not gain batch-write authority; Task 2 tests this.

## Expanded Scope And Safety Gate

The expanded spec now defines revision binding, detached staging, conditional publication, a write barrier on ambiguous outcomes, and explicit operator recovery. Task 0 is a mandatory prerequisite, not a follow-up optimization. A simple batch wrapper around current `persistState(state)` is rejected. Review the larger change before implementation; a successful local test does not authorize deployment or actual cache resume.

## Workspace And File Map

Prepare execution in a new isolated `codex/` branch from the reviewed release baseline, not by resetting the dirty primary checkout. Follow the worktree skill when execution is approved.

Primary checkout: `C:/Users/Dell/Documents/New project 2/PbkDesign-main` contains the runner's live local status and the six-test sync fixes. Do not copy `.pbk-local`, credentials, exports, unrelated dirty files, or real datasets into the implementation worktree. Read its diff and carry forward only reviewed changes to the sync script and its synthetic test.

Release worktree source: `C:/Users/Dell/.codex/worktrees/analyzer-claim-verification/PbkDesign-main` contains the currently reviewed snapshot helper and runtime regression tests.

Proposed implementation files:

- Create `scripts/state-persistence-coordinator.mjs` and `scripts/state-persistence-coordinator.node-test.mjs`: anchored revision, immutable active payload, detached batch, and explicit recovery state machine over the existing queue.
- Modify `scripts/background-persistence.mjs` and extend `scripts/background-persistence.test.mjs`: non-coalescing barriers while retaining normal coalescing/legacy API behavior.
- Modify `scripts/postgres-state-snapshot.mjs` and extend its node tests: explicit expected-version input and confirmed version output; add read-only exact snapshot proof.
- Create `scripts/property-cache-listing-batch.mjs`: pure validation, hashing, preservation/capacity planning, and receipt comparison.
- Create `scripts/property-cache-listing-batch.node-test.mjs`: pure planner tests.
- Create `scripts/property-cache-listing-batch-runtime.node-test.mjs`: extracted-handler/PGlite integration tests; no bridge startup or real sockets/providers.
- Modify `scripts/openclaw-local-server.mjs`: extract pure entry construction, add operator HTTP batch/proof dispatch and capability, reuse persistence and existing auth.
- Modify `scripts/sync-apify-property-cache.ps1` and create/extend `scripts/apify-cache-sync.node-test.mjs`: reviewed local fixes and a dry normalized-plan export only.
- Create `scripts/property-cache-batch-client.mjs` and its node test: shared Node canonicalization, proof/apply/recovery transport, bounded receipts and operation identity. PowerShell does not implement a second hashing/protocol client.
- Modify `scripts/refresh-apify-property-cache.mjs`; create `scripts/apify-cache-refresh.node-test.mjs`: capability preflight and saved-run-only resume safety.
- Extend `scripts/postgres-runtime-regression-smoke.mjs` for the new coordinator contract without removing its existing safety assertions. `scripts/recording-retention-supabase-local.mjs` is a known external writer: do not run or change its retention policy; test that its concurrent row update is preserved by snapshot conflict handling.

## Task 0: Revision-Bound Shared Persistence And Detached Staging

**Interfaces**

- Extend `createCoalescedPersistence({ persist })` with `scheduleBarrier(value)`. Preserve `schedule(value)`. Adjacent ordinary saves may coalesce, but barriers retain order and are never replaced by a later ordinary save.
- Change `writePostgresStateSnapshot(pool, { serialized, expectedVersion }, options)` to return `{ attempts, version }`. `expectedVersion` is a required string or explicit null for an absent bootstrap row; undefined must fail before SQL. Preserve all retry/deadline options.
- Add `readPostgresSnapshotProof(pool, { serialized, expectedVersion }) -> { outcome, version }`, where outcome is `committed`, `not_committed`, or `conflict`. It uses bounded reads only, binding equality and returned version to the same observed row.
- Export `createStatePersistenceCoordinator({ captureLive, stageBatch, publishBatch, writeSnapshot, readSnapshotProof })`. It uses one existing coalescing queue internally. Methods: `initialize({ serialized, version })` once per backend, `saveLive()`, `saveCacheBatch(request)`, `proveHeld(operationId)`, `resumeCacheBatch({ operationId, requestHash })`, and metadata-only `inspect()`.
- `captureLive()` freezes `{ serialized, rexLeadImports }` synchronously when a live-save segment begins. The coordinator, not a caller/preflight SELECT, supplies the baseline version.
- `stageBatch(request, confirmedBaseline)` produces immutable `{ serialized, cacheDelta, baseEntryHashes, requestHash }` without live mutation. `publishBatch(candidate)` changes only untouched cache keys and returns tracked/untracked collision information; unrelated live fields remain untouched.
- Add `withCacheInsertSlot({ key, liveKeys }, insert)` to the coordinator's cache admission adapter. It synchronously checks all reserved keys and runs `insert` atomically; a failed insertion retains its reservation. All runtime `upsertPropertyCacheEntry` new-key paths use this adapter while a batch is active/held, and capacity denial maps to HTTP 409 `PBK_PROPERTY_CACHE_CAPACITY_RESERVED` before legacy trimming.

- [x] Write failing queue tests proving barriers cannot be coalesced away and normal adjacent saves still coalesce. Pending coordinator requests must be markers, not mutable prepared-state objects.
- [x] Write PGlite tests: a lead/draft/message update between payload capture and SQL dispatch must cause conflict; the external data must survive. Include the retention script's targeted message-field update pattern.
- [x] Test immutable active payloads, advancing anchors only after proof/commit, no fresh-version adoption on retry, explicit empty-row bootstrap, and controlled/evaluation backend isolation.
- [x] Test batch staging never enters live state or a later save before commit. Interleave a manual cache edit and lead/draft edit during batch SQL: publication must preserve their live values, and the later queued save must contain both the confirmed cache additions and newer authorized edits.
- [x] Test capacity interleavings: 319 existing + reserved A rejects distinct manual B without mutation; 318 + reserved A admits B and publishes A at exactly 320; 319 + reserved A lets manual A consume its own slot and preserves the manual value. Assert every original key survives and failed insertions keep reservations.
- [x] Test overflow from a deliberately untracked mutator, reservations held after ambiguous writes, release only on confirmed publication/noncommit recovery, and existing-key updates while a batch is held. Overflow must hold without truncation, partial publication, hidden eviction, or background save.
- [x] Test failed save and lost acknowledgment: barrier blocks later writes, proof is read-only, baseline-unchanged recovery discards only detached staging, exact-commit recovery publishes only the cache delta, and different durable content remains blocked. A cache-resume request must not resolve a failed ordinary lead/draft snapshot.
- [x] Test invalid/missing writer confirmation and untracked live-cache collisions cannot report success. Verify cache-only operations never enqueue Rex imports or replay outbox events.
- [x] Run `node --test scripts/state-persistence-coordinator.node-test.mjs scripts/postgres-state-snapshot.node-test.mjs` and existing queue tests; inspect intended failures before implementation.
- [x] Implement the coordinator and version-bound writer/proof contracts. Keep one confirmed baseline and one active candidate; bound cache admission to one active/pending batch. Do not retain unbounded snapshots or promises after caller deadlines.
- [x] Wire bootstrap to load data and `xmin` together, then initialize the correct backend coordinator. Route all hosted full-snapshot writes, including controlled execution in its isolated context, through it. Do not change the standalone retention job or add a new pool.
- [x] Audit all runtime property-cache insertions and hydrate/sort/save trimming. Reserve slots atomically at staging and wire admission before every new-key mutation during an active/held batch; preserve existing behavior outside that window. Verify the complete publication on a copy before assigning it.
- [x] Preserve ordinary Rex import/outbox atomicity, existing health/fail-closed behavior, schema readiness, and bounded retries. A false/malformed persistence result is an error, never confirmation.
- [x] Rerun queue tests and all 35 existing snapshot/runtime safety cases with fixtures adapted only for the explicit revision interface. Retain their semantic assertions and deadlines; add the new interleaving cases rather than replace coverage.

## Task 1: Pure Listing-Batch Planner

**Interfaces**

- Extract `buildPropertyCacheEntry(params, now)` within the bridge from current `upsertPropertyCacheEntry`; it must not mutate state. Keep existing analysis-value and address normalization behavior.
- Export `planApifyListingBatch({ request, cache, capacity, now, normalizeAddressKey, buildEntry })` from the new module. Return `{ nextCache, requestHash, results, counts, changed }` or a typed validation error before any mutation. Counts are `confirmedPresent`, `skippedExisting`, `skippedCapacity`, and `unresolved`, not historical application attribution.
- Export `compareDurableListingBatch({ request, cache, normalizeAddressKey })` for field-complete, deterministic durable outcomes. Do not depend on record TTL for listing equality.
- Export `hashListingBatchRequest({ zip, datasetId, capturedAt, records, baseEntryHashes })` for both Node server and client. Mode/operation UUID are excluded; all semantic listing fields and per-key expected hashes/nulls are included. The server recomputes the supplied hash.

- [x] Write failing tests with literal synthetic expectations: zero/26 records, oversized encoded request, wrong ZIP, malformed capture metadata, duplicate normalized addresses, conflicting prices, unapproved links, and injected ARV/comps/lead fields are rejected without changing inputs.
- [x] Add preservation tests for every structural eligibility predicate in the spec, unknown legacy records, changed expected-entry fingerprints, equal-capture/different-content conflicts, manual/enriched records, and newer captures. Identical data must not extend TTL; original `createdAt` and all original keys survive; counts partition input including unresolved entries.
- [x] Assert all generated entries have `arv=0`, no comps/offer values, and listing-only metadata. Test reordered object keys produce the same hash and changed facts/photos/source links produce different hashes.
- [x] Run `node --test scripts/property-cache-listing-batch.node-test.mjs`; confirm intended failures before implementation.
- [x] Implement the smallest pure planner using copies of arrays/entries and the existing entry builder. Apply stable request ordering when free slots are insufficient.
- [x] Rerun the test command; require zero failures and no fixture mutation. Review the normalization extraction against existing single-record behavior.

## Task 2: Existing HTTP Handler And Durable Proof

**Interfaces**

- Add `cacheApifyListingBatch(params)` and `getApifyListingBatchProof(params)` as bridge-local HTTP helpers, not registered agent tools.
- Add `resumeApifyListingBatch(params)` for explicit operator recovery of a held cache operation only. Consume Task 0's `resumeCacheBatch` contract; never force adoption of an external revision.
- Consume Task 1 planner/comparison functions. Read the durable `propertyCache` projection and `xmin` from the existing `bridge_state` row through the current bounded query adapter.
- Dispatch explicit batch/proof modes only in authenticated `POST /api/property-data`; preserve the old request shape and response for single-record requests.
- Require the existing exact direct-operator bearer policy for all three modes; generic team-session authentication alone is insufficient. Keep the secret in the existing secure storage/environment.
- Publish read-only capability `propertyCacheListingBatch: { protocol: 'apify-listing-batch-v1', maxRecords: 25, maxBytes: 262144, ready, blockedReason }` in health features. Writer readiness must include coordinator phase, not just Postgres reachability; preserve truthful production-readiness reporting.
- Return `{ protocol, requestHash, zip, datasetId, durability, counts, results }` without `state` or sensitive payloads.
- Apply requests carry `operationId`, `requestHash`, and `baseEntryHashes`; proof returns observed hashes for fresh planning. Held proof/recovery uses the operation ID/hash alone. Reject mismatched hashes, changed target-entry fingerprints, and conflicting operation-ID reuse.

- [x] Write failing isolated integration tests using the existing AST extraction approach and PGlite. Seed synthetic cache, lead, draft, approval, and provider-gate sentinels; never start the full bridge.
- [x] Assert a valid 25-record batch calls canonical persistence once, not once per record; unchanged/protected-only confirmed batches need no save. A synthetic 192-record client run must schedule eight changed-batch saves.
- [x] Assert anonymous, team-session-only, missing-key, and invalid-bearer requests are denied before proof/planning/recovery. Assert generic `/invoke`/Ava tool calls cannot dispatch any new mode and no mode makes provider calls or lead/profile/table imports.
- [x] Assert malformed input, unhealthy Postgres, and differing durable/in-memory cache fingerprints produce no cache mutation or save.
- [x] Exercise persistence rejection before commit, commit followed by a lost response, concurrent manual updates, row-version conflicts, and failed durable readback. Require unconfirmed/conflict instead of success; never restore an old global snapshot or retry the POST automatically.
- [x] Verify proof mode makes only bounded database reads and correctly identifies durable matches even after a lost acknowledgment; in-memory-only matches must not pass.
- [x] Run `node --test scripts/property-cache-listing-batch-runtime.node-test.mjs`; inspect the expected failures before implementation.
- [x] Implement through Task 0's coordinator: stage off the confirmed baseline, save once with the bound version, publish only confirmed cache changes under the per-key collision policy, then issue a compact durable receipt. Do not call the old single-record handler in a loop or mutate live cache before confirmation.
- [x] Rerun planner/integration tests plus `node --test scripts/postgres-state-snapshot.node-test.mjs scripts/postgres-runtime-regression-smoke.mjs`. Require all original 35 snapshot/runtime tests to pass.

## Task 3: Saved-Dataset Client Batching And Recovery

**Interfaces**

- Add dry `-NormalizedPlanPath` to the PowerShell adapter, mutually exclusive with `-Apply`; existing preview remains read-only. Export normalized listing JSON to a runner-owned temporary file without network calls.
- Export `runListingBatchClient({ plan, fetch, saveProgress, loadProgress })` from `scripts/property-cache-batch-client.mjs`. It owns proof/apply/explicit recovery, shares Task 1's canonical hash, and receives only normalized listing data. It has no Actor launcher or provider integration.
- Batch/proof request and receipt use Task 2's exact contract. Retain dataset-wide validation and existing normalized listing generation. Preserve `--refresh`/`--resume` syntax; runner apply paths use the required batch capability and never the old per-listing loop.
- Runner capability/health preflight occurs before apply and before any future `--refresh` reservation/Actor launch. Resume tests must invoke only saved-run/dataset reads.
- Local status retains `runId`, `attemptedAt`, aggregate verified counts, and failed/unconfirmed state until every candidate is accounted for. Do not write raw listing/lead payloads to receipts.
- Generate and save the operation UUID/request hash before every apply dispatch; store no listing/lead payload in progress. Read-only proof never unblocks the writer or retries a POST; a separate explicit cache-resume request must use the matching operator recovery contract before replanning missing records. Clean up only the runner-owned temporary normalized/raw exports.

- [x] Carry forward only the reviewed primary-checkout readiness, case-distinct JSON parsing, clean error reporting, and six synthetic sync tests. Confirm no unrelated diff or `.pbk-local` data is imported.
- [x] Extend the loopback test server with capability, proof, batch, and recovery behavior. Use synthetic credentials and reject every unexpected route; override any Actor/provider launcher to throw before it can run. Assert the PowerShell normalized-plan export makes no HTTP calls.
- [x] Write failing tests for 192 candidates/8 saves, protected/newer skips, capacity skips, deterministic resume after a lost response, and identical listings skipped only with durable confirmation.
- [x] Assert wrong/missing capability, wrong protocol/hash/dataset, inconsistent counts, malformed JSON, health failure, HTTP 500, or unconfirmed durability stops immediately. Assert no automatic POST retry or single-record fallback.
- [x] Assert an unready coordinator blocks `--refresh` before Actor reservation even with healthy Postgres. Only an explicit resume of the matching held cache operation may run proof/recovery while blocked; no new apply until ready, and no recovery of unrelated snapshots.
- [x] Assert `--resume` never launches an Actor, never changes the original reservation timestamp, and keeps the saved run ID on every error. Test failure paths with empty/missing dataset rows as well as valid fixtures.
- [x] Assert lost-response reconciliation counts durable content once by unique key, reports uncertain entries as `unresolved`, and never infers historical `applied` attribution from proof alone. Completion requires confirmed receipts and zero unresolved records.
- [x] Assert cache resume refuses a held ordinary snapshot, a mismatched operation/hash, untracked cache mutation, or externally advanced row. Preserve the dataset and surface required operator action rather than restart, force overwrite, or delete staged/live changes.
- [x] Assert operation identity exists in progress before the first apply request, a lost response can be reconciled with that identity, and a new process with no held server operation replans from fresh durable proof rather than replaying a stale payload. Shared server/client canonical hashes must agree on object-key ordering and changed semantic fields.
- [x] Run `node --test scripts/apify-cache-sync.node-test.mjs scripts/property-cache-batch-client.node-test.mjs scripts/apify-cache-refresh.node-test.mjs` and inspect expected failures.
- [x] Implement explicit client batch mode and read-only reconciliation through the existing OAuth/runner pipeline. Do not alter default charge limits, schedule, ZIP, all-provider checks, lock, or reservation safety.
- [x] Rerun all new tests and the original six sync cases. Keep deadlines unchanged and require no live network/provider access.

## Task 4: Independent Review And Local Handoff

- [x] Run all newly added tests and the 35 existing snapshot/runtime cases together. Record exact counts and failures, not a generic all-green claim.
- [x] Run `npm run test:unit -- --runInBand` with existing test isolation, no live provider credentials, and outbound provider traffic blocked. Report any pre-existing failure by name; do not weaken assertions or deadlines.
- [x] Run existing no-fallback and relevant property-cache smoke checks in their isolated modes. Do not invoke full bridge startup against the live `.env` as a substitute for test isolation.
- [x] Run `git diff --check`; review exact files, single-record compatibility, approval/agent authority boundaries, and lead/draft sentinel comparisons.
- [x] Request a fresh independent review of the complete local implementation. Resolve evidence-backed issues and rerun their tests.
- [x] Save a local verification receipt describing expected write-count reduction, unchanged safeguards, any unresolved restart cause, and explicit release blockers. No build, commit, push, deployment, live cache resume, or external send without a later request.

## Explicitly Deferred

Hosted release verification must prove stable Postgres health, unchanged private Netlify scope, and durable cache reconciliation before resuming the actual saved dataset. Only then may an explicitly authorized operation finish the refresh using `--resume`, never another Actor run. No implementation test or document approval implies release authorization.
