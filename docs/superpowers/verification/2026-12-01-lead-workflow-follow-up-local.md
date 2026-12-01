# Lead Workflow Regression Follow-Up

Date: 2026-12-01 (America/Los_Angeles).

Branch: `codex/lead-first-operator-usability`. At the follow-up checkpoint, all changes remained local and uncommitted. This follow-up changes browser-test scaffolding and documentation only. The production Leads component, resolver and CSS hashes match the prior verified tree.

## Delayed Response Regression

The old assertion could pass while a delayed reply was still being processed. A test-only negative control demonstrated this: `--probe-stale-guard` served the synthetic browser the real compiled Leads module with its success-path cancellation check disabled, and the old test still passed.

The strengthened scenario now waits for the original last-call response and delayed full response to finish, allows two browser render turns, and checks both the original roster row and the selected preview. It preserves the original owner's assignment and exact next-step wording, rather than checking only that foreign text is absent from the selected preview.

Evidence:
- Old negative control incorrectly exited 0.
- Strengthened negative control exited 1 on the exact mismatch: expected `Ava`, received `STALE RESPONSE OWNER`.
- The normal, unmodified application passed Chromium 1440 dark / 1280 light and iPhone/WebKit 390 dark / 320 light.
- The normal matrix recorded zero business writes, zero external requests, unchanged synthetic records and preserved whole sample compose-draft/cache values.

The probe never changes the checked-out application source, server approval gates or normal test mode. It runs only against the harness-owned loopback fixture. Combining it with `--initial` is rejected so the negative control cannot silently skip its scenario. An exit of 1 is expected for the probe; it is not a normal application failure.

## WebKit Analyzer Investigation

The earlier missing saved-record summary did not reproduce:
- Standalone WebKit using the populated dependency cache passed; the saved summary appeared in approximately 2.3 seconds.
- Standalone WebKit using a unique fresh dependency cache passed.
- A fresh-cache sequential run passed desktop Chromium, Pixel/mobile Chromium and iPhone/WebKit. Its first Analyzer transition measured about 1.4s, 0.6s and 0.9s respectively, within the original 20-second assertion budget.
- The complete default three-case harness also passed with tracing disabled.

No Analyzer runtime fix was made because no reproducible cause was established. These passes do not prove the earlier failure was pre-existing, nor that it cannot recur. Its history is retained as an intermittent, unexplained risk.

Opt-in diagnostics now capture bounded same-origin timing events, pending request paths, page errors and local trace artifacts on failure. `PBK_LEADS_DESIGN_ENGINE=all|chromium|webkit` selects diagnostic cases; default remains all three original cases. `PBK_LEADS_DESIGN_TRACE=1` requires an absolute `PBK_LEAD_WORKFLOW_QA_DIR`; traces contain synthetic fixture data only and remain in that directory. Assertions, deadlines and normal scenarios were not weakened.

## Verification And Limits

- Fresh focused native run: 61 passed, zero failed/skipped.
- Fresh normal browser checks: four workflow cases and three Analyzer handoff cases passed. Traced diagnostic reruns also passed.
- Both modified harnesses pass `node --check`; `git diff --check` passes.
- Current mobile workflow and Analyzer screenshots were inspected directly.
- Production-source SHA-256 comparison passed for `Leads.tsx`, `leadTriage.ts` and `operator-workspace.css`.
- The preceding full unit run passed 96 suites / 2,673 tests, with 13 skipped. The build, shell, MCP and isolated bridge gates also passed on that production source. They were not rerun for this test-only follow-up; this is not a fresh full-suite/build claim.

Evidence logs and synthetic screenshots remain under the ignored `.superpowers/sdd/2026-12-01-lead-first-operator-ava-usability/` workspace. No commits, pushes, merges, deployments, billing/settings changes, Actors, real calls, messages, lead edits or cache/draft changes occurred. Netlify, demo and investor settings were not changed or freshly audited. Live privacy/provider operation, Figma fidelity and full assistive-technology behavior remain outside these offline checks.

The earlier broader request-count baseline and complete storage-key comparison limitations remain unchanged. The specific delayed-response Minor finding is now addressed by the stronger positive/negative checks above.

