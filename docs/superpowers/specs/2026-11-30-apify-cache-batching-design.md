# Saved-Dataset Property Cache Batching

Status: approved native local implementation completed and verified. Follow-up authorization permits commit, push and a draft PR to main. Merge, deployment, billing changes, live cache writes, sends and Actor execution remain unauthorized.

Builder review: the original revision-binding, recovery, authorization, eligibility, and count-definition blockers were addressed. A follow-up concurrent-capacity blocker was resolved with slot reservations and overflow checks. The reviewer found no remaining material issue in the targeted design check; this is not implementation verification or release approval. Deliberate tradeoffs include stopping writes on external conflicts and temporarily rejecting manual inserts when all capacity is reserved.

## Expanded Persistence Decision

The simple batch-wrapper approach is insufficient. `writePostgresStateSnapshot` currently acquires its row version after the caller has serialized state; the batch preflight's earlier version is not a write precondition. A newer durable cache, lead, or draft change could therefore be overwritten before post-save proof detects anything. The existing queue also retains mutable object references, so mutating live cache before an unsuccessful save leaves an ambiguous batch available to unrelated future saves.

Use one revision-bound coordinator over the existing persistence queue, with separately staged cache-batch operations. The coordinator owns the last confirmed immutable snapshot and its exact Postgres `xmin` version, loaded together at bootstrap. A full-state payload is prepared against that baseline; the writer receives its expected version rather than acquiring a newer version after serialization. Every hosted full-snapshot write must participate, including the controlled-execution branch through its isolated backend context.

The standalone recording-retention script is a known external writer of the same row. Do not change its retention policy or invoke it. Its successful update must make a stale bridge snapshot conflict, not be overwritten. No automatic adoption of an externally advanced revision is allowed. The local design now includes the following coordinator/recovery contract; this is not permission to implement or deploy it.

## Intent And Evidence

Finish the existing 90210 listing-cache refresh without another Actor run, while preserving existing cache records, lead data, drafts, and approval safeguards. Reduce the number of large canonical-state saves rather than add retries to an unstable database.

Observed evidence from the investigation:

- Saved Actor run `KShV8iv24NJgkbWZV` succeeded; dataset `Fc7TCdQuYaYOVo1yt` contains 300 rows and produces 192 validated, deduplicated candidates.
- Latest verified recovery point: 19 records from that dataset; 223 cache records total. Persistence diagnostics confirmed a later successful save containing those records.
- Property-cache POSTs returned HTTP 500 while Postgres disconnected and restarted. Database memory rose before the restart; memory pressure is a hypothesis, not a confirmed sole cause.
- Each listing currently invokes `cachePropertyData`, then `persistState(state)`. Persistence diagnostics showed approximately 72 MB per canonical snapshot.
- The snapshot queue already serializes/coalesces writes, and snapshot recovery already checks row versions. All 35 isolated snapshot/runtime regression tests passed. Do not replace those mechanisms.
- The primary checkout has six passing local sync tests and uncommitted readiness/JSON/error-reporting fixes absent from this release worktree.

Batching reduces this refresh's write amplification. It is not proof that infrastructure instability is fixed; hosted confirmation remains a separate, explicitly authorized gate.

## Approaches

1. Selected direction for the expanded local design: extend the existing authenticated property-cache HTTP handler with a bounded, operator-only listing batch, revision-bound canonical persistence, and detached staging. Reuse entry normalization and the existing queue, with one save request per changed batch and compact durable proof.
2. Continue individual writes with pacing/retries: retains approximately one large snapshot per listing and does not establish why Postgres restarts. Do not use as the recovery strategy.
3. Reuse the existing lead-import batch: rejected. It has additional normalized-table side effects and marks cache records `ready`, not `listing-only`. The no-lead-edit task must not borrow this workflow.

The user agreed to preparing and expanding the local design/plan; this written design still requires review before implementation.

