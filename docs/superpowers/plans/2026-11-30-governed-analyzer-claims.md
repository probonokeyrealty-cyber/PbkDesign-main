# Governed Analyzer Claim Verification Implementation Plan

REQUIRED WORKFLOW: Use `superpowers:subagent-driven-development` with one focused implementation pass per task and review between tasks, unless the founder explicitly approves a different execution method. Do not offer an implicit alternative. Steps use checkbox (`- [ ]`) syntax for tracking.

**Approved execution record:** The founder explicitly selected native execution for this tightly coupled slice after reviewing the design and plan. Implementation used that approved exception, followed by a fresh read-only reviewer and regression tests; it was not subagent-driven implementation. This record does not authorize a second implementation pass or change the default workflow for future work.

**Goal:** Verify Ava's saved-Analyzer figures against exact scoped evidence without expanding authority or introducing model calls.

**Architecture:** Extend the existing resolver with shared hash/gap helpers, add a pure bounded claim module and an injectable read-only review coordinator, then connect that coordinator to the existing assistant handler. Keep snapshot schema, calculators, provider authorization and dispatch unchanged. Proof metadata is additive and is not permission to act.

**Tech Stack:** Existing Node ESM, node:crypto/perf_hooks, Jest, node:test, in-memory PGlite, existing Playwright Chromium/WebKit and in-memory esbuild test fixtures. No new dependency.

**Spec:** `C:/Users/Dell/.codex/worktrees/proof-first-analytics-release/PbkDesign-main/docs/superpowers/specs/2026-11-30-governed-analyzer-claims-design.md` (founder approved 2026-11-30).

## Global Constraints

- Only existing `saved_analyzer_review` on `/api/assistant/chat`; verified staff session, `canViewLeads` and `PBK_AVA_ANALYZER_REVIEW_ENABLED` checks stay in force.
- Keep `pbk.analyzer-review.v1`; add `pbk.analyzer-claims.v1`. No migration, new service, model call, dependency, memory retrieval or raw transcript archive.
- Maximum 16 artifacts, 64 claims, 256 KiB bounded context representation and 64 KiB proof metadata; reject excess rather than truncate.
- 100 ms monotonic synchronous claim-stage budget, checked between bounded units; no Promise-race timeout. Preserve database and test deadlines.
- Keep `toolPlan:null`, `writeMode:'read_only'`, `providerWrite:false`; uncertainty is `not_measured`.
- `SOURCE`, `OBSERVED`, `PROPOSED`, evidence freshness and support verdict are separate; no confidence-driven provenance promotion.
- Snapshot acknowledgement and verification must complete before any figures stream. One malformed/unsupported candidate fails the numeric review closed; expected evidence gaps instead remain visible in a partial review.
- No provider-action/negotiation/DNC/dispatch authority changes; no lead/draft edits, approval writes or external notifications.
- Preserve PBK's existing shell, fonts/tokens, wrapping and answer envelope. No new badge or layout.
- Netlify production/previews remain private; no Netlify/demo/investor changes, billing changes, calls, messages, push or deployment.
- The founder's subsequent continue authorizes native local implementation and isolated tests. No commits, pushes, production builds, hosted smoke, deployment or live actions are authorized.

## Review Focus

1. Internally malformed objects (cycles, deep nesting, getters/prototype keys) must fail bounds/schema checks without unbounded serialization or executing getters (Task 2).
2. A source changes between context resolution and snapshot acknowledgement: report the sealed as-of context only; a mismatched acknowledgement releases no figures (Tasks 1 and 3).
3. A stopped request races a successful snapshot write: retain the internal snapshot if committed, but deliver no late figures, retry or compensating action (Tasks 3 and 4).
4. A partial context has no supported numeric claims: show genuine gaps, never verified success or a fabricated zero (Tasks 2 and 3).
5. A hostile scenario name contains markup, control characters, fake instructions or numbers: never execute it or let it impersonate additional verified figures (Tasks 2 and 5).

## Source and Workspace Preparation

The discovery used `D:/pbk-temp/census-metadata-release-20261129` at
`0bce89bdaddbba6b53808c6fd41cf1f5a69d9e72`, compared against main
`5499adf88d3647e8df87dca55de40fa66fbd9eab`. These are reference baselines,
not permission to revert newer work. The active user worktree has unrelated edits.

