# Governed Analyzer Claim Verification

Date: 2026-11-30 (America/Los_Angeles)
Status: founder approved on 2026-11-30; native local implementation authorized by subsequent continue. No release authorization.

## Intent

Make Ava's saved-Analyzer review explain exactly what the saved evidence supports,
without implying that a model's confidence establishes truth. Start with one real
read-only bridge path, then use measured results to decide whether to expand.

The founder selected the reuse-first approach and approved this design on
2026-11-30. Existing drafts, lead values, approval authority and provider controls
must remain unchanged. The subsequent continue authorizes local execution only.

## Approaches

1. **Selected: extend existing PBK controls.** Add a bounded structured-claim verifier
   to the existing resolver/summary path. Reuse canonical identity, private snapshots,
   calculators and exact-action authorization. No new service or dependency.
2. **Not selected: offline third-party pilot first.** Evaluate named memory, policy
   and uncertainty packages against synthetic data before choosing an integration.
   This adds license, privacy, storage and model-access work before improving the
   current path. It remains a possible later research track, not part of this slice.

## Current Flow and Scope

Source baseline: main `5499adf88d3647e8df87dca55de40fa66fbd9eab`.

- `scripts/openclaw-local-server.mjs`, `handleSavedAnalyzerReview`, is reached by the
  existing `saved_analyzer_review` assistant intent on `/api/assistant/chat`.
- It requires a verified staff session with `canViewLeads` and the existing
  `PBK_AVA_ANALYZER_REVIEW_ENABLED` flag. A bridge bearer token alone is insufficient.
- `resolveAgentContext` in `scripts/agent-context-resolver.mjs` reads the exact
  workspace/lead, validates property/unit and source bindings, and derives artifacts.
- `recordSnapshot` writes a private context manifest/hash to the existing
  `pbk_agent_context_snapshots` table. It excludes artifact fact values.
- `summarizeAnalyzerContext` is deterministic. This branch does not call an LLM.

Keep that scope and deterministic behavior. Do not add a model call, retrieve chat
history or general memory, enable the flag in hosting, or broaden the resolver to
Inbox, campaigns, appointments, Rex research or all assistant intents in this slice.

## Goals

- Emit factual review figures only through a small explicit claim vocabulary.
- Bind every supported claim to this request's exact authorized context and source
  revision. Explain saved observations and assumptions without upgrading them.
- Separate source provenance, freshness, evidence support and uncertainty.
- Fail safely on invalid claims, missing audit snapshot, unavailable data or stopped
  requests. Keep existing exact-action/DNC/dispatch protections unchanged.
- Preserve current PBK answer presentation in legacy, React and Electron consumers.

## Non-Goals

No autonomous learning, raw transcript archive, vector corpus, weighted comp ranking,
new audit chain, external timestamp service, migrations, dependencies or sidecars.
No new UI route, approval queue, background polling or notification delivery.
No approval creation, auto-approval, provider action, live lead edit or deployment.
No claim to semantic verification of unrestricted prose or universal LLM coverage.
No retrospective certification of historical Analyzer math or stale source content.

## Proposed Contract

Add an internal versioned proof contract, proposed name `pbk.analyzer-claims.v1`.
Keep `pbk.analyzer-review.v1` context semantics and its existing database schema.

Only server-owned code builds claim candidates. Request/body fields named `claims`,
`artifactRefs`, `verification`, `confidence` or `contextHash` are not accepted as proof.
Unknown or malformed candidate fields fail schema validation; they are never used
as object paths, SQL, templates, functions, tool calls or policy instructions.

Each candidate contains a fixed claim code, exact artifact reference/revision,
typed value and a provenance-preserving role. Codes are an enumerated union:

| Code family | Supported statement | Required source |
| --- | --- | --- |
| Sale amount/date | The reviewed ATTOM record contains this amount/date. | Current `comparable_sale` artifact, exact typed field equality. |
| Scenario assumption | This saved scenario uses this asking price, ARV or rehab assumption. | Current `scenario`, allowed field from a fixed selector map, exact value. |
| Scenario ceiling | The existing calculator produces this base/downside ceiling from these assumptions. | Current bound scenario, required inputs and exact deterministic calculator result. |
| Saved Analyzer figure | The saved Analyzer record contains this ARV/MAO figure. | Current `analysis` artifact; statement always retains the unverified-comp-basis warning. |

Claim IDs are deterministic digests of the proof version, context hash, claim code,
artifact revision and canonical typed value. Use the existing canonical context
hash implementation through a shared export; do not create a competing hash format.
The random context ID/as-of in the existing hash identify a request snapshot, not
a stable cross-session content identity. Reuse that exact resolved object throughout.

