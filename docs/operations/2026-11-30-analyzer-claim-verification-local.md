# Analyzer Claim Verification: Local Handoff

Date: 2026-11-30 (America/Los_Angeles)
Implementation branch: `codex/analyzer-claim-verification-20261130`
Implementation base: `4087bf527fc5ff16ac351340b745c09f329de73e`
Bridge-only release branch: `codex/analyzer-bridge-release-20261130`
Release base: current live bridge `9bab8d27a8337acd98acc26fddacbed6401fc0c8`
Status: implementation and review fixes complete locally; verification matrix complete with the test-reference rerun qualification below. The founder authorized a scoped commit, push and deployment on 2026-11-30. Release gates and hosted verification are pending; authorization is not evidence of deployment.

## Changes

- Existing resolver digest exported without changing snapshot identity; controlled
  gap text reused instead of creating a parallel evidence or memory service.
- New bounded structured claims module checks exact source/revision, role, typed
  values and deterministic scenario ceilings. Inference is never promoted by confidence.
- New review coordinator requires the exact snapshot acknowledgement before releasing
  figures. Missing storage, invalid proof, budget exhaustion or Stop fails safely.
- Existing staff-only handler uses the coordinator and returns additive proof
  metadata. Existing feature flag and authentication remain unchanged.
- Two runtime module COPY entries added to the existing Dockerfile; no build run.
- Existing canary fingerprint reference refreshed for the reviewed handler/imports.
  AST comparison against the base reconstructs the old handler and two imports,
  proving the remainder byte-identical. No exclusion or integrity assertion removed.
- No production frontend, provider-action, negotiation, DNC, dispatch, schema,
  dependency, lockfile or hosting-setting changes.

## Evidence

All commands use `node output/analyzer-claims-verify/run.mjs <mode>` in this branch,
with scrubbed environment, isolated profile/state and outbound network guard.
PGlite and all lead/property examples are synthetic and local.

| Gate | Latest result |
| --- | --- |
| Network denial probe | Passed: external fetch/TCP and unowned loopback blocked. |
| Resolver/comp baseline | 13 passed. |
| Claim verification | 31 passed after review fixes. |
| Coordinator/private snapshot store | 19 passed, including PGlite role denial. |
| Real handler wiring and proof-as-authority rejection | 8 passed. |
| Existing authorization/dispatch/DNC tests | 82 passed, 1 existing integration skip. |
| Desktop/mobile | Chromium 1440/390/320; WebKit 390/320: 5 passed. |
| Static runtime packaging | Passed: 226 reachable imports, 146 files. |
| Scoped ESLint / diff whitespace | Passed. |
| Full unit suite | Completed: 99 passed suites/1 stale-fingerprint suite; 2,730 passed tests, 13 skipped, 1 stale pin failure; 2,231.888 seconds. |
| Corrected fingerprint suite | 21 passed, 0 failed after test-reference-only update; all assertions/exclusions retained. |

Attempt 1 was deliberately stopped to apply independent review findings, not counted
as a passing suite. Its existing operational audit store tests passed 77 tests in
269.2 seconds; that slow suite was not modified or given longer deadlines.

The final runtime source did not change after the complete unit run. Its sole
failure was the old canary source pin, refreshed only after AST proof of the exact
approved handler/import changes. The entire affected 21-test suite then passed.
There is no claim of a subsequent single all-green full-suite process: the final
verification matrix combines that full run with the corrected-reference rerun.
This avoids repeating 37 minutes of unaffected fixtures after a test-reference-only
change; a release/CI run must still execute its normal complete gates.

The complete run also passed the 112,693-row/143,120,110-byte synthetic scale case:
233 operations, metadata batches <=128, peak query 1,636.3 ms and peak operation
12,342.7 ms, within the unchanged 2,000/15,000 ms fences. These are isolated fixture
results, not measurements of live leads or production latency.

Screenshots: `output/playwright/analyzer-claims/*-ready.png` and `*-recovery.png`.
Desktop and narrow WebKit screenshots were visually inspected for readable wrapping
and containment. Narrow answers use the existing scrollable conversation region.
The full shell/Electron wrapper was not separately launched; real AvaChat and stream
parser were tested through isolated in-memory adapters. No production bundle built.

## Independent Review

Fresh read-only reviewer Jason identified three Important issues. Each was reproduced
RED and fixed in one pass:

1. Empty current scenario lost its missing-input warning. It now retains the warning
   and reports partial support instead of complete support.
2. Wide malformed objects allocated a full descriptor dictionary before width checks.
   Traversal now reads individual enumerable data descriptors with cooperative
   time/width/byte/depth checks. It does not execute getters or serialize raw objects.