At execution time use the git-worktrees skill to create an isolated local
`codex/analyzer-claim-verification-20261130` branch from the reviewed current main.
Do not copy the shared dirty worktree, stash it, reset it or republish its feature
stack. Compare newer resolver/handler changes against this design before editing;
stop for a design update if their contracts no longer match. No push/merge/deploy.

## File Map

Paths below are repository-relative within the isolated execution worktree.

| File | Responsibility |
| --- | --- |
| Modify `scripts/agent-context-resolver.mjs` | Export existing context digest unchanged and reusable controlled gap messages; preserve resolver/snapshot behavior. |
| Create `scripts/analyzer-claim-verification.mjs` | Bounded sealing, typed candidates, independent support checking, metadata and fixed rendering. |
| Create `scripts/saved-analyzer-review.mjs` | Injectable read-only lifecycle with snapshot acknowledgement/cancellation gates. |
| Modify `scripts/openclaw-local-server.mjs` | Thin adapter from current auth/intent/timing/stream envelope to coordinator. |
| Modify `Dockerfile.openclaw` | Add only the two new runtime module COPY entries. No image/dependency changes or Docker build. |
| Modify `scripts/canary-evidence-wiring.test.mjs` (ledgered test maintenance) | Refresh the reviewed whole-bridge fingerprint only after AST proof that changes are confined to the approved Analyzer handler/imports; retain every assertion and existing exclusion. |
| Create `scripts/analyzer-claim-verification.test.mjs` | Jest unit tests; auto-discovered by current full suite. |
| Create `scripts/saved-analyzer-review.test.mjs` | Jest coordinator/PGlite tests; auto-discovered by current full suite. |
| Create `scripts/analyzer-claims-bridge-wiring.test.mjs` | Execute real handler source with injected local doubles, following existing VM wiring-test pattern. |
| Create `scripts/analyzer-claims-authority.test.mjs` | Prove proofs cannot substitute for exact-action/negotiation authorization. |
| Modify `scripts/agent-context-resolver.node-test.mjs` | Hash/gap compatibility regression assertions. |
| Create `scripts/analyzer-claims-browser.node-test.mjs` | Real existing assistant consumers, synthetic response, desktop/mobile/stop/storage assertions. |
| Create `scripts/fixtures/analyzer-claims.mjs` | Synthetic identity/property/scenario fixtures shared only by tests; no provider URLs or live credentials. |
| Local-only `output/analyzer-claims-verify/run.mjs` | Clean-environment command launcher and logs; never imported by product or staged. |

Do not modify production frontend files, `package.json`, lockfiles, authorization,
dispatch, database schema or feature-flag configuration. Existing standalone and
Jest tests must both be explicitly run; Jest does not discover `.node-test.mjs`.

## Local Verification Commands

During execution create the output-only launcher using `apply_patch`, following
`D:/pbk-temp/census-metadata-release-20261129/output/release-verify/run.mjs`.
Allowlist OS executable-path variables only; allocate owned temporary HOME,
APPDATA/LOCALAPPDATA, TEMP/TMP and PBK state directories. Do not inherit dotenv,
database/provider/auth/model variables, user profile, arbitrary NODE_OPTIONS or
hosted-test flags. Preserve only the installed Playwright browser location for
browser mode; no downloads or saved browser profiles.

Use the existing offline guard at
`D:/pbk-temp/operator-session-regressions-20261126/scripts/offline-unit-network-guard.mjs`
as the reviewed local reference. Resolve its owned-bridge entry/guard paths to the
execution checkout in an output-only copy; preserve all denial and ownership checks.
Before suites, probe denial of public fetch, TCP and unowned loopback. Do not silently
disable network isolation if the reference is unavailable or a probe fails.
Existing spawned bridge tests must retain their own scrubbed environment, permission
mode and nonce-backed guard; adapt the launcher, not production permissions.

Every table command is run as `node output/analyzer-claims-verify/run.mjs <mode>`.
The launcher uses `process.execPath`, `shell:false`, explicit arguments, logs and
child exit code propagation; it has no arbitrary-command or hosted mode.