## Publication Preflight

The founder subsequently authorized committing this slice, pushing its separate branch and opening a draft PR to main. Merge, deployment and provider actions remain prohibited.

- Fresh publication checks: 23 workflow/triage/roster native tests plus 38 operator-session native tests passed; the existing full-roster bridge smoke passed.
- The complete four-case workflow browser matrix passed again on Chromium desktop and iPhone/WebKit mobile, with zero business writes and no external requests.
- `git diff --check` passed. The previously recorded full-suite/build results above were not rerun for this publication-only step.
- pbkcenter's saved visitor access requires team login for all deploys. Fresh anonymous GET checks returned 401 on `/`, `/leads` and `/settings`. No visitor settings or demo/investor sites were changed.
- Render services follow main or their separate staging branches, with preview generation disabled. The publication commit and draft PR title use `[skip netlify]` to prevent branch and PR-preview deploys; the commit also retains the `[skip render]` convention. GitHub CI is not intentionally skipped.
- Only the scoped source, tests and design/plan/verification documents are included. Unrelated `output/`, ignored QA artifacts, credentials, cache, drafts and lead data are excluded.

## Independent PR Review

A fresh read-only reviewer traced the production resolver and UI to the actual bridge producers. Two P2 findings were reproduced with fictional records:

1. Instantly replies can legitimately carry `stage: contacted` and `status: replied`. Treating those as competing stage aliases hid a valid stage. A new native regression failed before the fix; explicit assignment/root stage evidence now takes precedence over status, which is fallback only. Malformed or conflicting explicit stages and conflicting GHL labels remain unavailable. The reviewer found no actionable issue in the correction. The updated four-case Chromium/WebKit workflow matrix passed with zero business writes or external requests.
2. Manual intake can independently generate storage-row `id` and canonical `leadId`. The original root-ID equality fence consequently hid workflow metadata for those records. The founder explicitly approved aligning workflow display with canonical `leadId` routing while retaining nested ID safeguards. A new native regression reproduced RED before the correction. The display resolver now prefers a valid explicit `leadId`, otherwise `id`, rejecting malformed explicit IDs without fallback. Every nested ownership comparison uses only that canonical ID, never a storage-row ID. A copied root is normalized for the existing next-step reader with wrapper redirection stripped; shared helpers, intake producers and saved records remain unchanged. Browser fixtures now exercise distinct storage-row and canonical IDs through selected-detail hydration.

The original four-case matrix passed before the stage correction as well. The stale-response negative control again failed as expected on `STALE RESPONSE OWNER`, confirming that the positive test detects a deliberately broken cancellation check. Synthetic light/dark probes confirmed the actual HTML/body theme and stored preference match the requested theme; dark panel styling alone was not evidence of a theme-selection defect. No further test-harness finding was established. The previously documented intermittent Analyzer timeout and broader coverage limits remain open.

After the stage correction: 62 focused native tests passed, as did typecheck, the local Vite production build, release-alignment smoke and diff whitespace checks. The build retains its existing large-chunk warnings. The full unit/Founder and Release Qualification gates were green on the preceding commit; they were not rerun locally for this correction. Fresh CI must qualify the new commit. No deadlines, provider gates, live records, cache, drafts or privacy settings changed.

After the approved canonical-ID correction, the focused native matrix passed 63 tests; the extended seven-test resolver file also passed directly. Typecheck and the local Vite build passed with the existing chunk warnings. A browser attempt timed out at initial `page.goto` after 60 seconds while the local build was running, before any workflow assertion. This is not established as a product defect or a proven resource-contention cause. A standalone rerun, with unchanged 60-second navigation and 20-second assertion budgets, passed all four Chromium/WebKit cases, recording zero business writes/external requests and unchanged sample lead/draft/cache values. The failed attempt remains part of the evidence history.

The independent reviewer rechecked both corrections without editing files, found no further actionable issue, and independently passed 168 pure frozen-input identity/ownership probes. Both original P2 findings are now addressed. The earlier intermittent Analyzer timeout and stated coverage limits remain; this is not live release certification. No production action or shared-helper rewrite was performed. Fresh CI is required for the final pushed revision.