Verification accepts only `ready`/`partial`, authorized PBK Analyzer contexts and
their exact request identity. Validate known artifact shapes, seal the bounded
server-resolved context before candidate generation, and check its exact shared
context hash again at verification. Require candidate refs/revisions to match that
sealed context. The current artifact digest includes private basis inputs that are
not present in the public artifact object; do not invent a second digest formula or
copy those inputs into snapshot metadata. This establishes integrity relative to
the trusted resolver output, not independent authentication of the upstream source.
Reject duplicate/ambiguous references, malformed dates, nonfinite numbers, unknown
claim codes, mismatched types, or out-of-scope artifact kinds. Zero is not missing.

The verifier independently checks candidates against source fields/calculator
outputs; it does not merely copy the candidate builder's assertion of support.
Tests must include hand-written expected results, not only generator/verifier
round trips. The calculator itself remains the existing PBK source of truth.

Proof output per claim includes only ID, code, artifact ref/revision, provenance,
freshness and support verdict; do not duplicate numeric values or scenario names
into proof metadata. The rendered answer remains the authorized value-bearing view.

## Truth and Provenance

- Existing `SOURCE` means recorded source data, not independently certified truth.
- Existing `OBSERVED` for saved Analyzer figures means the value was observed in a
  saved record, not that its valuation or comp basis is independently verified.
- Existing `PROPOSED` remains an assumption/scenario even after successful arithmetic.
- Support verdicts are `supported`, `unsupported`, `conflicting` or `unverifiable`.
  `supported` means supported by the scoped snapshot under the specified claim code.
  It never means externally confirmed, appraiser-approved, approved to act, or current
  beyond that snapshot's as-of time.
- Freshness remains the resolver's current/stale/conflicting evidence state. Preserve
  current missing/unavailable distinctions and warnings; do not add an arbitrary TTL.
- Uncertainty is `not_measured` in this slice. No invented percentage, score or
  high/medium/low probability. Future model inference never becomes an observation
  because its confidence is high.

No free-form model claims or clinical/legal/market conclusions are supported. A
future model adapter must propose typed claims and pass this contract independently;
support for these numeric codes would not certify the rest of that model's answer.

## Request Lifecycle

1. Keep current intent, feature-flag, staff session and permission checks. An
   unauthorized request must not read lead records, snapshot, verify or call a model.
2. Resolve the canonical context with the existing scoped reader. No tenant or lead
   fallback, session-history fallback, general memory, external provider or cache.
3. Check disconnect/cancellation and context/claim processing bounds. Construct an
   immutable internal review view, generate candidates and verify against the same
   evidence instance. No fresh data is silently mixed into a snapshot.
4. If evidence is partial, permit only claims supported by its current artifacts;
   use existing controlled gap messages for missing/stale/conflicting artifacts.
5. For structurally valid evidence, persist the existing context snapshot. Require
   matching returned context ID/hash before releasing any evidence-bearing answer.
6. Render only supported claims through fixed templates, alongside mandatory source,
   assumption, unverified-basis and gap warnings. Escape/control dynamic names; never
   treat saved labels as markup or instructions. No arbitrary narrative can append
   additional unchecked numeric claims.
7. Return the current assistant envelope with an additive `toolResult.verification`
   object: proof version, snapshot context ID/hash, status, `not_measured` uncertainty
   and bounded claim references. Keep `toolPlan:null`, `writeMode:'read_only'` and
   `providerWrite:false`. Existing status codes and auth/disabled messages stay intact.
8. Check cancellation again before streaming/emitting an answer. No speculative
   streaming of figures before snapshot acknowledgement and verification complete.

New verifier/schema/budget failures use explicit `verification_unavailable` or
`verification_failed` statuses with a fixed safe message and no figures, artifact
refs or verified badge. A single malformed/unsupported candidate makes the whole
numeric review fail closed; it is not silently removed to make the review look
complete. Expected evidence gaps are different: they produce a partial review of
valid claims plus visible gaps. Existing unavailable/disabled/auth/snapshot failures
never fall back to an unverified generic completion.

Stopped requests produce no answer/provider action. A context snapshot already
committed during cancellation may remain as an internal observation; it does not
prove an answer was delivered. Do not retry an ambiguously acknowledged snapshot
insert automatically, and do not alter approval/dispatch state to compensate.

## Bounds and Failure Handling

Proposed local verification limits: maximum 16 artifacts, 64 claims, 256 KiB bounded
context representation and 64 KiB proof metadata. Reject over-limit input rather
than truncate evidence and report completeness. A depth-bounded traversal/known
projection must enforce the byte limit before unbounded serialization of nested data.
The resolver's existing maximum three selected sales/three scenarios remains.