| Mode | Child command/arguments | Passing evidence |
| --- | --- | --- |
| `baseline` | `--test scripts/agent-context-resolver.node-test.mjs scripts/lead-comps.node-test.mjs` | All tests pass; initial discovery had 12, recount rather than hardcode after additions. |
| `claims` | `--experimental-vm-modules node_modules/jest/bin/jest.js --config jest.config.mjs --runInBand --runTestsByPath scripts/analyzer-claim-verification.test.mjs` | New claims tests pass. |
| `review` | Same Jest command with `scripts/saved-analyzer-review.test.mjs` | Coordinator/PGlite tests pass. |
| `wiring` | Same Jest command with `scripts/analyzer-claims-bridge-wiring.test.mjs scripts/analyzer-claims-authority.test.mjs` | Route and authority tests pass. |
| `authority` | Same Jest command with `scripts/provider-action-authorization.test.mjs scripts/provider-action-dispatch.test.mjs scripts/provider-action-dispatch-policy.test.mjs scripts/nurture-outcome-safety.test.mjs` | Unchanged exact-action/negotiation, dispatch and DNC safety suites pass. |
| `browser` | `--test scripts/analyzer-claims-browser.node-test.mjs` | All viewport/engine cases pass, screenshots recorded, no external traffic or lead/draft mutation. |
| `packaging` | `scripts/render-docker-imports-smoke.mjs` | Exit 0; static import check/in-memory test bundling only, no production/Docker build. |
| `unit` | `--experimental-vm-modules node_modules/jest/bin/jest.js --config jest.config.mjs --runInBand` | Complete suite finishes, 0 failures; record actual totals/skips. |
| `lint` | `node_modules/eslint/bin/eslint.js --max-warnings 0` followed by the exact changed JS files in the File Map | Exit 0, no warnings; no repository-wide cleanup. |

Commands are planned, not run as part of writing this document. Per-test budgets
remain unchanged. Use one owned run at a time and stop/clean up owned children on
failure. Never terminate other chats' processes or weaken assertions to get green.

### Task 1: Share the Existing Context Identity Without Changing It

**Files:** resolver, resolver node tests, synthetic fixture file (see File Map).

**Interfaces:** Export `hashAnalyzerValue(value): string` as the current exact
canonical digest implementation, and `hashAnalyzerContext(context): string` as its
context-specific wrapper; use the wrapper in existing `recordSnapshot`. Export
`analyzerContextGapMessages(context): string[]` using the existing gap-label map and
deduplication, with no numeric summary. Retain `summarizeAnalyzerContext` for its
current consumers; the governed handler will stop calling it in Task 4.

- [ ] Add regression tests with a hand-recorded digest from the unmodified baseline,
  equivalent object-key order, different context ID/as-of/value, and controlled gap
  messages. Assert snapshot context hash and manifest stay byte-semantically compatible.
- [ ] Run `baseline`: new export tests must fail for the missing exports; existing
  tests must still pass. Capture the baseline digest before replacing the private
  helper, not by regenerating the expected value from the new function.
- [ ] Export/reuse the exact existing digest and extract only gap-message mapping.
  Add synthetic fixtures using the existing fictional unit-specific property and
  bound-scenario shape; do not copy private data.
- [ ] Rerun `baseline`: all pass; role restrictions and manifest-without-values remain.
- [ ] Review only named diffs. Record a local checkpoint; commit only if execution
  approval includes local commits, never stage unrelated files.

### Task 2: Add Bounded Structured Claims and Verified Rendering

**Files:** new claim module and its Jest tests.

**Interfaces:**
- `sealAnalyzerContext(context, {expectedScope, signal, now}): SealedContext`
- `buildAnalyzerClaims(sealed): Candidate[]`
- `verifyAnalyzerClaims(sealed, candidates): VerifiedClaims`
- `renderAnalyzerClaims(verified): {answer, artifactRefs, claimRefs}`
- `buildAnalyzerVerification(verified, snapshot): VerificationMetadata`

`now` defaults to `performance.now`; create one 100 ms claim-stage budget in `seal`,
shared through generation/check/render, excluding asynchronous snapshot I/O.
`expectedScope` is `{workspaceId:'pbk', leadId, surface:'analyzer'}` derived by the
trusted handler. Sealed/verified handles are opaque module-owned objects (WeakMap
backing); forged plain objects are rejected. Deep-freeze a bounded plain-data copy
and preserve the shared hash. Check that identity/hash remains exact before use.

Candidate schema is exactly `{code, artifactRef, artifactRevision, value, role}`.
Closed code set: `sale.amount`, `sale.date`, `scenario.asking`, `scenario.arv`,
`scenario.rehab`, `scenario.base_ceiling`, `scenario.downside_ceiling`, `analysis.arv`,
`analysis.mao`. `value` is finite nonnegative number or strict date string for
`sale.date`; role is the artifact's existing provenance. Reject extra keys and
duplicate (code, artifactRef) claims. A missing value produces no candidate, not zero.