## Fixed Scope

- No new Actor run, provider scraping, lead import, call, message, external notification, automatic deployment, or billing change.
- No new database/table, cache authority, desktop surface, agent tool, or memory lane.
- Netlify staff production and previews remain private; demo/investor sites are unchanged.
- Preserve existing query, statement, operation, HTTP, and runner deadlines and existing retry bounds. No timeout inflation or outer POST retry loop.
- Use only synthetic fixtures for implementation verification. No live cache writes during local implementation.
- Preserve the single-record API and Ava's existing tool schemas/authority.

## HTTP Contract

Reuse `POST /api/property-data` behind its existing authentication. The route, not the agent tool catalog, dispatches these explicit modes:

- `mode: "apify-listing-batch-v1"`: validate and apply a batch.
- `mode: "apify-listing-batch-proof-v1"`: read-only durable reconciliation of the submitted records. Despite using POST for structured input, it performs no writes, activities, imports, or provider actions.
- `mode: "apify-listing-batch-resume-v1"`: explicit operator recovery of a held cache-batch operation identified by its operation ID and request hash. It performs fresh proof reads, never blindly replays the failed write, and cannot recover a failed lead/draft/provider operation. New application of missing records is a subsequent, explicitly planned batch request.

Apply request fields: `mode`, `zip`, `datasetId`, `capturedAt`, `records`, `baseEntryHashes`, `operationId`, `requestHash`, and optional `requestedBy`. Record shape is the existing normalized listing shape produced by `sync-apify-property-cache.ps1`, not raw Actor output. `baseEntryHashes` binds every target key to the durable hash observed during preflight, or explicit null for an absent key. An apply with a changed fingerprint is rejected/replanned. Initial proof accepts listing identity/records and returns the observed hashes; held-operation proof/recovery accepts its operation ID and original request hash without requiring a new candidate payload.

The client generates an operation ID combining the semantic SHA-256 and a fresh UUIDv4 (`hash.uuid`) and saves it with the request hash BEFORE dispatch, so a lost response cannot hide the recovery identifier. Binding the hash into identity rejects conflicting reuse across process restarts without a second receipt journal. The semantic request hash covers normalized listing data and base-entry hashes, not transport mode or operation ID, and is recomputed by the server. Use one Node canonicalization implementation shared by server and client, not a separate PowerShell JSON/hash implementation. Receipts echo the identifiers.

Builder-selected bounds: 1-25 records; 256 KiB maximum encoded request; ZIP exactly `90210`; cache capacity remains the existing `LIMITS.propertyCache` (currently 320). Publish the exact protocol and bounds as a read-only health capability. The runner must verify capability before an apply operation and before any future billable refresh reservation. Never silently fall back to per-listing writes.

The capability also reports `ready` and a non-sensitive `blockedReason` from coordinator state. Postgres reachability alone must not mark a blocked writer ready. `--refresh` must stop before Actor reservation when either database or coordinator is unready. With healthy Postgres, an explicit `--resume` may perform proof/recovery for its matching held cache operation while writes are blocked, but cannot apply a new batch until readiness is restored; unrelated held snapshots require operator action. Existing health must not describe a conflicted/unconfirmed writer as production-ready.

Fix `source=apify-for-sale`, `provider=apify`, `status=listing-only`, `priceBasis=asking_price` server-side. Reject caller-supplied ARV, MAO, offers, comps, arbitrary nested state, or lead fields. Accept only the existing listing whitelist: normalized address/ZIP, positive USD asking price, property type, dataset/time metadata, allowed provider links, permitted listing facts, and approved photo URLs. Validate every record before mutation; reject duplicate normalized addresses and conflicting prices. Preserve existing dataset-wide provider/completeness checks in the runner.