Use a 100 ms monotonic budget for the new synchronous claim stage, checking it
between bounded units of work, not a Promise race that leaves work running. This
is an additional ceiling, never an increase to any existing test/runtime deadline.
Avoid user-controlled regex or unbounded parsing in this stage.

Reuse existing database connection/query/statement deadlines unchanged. At this
baseline local query default is 5 seconds, hosted query default 12 seconds, subject
to existing configuration bounds. No new whole-request SLA is claimed here. At
disconnect, stop scheduling work; an already-running database call remains bounded
by its existing driver/server timeout. Never treat timeout as success or empty data.

If snapshot insertion or acknowledgement fails, emit only the existing safe
snapshot-unavailable response. No retries, raw DB errors, private values, tracebacks,
full source objects or credentials in public diagnostics.

## Approval Authority and Consistency

This read-only proof is not an authorization token. It cannot be supplied to queue,
approve, send, book, call or modify a lead. Keep provider-action bindings, expiry,
negotiation limits, DNC checks, dispatch leases and reconciliation exactly as they
are. Regression tests must show context/parameter tampering still fails the existing
exact-action checks and that this review never reaches an approval or provider tool.

The review reports an as-of snapshot. It is not a transaction lock against subsequent
lead changes and cannot authorize a future action using stale evidence. Any future
write integration needs its own fresh evidence and exact-action approval review;
that is explicitly outside this slice.

## Audit and Privacy Boundary

Retain the existing private snapshot schema, role restrictions and manifest
exclusion of fact values. No second ledger and no new raw artifact store. Response
proof metadata references that saved context and is available to the signed-in
operator. Do not send it to external memory or a new service.

First-slice persistence proves which context manifest/hash was recorded, not that
the exact answer/claim set was durably archived, delivered, or later replayable
after source changes. Durable per-claim/response auditing is deferred to a separately
designed extension of existing audit stores with retention and atomicity decisions.
Do not label this a universal immutable audit trail or independently verified truth.

## Presentation and Notifications

No new component or layout in this slice. Preserve existing conversational answer,
version labels, readable wrapping and PBK fonts/tokens. Structured proof metadata is
additive and must not appear as raw JSON or internal jargon in Ava's answer.
Do not repurpose existing generic success badges as factual-truth badges.

Future Action Center rows may point to source gaps or failed verification, but this
design adds no notification count, polling or delivery. It does not approve the
separate pending notification design or require its implementation first.

## Verification Required During Implementation

Use only isolated sample data, a stripped environment and outbound-network guard.
Runtime fixtures may use an owned loopback bridge and in-memory PGlite; never a live
provider/database, a saved browser profile or real staff credentials.

- Unit: valid sale/date/zero, assumptions and ceilings; saved-record versus truth
  wording; stale/conflicting/missing/unavailable; invalid identity/revision; duplicate
  refs; wrong field/type; unsupported claim; numeric mismatch; hostile names; resource
  limits, monotonic budget and cancellation. No inference-to-observation promotion.
- Store/route: unauthorized and disabled requests invoke no reader; source identity
  is server-owned; snapshot failure/mismatched acknowledgement emits no values;
  verified happy path returns only scoped proof refs; cancelled stream emits no
  partial figures; unavailable storage never falls back to chat memory.
- Authority: existing exact-action/negotiation/DNC/dispatch tests remain unchanged
  and pass; proof metadata cannot create an approval or provider attempt.
- UI: deterministic desktop 1440 and mobile 390/320 fixtures through the existing
  assistant rendering path, Chromium and WebKit as available. Check long names,
  gap/failure answers, wrapping, cancellation and absence of horizontal overflow.
  Verify there is no outbound request, lead edit, call, send or draft mutation.
- Run focused tests, packaging import check and the full local unit suite without
  extending deadlines or removing assertions. Production build and hosted smoke are
  release gates only after separate release authorization; not authorized here.

The prior 12 resolver/comp baseline tests passed; that result is not verification of
this proposed feature. Claude consultation is still unavailable: this is a native
repo-backed design, not a Claude-generated or Claude-reviewed implementation.

## Builder Choices and Next Gate

The builder may choose internal module/helper names, test file placement and fixture
organization. They may not broaden claim codes, service/dependency footprint,
authority, persistence policy, source scope or budgets without updating this design.

After the independent builder check and founder approval of this document, prepare
the implementation plan. Do not commit, push, build, deploy or touch Netlify settings
as part of design preparation. Keep production/previews private; demo/investor sites
and all drafts/lead records remain outside this work's write scope.

Independent builder check: completed 2026-11-30, with no blocking questions reported.
The author also clarified context sealing versus independently recomputing artifact
digests. The founder subsequently approved this design and requested the plan.