Claim references are `{id,code,artifactRef,artifactRevision,provenance,freshness,support}`;
support union is `supported|unsupported|conflicting|unverifiable`. Metadata contains
`schema`, `contextId`, `contextHash`, `status` (`supported|partial`), `uncertainty:'not_measured'`,
and `claims` references. No values, names or source basis in metadata. Failures do
not return successful metadata. Claim IDs use the existing digest algorithm over
`[proofSchema,contextHash,code,artifactRevision,value]` through Task 1's
`hashAnalyzerValue`, without changing context hash bytes.

- [ ] Add failing tests for valid values/dates and handwritten outputs: fictional
  sale `$250,000`, rehab `$0`, and existing calculator ceiling `$309,900`. Recompute
  ceiling through `calculateFlipDecision`, never trust `fields.results` alone.

  Pin these exact assertions after building a review from the shared fictional fixture:
  ```js
  const rendered = renderAnalyzerClaims(verified);
  expect(rendered.answer).toContain('$250,000');
  expect(rendered.answer).toContain('rehab $0');
  expect(rendered.answer).toContain('$309,900');
  expect(buildAnalyzerVerification(verified, snapshot).uncertainty).toBe('not_measured');
  expect(rendered.claimRefs.every(ref => ref.support === 'supported')).toBe(true);
  ```
- [ ] Add rejection assertions for wrong scope, tampered value/revision/hash,
  duplicated refs/claims, wrong role/type, NaN/Infinity, invalid dates, unknown code,
  extra `confidence`/`__proto__`/path fields, stale artifacts and forged handles.
- [ ] Pin resource boundaries: 16/17 artifacts, 64/65 candidates, exact/one-over byte
  caps and 99/100 ms using injected monotonic time (exhaust at >=100 ms). Use bounded
  depth 16, reject cycles/accessors/non-plain objects before reading properties,
  account UTF-8/JSON escaping incrementally, and validate every branch of the full
  context before calling the shared digest. Test cancellation at bounded checkpoints.
- [ ] Test no-claim partial context, preserved gap distinctions, absent uncertainty
  scores, and unchanged SOURCE/OBSERVED/PROPOSED labels. Invalid candidates throw a
  typed failure carrying only a safe enum reason, never raw values or input errors.
- [ ] Run `claims` and capture legitimate RED failures for the missing module/behavior.
- [ ] Implement the module with fixed field selectors and independent checks against the sealed context. No eval,
  generic path lookup, model request or arbitrary narrative.
- [ ] Render only validated candidates and controlled gap templates. Use the fixed
  display label `Saved scenario` plus the existing version identifier for this slice;
  do not interpolate raw scenario names into the verified answer. This avoids
  treating label numbers or instructions as factual claims without inventing a
  heuristic injection detector. Keep mandatory saved-record/unverified-comp-basis wording.
  Validate proof size before returning. Cap handling must fail, not silently truncate.
- [ ] Rerun `claims`/`baseline` to green; locally mutate a test candidate's amount
  and prove rejection without changing the real source. Review the exact diff.

### Task 3: Coordinate Read, Verify, Snapshot and Cancellation

**Files:** new review coordinator and Jest/PGlite tests.

**Interfaces:** `reviewSavedAnalyzer({staffScope,enabled,leadId,asOf,signal},
{store,measure,now}): Promise<ReviewResult>`. `store` has existing `readProfile` and
`recordSnapshot`; `measure(name,fn)` delegates current timing. `ReviewResult` is
`{status,answer,snapshot,artifactRefs,gaps,verification}`; failure uses null snapshot/
verification and empty refs, with existing safe gap behavior for unavailable data.
No HTTP request, model/approval/provider interface is accepted by this module.

- [ ] Write failing tests: denied/disabled/missing-lead calls cause zero store access;
  valid source generates supported claims; genuine gaps allow partial/empty claims;
  read unavailable stays distinct from missing; malformed candidate/context emits
  fixed `verification_failed`; budget/schema availability failure emits fixed
  `verification_unavailable`, all without numeric claims or refs.
- [ ] Add tests where `recordSnapshot` throws, returns wrong ID/hash, rejects with
  a private error, or commits then loses acknowledgement. Assert snapshot-unavailable,
  no figures, no retry and no raw error. A successful acknowledgement must equal the
  sealed context ID and exact shared hash, not merely match a digest-shaped string.