All three new modes require the existing direct-operator bearer check used by `/api/leads/batch-apply`: a configured `BRIDGE_API_KEY` and an exact matching Authorization bearer value. Reuse that policy without exposing the value or adding credentials. Team-session-only, anonymous, missing-key, and invalid-bearer requests are denied before planning or proof reads. A team session admitted by the generic API gate alone is insufficient.

Do not add batch modes to `/invoke`, Ava tool schemas, OpenClaw tools, or autonomous workflows. Existing single-record `cachePropertyData` callers remain unchanged. Agent-catalog omission is not the authorization check; the HTTP bearer guard is.

## Planning And Preservation

Build a pure cache plan on a copy of the cache array, using an extracted pure entry builder shared with `upsertPropertyCacheEntry`. Do not duplicate address normalization or analyzer-value extraction.

- Preserve every existing key and original `createdAt`.
- Skip every existing record unless its source is exactly `apify-for-sale`, provider is `apify` or legacy `apify-for-sale`, status is `listing-only`, data ZIP is `90210`, price basis is `asking_price`, dataset ID is alphanumeric, capturedAt parses as a finite instant, asking price is finite/positive, and stored analysis has zero ARV and empty comps. Unknown/legacy records failing any predicate are protected. These are structural eligibility checks, not proof that historical caller-selected labels are authentic.
- Skip records captured after the submitted dataset.
- Bind each proposed overwrite to the exact existing-entry fingerprint in the operator's reviewed plan. If the entry changes, reject/replan rather than overwrite it. Equal capture times with differing datasets or listing content are conflicts, not an overwrite opportunity; same-dataset detail backfills are outside this first slice.
- Compare canonical listing fields to skip identical data without refreshing TTL or writing again.
- Never evict old records to insert new ones. Select only available new slots in stable request order; report the remainder as capacity skips.
- Validate that all planned values remain listing-only: `arv=0`, empty comps, and no generated analysis/offer values.
- A malformed record rejects the entire input batch before mutation. This is input atomicity, not a new claim of global-state transactional isolation.

## Persistence And Concurrency

### Revision Anchor And Queue

Load canonical data and `xmin` in the same bootstrap SELECT. The coordinator holds `{ serialized, version }` as its immutable confirmed baseline, one immutable active candidate, coalesced pending live-save markers, and at most one active/pending cache batch. Pending markers must not retain mutable state objects as prepared write payloads. Capture the latest live state synchronously only when its queue segment begins, after earlier confirmed operations have been published. Bind that serialized candidate to the coordinator's current confirmed version before any await.

Extend the existing coalescing queue with non-coalescing barrier operations. Ordinary adjacent live saves may still coalesce; a batch cannot be replaced by or merged into a later live-save marker. There is one SQL writer, not a second queue/pool. Separate controlled/evaluation backends get separate coordinator instances and cannot reuse the hosted baseline.

Change the snapshot writer contract to accept `{ serialized, expectedVersion }` and return `{ attempts, version }`. Update/insert must use that exact expected version and return the committed version. Retries retain the exact same candidate and precondition. A changed version may be accepted only when a bounded read proves the exact candidate already committed; otherwise return `PBK_POSTGRES_SNAPSHOT_CONFLICT`. Never SELECT a newer version and attach the stale payload to it. Empty-row bootstrap uses explicit `expectedVersion=null` and insert-without-overwrite semantics.

Inventory every canonical writer. Route hosted `persistState` and the controlled-execution snapshot branch through their correct coordinator; keep existing Rex import/outbox atomicity for ordinary writes. A cache-only batch must not create/re-enqueue Rex lead-import events, normalize lead tables, or execute activity/provider workflows unrelated to the cache operation.

### Detached Batch And Publication

At its queue barrier, prepare the batch from the confirmed baseline, not from a live state object containing later unconfirmed edits. Read only `xmin` and the durable cache projection for preflight and compare them with the anchored baseline. If either disagrees, stop before mutation; do not reset state or refresh the version from that read.