3. Browser fixtures overwrote storage on reload. They now seed once, check before
   reload, preserve Node-side action evidence and include a mutation-detection probe.

No additional independent re-review is claimed after the fix pass. Covering tests,
focused suites and the final full suite are the verification gates for those fixes.

## Rulings and Limits

- A new managed worktree protects the pre-existing dirty shared branch. Identical
  lockfiles permit a junction to installed dependencies, without installing anything.
- Calculated negative ceilings remain meaningful outputs, not missing values. Other
  amount inputs remain nonnegative. Hiding negative ceilings would hide deal risk.
- The public visitor widget does not consume this staff-only endpoint and was not
  given private Analyzer responses. An undiscovered alternate staff consumer would
  need its own compatibility proof.
- Browser transport fixtures use the actual stream parser. Their initial naive
  promise implementation ignored AbortSignal and was corrected, not product UI.
- The whole-bridge fingerprint must change when its reviewed handler changes.
  Only that reference/comment is refreshed after scoped AST comparison; the entire
  bridge outside the existing read-only canary projection remains pinned. Its
  implementation digest was `82f6089bddddca378a8f1f570539b2e6257314dd437f20fae118645b3bcf0024`.
- Reuse the complete-run results for unchanged runtime/tests and rerun the only
  changed test-reference suite. The limitation is no single all-green full-process
  run after that reference change; the evidence above is intentionally explicit.
- The 100 ms verification allowance is cooperative synchronous work accounting,
  not an OS-level preemption guarantee. Existing database deadlines remain unchanged.
- Pre-seal resolver limitations remain unchanged/outside this additive slice; no
  claim is made to universal model grounding or all-surface retrieval protection.
- Proof support is relative to the scoped as-of record, not external truth,
  appraiser approval or permission to act. Existing saved-analysis comp-basis warning
  remains. No uncertainty probability is invented.
- Context manifests remain private and exclude fact values. Exact response/claim
  sets are not newly archived; no claim of durable per-answer replay or immutable
  external auditing is made.
- Browser storage checks cover synthetic sentinels and the actual current consumer;
  they do not certify every historic draft format or cross-device recovery.

## Release Preparation

The release must retain the existing live staff-voice fix (`6fa8fe1a`). Publish an
isolated branch, not main, and deploy its exact
SHA to the existing Render bridge only. No Netlify deployment, migration, feature
flag, billing or provider-authority change is included. Netlify's saved project
visibility was freshly checked: production Private and Deploy Preview Private.
Render CLI access is authenticated to the existing PBK workspace. Automatic
deployment configuration remains unchanged; a future main release can supersede
this branch release until the Analyzer change is separately merged.

The initial main-based branch was rebased onto `b3e9134a` and retained deployed
voice commit `6fa8fe1a`. Its Release Qualification run `46442540012` reproduced an
unrelated duplicate UI status locator. Main's existing `cb72d8f9` fix passed the
unchanged Today regression locally on Chromium desktop/mobile and WebKit mobile.
Main's own qualification run `46441907090` independently fails an appointment
handoff focus assertion. Neither failure is represented as a passing qualification.

To avoid broadening a bridge release into unrelated UI repairs, the release branch
starts from the exact current live bridge revision and applies only the Analyzer
commits. It changes no frontend file or UI test baseline from that deployed revision.
At that point the combined bridge and Analyzer modules matched the main-based candidate;
fresh complete CI still runs on the release branch. The current Netlify frontend
is not rolled back or redeployed, and main's UI regressions remain separate work.

AST reconstruction against that live revision proves all bridge bytes
outside the Analyzer handler and imports unchanged. The original combined canary
fingerprint was `0f27c81ea9a7f01ac94ba6b3bb2fe82c9f42888d70e8bbd7a3cae398f18e9718`.
No fingerprint assertion or exclusion changed. Fresh release gates remain required.

During verification, another authorized release deployed inbound-routing
deduplication (`9bab8d27`) on top of `6fa8fe1a`. The Analyzer branch retains that
exact deployed fix. AST reconstruction against `9bab8d27` again proves that all
bridge bytes outside the approved Analyzer handler/imports are unchanged. The
updated combined pin is `044cb6cf8e535828744486d4cc92bf2bd255b8fec084028435fe9111a4461f84`.
No new routing change was authored for the Analyzer release.

## Safeguards

During implementation there was no commit, push, PR, merge, production/Docker
build, deploy, call, message, live lead edit or external memory write. The later
release authorization does not authorize calls, messages, lead edits or external
memory writes. Netlify and demo/investor settings remain untouched. Claude was not
used: its consultation remained unavailable.
The original shared dirty worktree remains intact. Output logs, temporary profiles,
screenshots and the plan-scoped ledger are local evidence, not release content.