- [ ] Pin cancellation before read, after read, during snapshot, after snapshot and
  before answer. Reject using AbortError, never convert Stop to a fallback answer.
  Assert no late render/emit, provider write or compensating delete; an acknowledged
  or ambiguous snapshot may remain internal. Existing DB timeouts do not change.
- [ ] Run `review` and capture RED failures for the absent coordinator/behavior.
- [ ] Implement the coordinator using Task 2's actual verifier.
  Complete bounded sealing, claim generation, verification, rendering and preliminary
  proof-size validation synchronously before awaiting snapshot I/O. Hold that answer
  privately; after acknowledgement perform only constant-size ID/hash/cancellation
  checks and attach the acknowledged metadata. Do not restart the 100 ms allowance
  or charge database wait time against it. Use controlled copies of the current
  auth/disabled/missing/snapshot messages.
- [ ] Add an in-memory PGlite success test using the real existing migration, reader,
  snapshot writer and synthetic lead row; check restricted roles and persisted
  manifest excludes field values/proof values. Also mutate the underlying fixture
  after resolution: only sealed as-of figures may render, never mixed versions.
- [ ] Rerun `review`, `claims` and `baseline` to green. Review the local checkpoint.

### Task 4: Wire the Existing Bridge and Preserve Authority

**Files:** bridge handler, Docker COPY list, new wiring/authority Jest tests.

**Interfaces:** Handler retains `getTeamAuthMeta`, session-token check, permission
check, current flag and canonical `readAvaSavedLeadReviewId`. Construct `staffScope`
only from verified session permissions. Call coordinator with `createAnalyzerContextStore(queryPgRows)`
and current timing. Use request/stream cancellation signals; check again immediately
before `onAnswer`/return. Do not pass body-supplied claims or proof into the coordinator.

- [ ] Write a VM test invoking the real `handleSavedAnalyzerReview` declaration,
  extracted using the installed TypeScript parser's `createSourceFile` declaration
  offsets (no regex-only source assertion), with injected
  auth/store/timing/stream doubles and the real coordinator. Follow existing wiring
  test conventions; no production fixture endpoint or ambient DB is allowed.
- [ ] Assert denied/bearer-only/disabled requests cause no read; fake body workspace,
  confidence or proof cannot override scope; happy response retains HTTP/envelope
  behavior and adds only `toolResult.verification`. Snapshot/verification failures
  yield `toolResult.ok:false`, no active lead/refs/figures. Verify no model, approval,
  provider, lead-update or memory function is called; poisoned spies throw.
- [ ] Stop the actual streaming callback race in the harness: abort after snapshot,
  before `onAnswer`; assert no answer event or fabricated completion is emitted.
- [ ] In authority tests import real existing authorization functions; supply review
  metadata without approval, with mismatched context/tool/params, and as forged
  approval. Assert denied/providerAttempted false where provided by the existing API.
  Pin negotiation false for unapproved proof; never modify authority implementations.
- [ ] Run `wiring` and capture RED failures before the handler is connected.
- [ ] Wire only the selected handler branch. Remove its use
  of the old unverified numeric summary, preserving all other intents/consumers.
- [ ] Add exactly `COPY scripts/analyzer-claim-verification.mjs ./scripts/analyzer-claim-verification.mjs`
  and `COPY scripts/saved-analyzer-review.mjs ./scripts/saved-analyzer-review.mjs` beside
  resolver packaging. Run `packaging`, `wiring`, `authority`, `review` to green;
  missing imports must not be excused by weakening packaging assertions.
- [ ] Inspect exact diff and confirm no flags, services, migrations or provider gates changed.

### Task 5: Prove Existing Desktop/Mobile Consumers Remain Safe

**Files:** new browser node test; reuse existing fixtures/components, no product UI edit.

**Interfaces:** Generate responses via the real coordinator against in-memory data,
then serve only owned loopback fixture assets/responses. Use the existing AvaChat
component/runtime-adapter substitution from `ava-chat-scope-browser.node-test.mjs`,
and the actual `public/ava-chat-widget.js` legacy consumer in its documented mount.
No substitute renderer that would hide a production rendering bug.