Create the candidate by replacing only the cache field in an isolated copy of the confirmed baseline. Schedule one canonical save request for a changed batch. Do not mutate live cache, publish an activity, or pass the candidate object to another save before confirmation. No-op/protected-only batches need durable proof but no save.

After a confirmed commit, advance the immutable baseline/version and publish only the batch's cache delta to current live state; never assign the candidate's complete state object back to live state. For each changed key, apply the delta only if the live entry still has the staged base fingerprint. Keep a concurrent manual/newer edit on collision only when the current entry matches the per-key fingerprint recorded by the existing authorized cache mutator. An unrelated lead save is not evidence of an authorized cache edit. A later, already-authorized live-save marker captures the newer edit after publication; if its waiter was rejected during a held operation, recovery preserves the edit for the next authorized save without scheduling hidden work. Untracked collisions hold for reconciliation. Non-cache lead/draft/approval fields are never copied from the batch candidate into live state.

### Concurrent Capacity Reservation

Before the staged batch performs any awaited write, synchronously recheck live cache fingerprints/count and reserve one slot per planned new normalized key. Keep the key-based reservation in the coordinator, not in persisted cache or another database. All existing runtime cache-insertion paths must pass through admission in `upsertPropertyCacheEntry` while any batch is active/held, even if the remaining reservation count is zero.

A new, unreserved manual key is admitted only when `liveRecordCount + reservedNewKeys + 1 <= capacity`. Otherwise return a typed HTTP 409 `PBK_PROPERTY_CACHE_CAPACITY_RESERVED` before mutation; never fall through to legacy sorting/truncation. Existing-key updates need no slot. A manual insert of the same key as a reserved batch key may consume that key's reservation atomically with its insertion; conditional batch publication then preserves the manual value. Failed insertion leaves the reservation intact. Normal legacy capacity behavior outside a batch is unchanged by this slice.

Example: with 319 entries and reserved batch key A, distinct manual insert B is rejected without mutation. With 318 entries and reserved A, B may enter and both fit after publication. With 319 entries and reserved A, manual A may claim its own reserved slot and must win the later publication collision. All original records remain present in each case.

Reserve/release and publication are synchronous critical sections; do not await between the final admission check and mutation. Release reservations only after confirmed publication or explicit proof/recovery that discards a noncommitted detached candidate. Unknown outcomes retain reservations. An externally changed durable row still conflicts through the anchored revision; no cross-process reservation or new lease is introduced.

As a final defense, compute the entire proposed live publication on a copy and verify capacity and preservation of all original keys before publishing. If an untracked mutator bypassed admission or the merged array would exceed capacity, do not truncate or partially publish: hold the operation, retain its reservation/candidate and live edits, and require operator reconciliation. Audit hydrate/sort/save paths so an overflow cannot be silently trimmed after publication. Do not restart to discard a held reservation or unsaved work.

Read back the durable cache projection before issuing a confirmed receipt. Receipt truth is point-in-time durable content, not ownership of later user changes. A subsequent manual edit may legitimately supersede the batch; final client reconciliation must classify that current protected/newer entry rather than undo it.

### Ambiguous Outcomes And Explicit Recovery

On failure, retain the immutable active candidate and operation ID separately and enter a write barrier. Do not drain another canonical save, publish staged cache data, roll back global state, widen deadlines, or automatically retry the HTTP POST. Pending/late callers receive an explicit unconfirmed/blocked result within their existing deadlines; unsaved live changes are retained, not erased. Do not restart the runtime to clear the barrier or discard those changes.

Read-only proof does not publish or unblock anything. A bounded database proof distinguishes: exact candidate committed (return actual version), original baseline version unchanged (not committed), or a different row (conflict). Use the existing exact JSONB-equality safety for ambiguous full-snapshot commits; do not substitute source labels, cache-only equality, or a guessed client-side JSON digest for full-snapshot proof. This rare proof may itself fail its unchanged deadline; that remains blocked.