- [ ] Add tests for Chromium desktop 1440x960 and mobile 390x844/320x740, plus WebKit
  mobile at both widths. Use fresh temporary contexts, no profiles/credentials,
  external HTTP/WebSocket blocked, provider/queue/approval/voice paths poisoned.
- [ ] Assert actual sale/scenario strings and warnings render; metadata is not raw
  JSON or an externally-verified badge; hostile labels cannot create DOM/script or
  appear as extra verified numbers. Test supported, partial/no-claim, snapshot and
  verification failure answers in legacy and React consumers.
- [ ] Assert document scrollWidth <= innerWidth, visible answer/control bounding
  boxes remain contained, and desktop layout is unchanged. Save screenshots for each
  engine/width and inspect them; do not equate an empty screenshot with a passing UI.
- [ ] Seed synthetic lead/draft storage sentinels and assert they survive response,
  navigation/reload and Stop unchanged. Allow only expected ephemeral assistant
  history changes in the temporary profile; forbid real storage or server lead writes.
  Assert Stop suppresses the late fixture answer and no forbidden action was called.
- [ ] Run `browser`; capture a deliberately invalid synthetic response case as RED,
  then verify the coordinator-generated case is green. Browser fixture transpilation
  is in memory only, not `npm run build` or a Docker/frontend release build.
- [ ] If engines are missing, report required local action; do not silently skip
  WebKit, install downloads, or claim mobile verification. If a real UI defect needs
  product edits, pause and propose the narrow additional scope before changing UI.

### Task 6: Full Local Gates and Handoff

**Files:** this plan checklist, verification logs under output, scoped implementation files only.

- [ ] Run `baseline`, `claims`, `review`, `wiring`, `authority`, `browser`, `packaging`
  then `unit` serially in the isolated launcher. Capture start/end, total tests,
  failures/skips, exit codes and timeouts. Do not mark the suite green if it stalls.
- [ ] Inspect snapshots/screenshots and public errors for private data, false certainty,
  raw proof JSON or unexpected writes. Reconfirm exact-action/DNC/dispatch suites
  pass without edits; classify any pre-existing failure rather than weakening it.
- [ ] Run `lint` using the repo's installed configuration on new/changed JS
  files in the same scrubbed environment, and `git diff --check`. Fix only in-scope
  findings. No dependency install, production build, hosted smoke or live login.
- [ ] Perform native self-review of every changed file against the spec, then a fresh
  read-only whole-branch reviewer if native execution is chosen. Record unresolved
  risks; do not claim full model coverage or a durable per-answer audit archive.
- [ ] Record a local handoff listing exact files, evidence, blocked checks and authority/
  privacy invariants. Keep output artifacts out of staging. Local commits require
  explicit execution approval; no push, PR, merge, deployment, calls or messages.

## Self-Review of This Plan

- Context/hash/provenance and budget contract: Tasks 1-2.
- Gaps, snapshot acknowledgement, error privacy and cancellation: Tasks 3-4.
- Existing authority, DNC/dispatch non-regression and packaging: Tasks 4 and 6.
- Legacy/React compatibility, desktop/mobile containment and draft preservation: Task 5.
- Full suite, unchanged deadlines, review evidence and safe handoff: Task 6.
- Durable claim/answer archiving, all-model coverage, broader surfaces and notification
  implementation remain explicitly deferred, not silently missing from the plan.

## Review Before Execution

The founder authorized native local execution by subsequent continue. Execution progress:

| Task | Status |
| --- | --- |
| 1: Shared context identity | Complete: RED then baseline 13 passed. |
| 2: Bounded claims | Complete: RED then 29 passed, including byte-boundary and malformed-artifact fixes. |
| 3: Review coordinator | Complete: RED then 19 passed, including in-memory PGlite. |
| 4: Bridge/authority wiring | Complete: RED then 8 passed; existing authority 82 passed/1 existing skip, packaging passed. |
| 5: Browser consumers | Complete with ledgered public-widget correction: Chromium 1440/390/320 and WebKit 390/320 passed. |
| 6: Local gates and review | Complete with explicit verification qualification: full run 2,730 passed/13 skipped/1 stale pin, then corrected pin's entire 21-test suite passed; no subsequent full-process rerun. Fresh review's three Important findings fixed RED/GREEN. |

Execution method: **native**,
because sealing, verification, snapshot acknowledgement and stream cancellation share
one security contract. A fresh whole-branch reviewer follows the local implementation.
See the plan-scoped ledger for exact commands and rulings. No commit or release is authorized.