An explicit direct-operator cache-resume request may resolve only its held cache operation. If the exact candidate committed, publish the cache delta with the collision policy above, advance the anchor, and make later already-authorized queue work eligible again. If the original baseline is unchanged, discard only the detached cache candidate, retain live/pending non-cache data, and allow a freshly planned cache batch; do not replay the old write automatically. If the row advanced to different content, remain blocked for operator reconciliation; no automatic merge, forced overwrite, deletion, or adoption of that new revision is part of this slice. A held ordinary lead/draft snapshot cannot be resolved by a cache-resume request.

On process restart, the live baseline must be loaded fresh with its version; the CLI retains the dataset and uses durable proof to replan. No staging file with real lead/draft data is introduced. The design does not promise durability for edits never acknowledged as saved, nor permit restarting a blocked process containing unsaved work as a recovery shortcut.

## Compact Receipt

Return protocol version, deterministic request hash, ZIP/dataset identity, durability (`confirmed`, `unconfirmed`, or `conflict`), counts (`confirmedPresent`, `skippedExisting`, `skippedCapacity`, `unresolved`), and per-record normalized-key/hash outcomes. Do not include the full state, lead data, credentials, or provider diagnostics. No successful receipt before database confirmation.

Those four counts partition the submitted records, including failures. Missing/different/unconfirmed entries are `unresolved`; protected/newer entries are `skippedExisting`; identical durable listing content is `confirmedPresent`, irrespective of which request originally saved it. Proof establishes current content, not historical write attribution. Optional `mutatedAndConfirmed` and `saveRequests` are per-request diagnostics, not partition categories or historical totals; proof mode always has zero save requests. Record hashes cover all normalized listing fields and are deterministic across object-key ordering.

## Client Recovery

Keep OAuth/native MCP usage and saved-run reservation unchanged. `--resume` reads only the existing run/dataset; it must never reach `call-actor`. Keep the six-day charge guard, lock, dataset bounds, all-provider checks, ZIP filtering, deduplication, and existing-cache-at-capacity behavior.

Carry forward only the reviewed primary-checkout JSON/readiness/error fixes. Keep PowerShell as the existing listing normalization/deduplication adapter, adding a dry `-NormalizedPlanPath` export that is mutually exclusive with `-Apply` and performs no network or cache writes. The Node runner owns the new protocol through a shared Node batch client: request proof first, plan stable chunks, save operation identity before dispatch, and stop on unsupported capability, unhealthy database, conflict, malformed receipt, HTTP failure, or unconfirmed durability. Preserve `--refresh`/`--resume` command syntax; apply paths require the new capability and never fall back to per-listing writes. Never change the schedule.

Keep refresh status `failed`/incomplete while `unresolved > 0` or any receipt is unconfirmed/conflicted. Reconcile final counts by unique candidate key and the latest durable outcome, never by summing historical `applied` totals across retries. Persist aggregate progress only; retain the saved run ID and original attempted timestamp. Resume must use the explicit proof/recovery protocol above; current production does not yet implement it.

## Acceptance And Deferred Release

- Pure planner, isolated HTTP handler, PowerShell adapter, and native runner tests cover bounds, preservation, lead isolation, authority isolation, durable proof, disconnects, conflicts, and replay safety.
- A synthetic 192-record refresh with no skips schedules eight changed-batch save requests rather than 192. Measure invocation count, not a fragile wall-clock threshold.
- Assert preservation of lead/draft/approval/provider-gate fixtures and absence of provider calls in all paths.
- Existing 35 snapshot/runtime tests and six sync tests remain green without weakening deadlines.
- No UI change is planned, so desktop/mobile visual tests are not substitutes for backend/data-safety tests.
- Live verification, deployment, and finishing the actual saved-dataset refresh remain paused until separately authorized and Postgres is stable. If restarts recur, stop and retain the dataset; batching alone is not an infrastructure-health guarantee.
