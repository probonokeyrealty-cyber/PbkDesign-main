# Lead-First Workflow Display: Local Verification

Date: 2026-12-01 (America/Los_Angeles).

Status: implemented locally. The full unit suite and latest normal browser checks pass. The approved follow-up strengthened the delayed-response test and added diagnostics; the earlier WebKit Analyzer failure did not recur, but its cause remains unexplained. See `2026-12-01-lead-workflow-follow-up-local.md`. No integration or deployment performed.

Branch: `codex/lead-first-operator-usability`, based on `0888c1790294907a24cee32cd939b33f0ae11bb4`. Changes are local and uncommitted. The legacy replay-guard branch remains separate.

## Scope

Implemented the approved Claude-assisted design direction in the existing Leads roster, mobile cards and selected preview. A pure resolver distinguishes recorded, empty, unavailable and conflicting assignment; preserves exact next-step wording; separates a saved next-stage choice from current-stage provenance; and validates stage-change timestamps. No action handler, disabled gate, endpoint, polling, draft store or write authority changed.

No new Figma file, licensed asset, external source upload, BrowserOS live test or production action is claimed. The existing PBK fonts, tokens and shell remain in place.

## Isolation

Tests use fictional leads and disposable browser profiles. The local launcher removes ambient provider/database credentials and preloads a non-loopback network guard. Browser routes block non-fixture traffic and WebSockets; stream-session handshakes are counted separately from business writes. Vite caches and screenshots stay under this plan's ignored `.superpowers/sdd/2026-12-01-lead-first-operator-ava-usability/qa/` directory or an owned temporary directory. Unrelated `output/` is not used.

Netlify settings, demo/investor sites, real cache, real drafts and lead data were not accessed or changed. This is not a fresh live privacy attestation. No commit, push, deployment, Actor, billing change, real call or send was performed.

## Evidence

- Native RED: missing resolver export; malformed assignment containers. Both became GREEN without removing assertions.
- Browser RED: missing Assigned to metadata group in the actual app. Separate 44px target assertion failed before the CSS adjustment, then passed.
- Targeted native run: 61 passed, zero failed/skipped, including workflow, existing triage, roster availability and operator-session safety contracts.
- Existing full-roster smoke plus new resolver tests passed. Lead controls, Lead Portal route, mobile workspace and hosted-proxy gates passed.
- Typecheck, local production build, root-shell promotion, built-shell browser boot, MCP typecheck and isolated bridge suite passed. Build retains existing large-chunk warnings; budgets were not changed.
- Expanded workflow browser matrix passed Chromium 1440 dark / 1280 light and WebKit 390 dark / 320 light. Verified assignment states, literal and complete next-step text, independent stage review, invalid time omission, exact encoded-ID navigation, richer selected detail, delayed foreign selection protection, search/filter/paging, keyboard return focus, no overflow, hidden responsive focus exclusion, 44px actions, unchanged sample records and preserved sample compose draft/cache across reload.
- The final workflow matrix used iPhone touch-device emulation for both WebKit widths, loaded all three PBK font families, compared the whole stored compose draft/cache values, and recorded zero business writes and zero external requests. Existing stream-session handshakes were fulfilled locally (6-10 per case), never forwarded.

Screenshots: `qa/workflow/leads-<engine>-<width>-<theme>.png` and `workflow-detail-<engine>-<width>-<theme>.png` under the ignored plan workspace. Final desktop and mobile samples were inspected directly, including a 320px long-word/literal-text detail capture with no footer overlay.

Final corrected-tree `npm run test:unit`: 96 suites passed; 2,673 tests passed, 13 skipped, zero failed; 1,307.885 seconds. The isolated final gate runner exited 0. Query/operation/test deadlines were unchanged. A final direct run of the five new resolver tests and `git diff --check` also passed. All selected build, shell, MCP, bridge and workflow-browser gates were rerun successfully after the timestamp fix.

The existing faster-triage browser harness passed Today starting-action checks and Chromium 1440/390/320 plus WebKit 390, preserving its original assertions and deadlines.

The existing leads-design harness first timed out during a cold 30-second page load, before assertions. Its warm-cache rerun passed Chromium desktop and mobile but failed WebKit at the then-current `scripts/leads-design-browser-smoke.mjs:292`: the Analyzer summary `ATTOM public records · Saved record` was absent. The captured accessibility tree still contained the saved property snapshot. Neither Analyzer source nor this assertion was changed. That initial run remains a failed gate, not a proven pre-existing defect. The approved follow-up passed all reruns without reproducing the cause; its evidence is recorded separately.

## Test Scaffolding Repairs

The baseline roster VM omitted both the synthetic URL and the now-used full-view loader. The fixture now supplies its synthetic URL and extracts the real loader with its existing query fixture injected at the persistence boundary. Assertions and production server code remain unchanged; the baseline became 18/18 green.

The older triage harness gains an ephemeral loopback port only when the optional isolated QA directory is enabled: its port-5173 collision was reproduced without touching the other listener. Default paths and behavior, test scenarios, assertions and deadlines are unchanged.

## Pending

- The historical WebKit Analyzer failure remains unexplained, although all follow-up reruns passed. No runtime fix or live release qualification is claimed.
- Broader request-count/storage comparisons remain limited as described below; the delayed-response test was strengthened in the approved follow-up.

## Fresh Review

One fresh read-only whole-change review examined the tracked diff and new tests/docs directly. It identified an Important defect: date-fns accepted an invalid offset such as `+24:00` that the native date renderer rejected. This was reproduced by both native and browser RED tests. The resolver now requires both calendar validation and native-renderer validity. All 61 targeted native tests, the build/shell/MCP/bridge gates, all four workflow browser cases and the full unit suite passed after the fix. The obsolete pre-fix full-unit run was stopped, not counted as a full-suite pass; its first integration file passed both cases within the unchanged budgets.

Initial deferred Minor: the delayed-response test did not await response completion before its negative assertion. The approved follow-up now waits for both relevant responses and render turns, checks the original row and selected preview, and rejects a deliberately broken-cancellation control. See the follow-up receipt for evidence and remaining limits. Existing product guards remain unchanged. No second reviewer was dispatched.

Coverage limits: hydration assertions check initial request identities, not a complete per-action request-count baseline. Full local/session storage snapshots are captured, while preservation assertions compare the whole sample compose-draft/cache strings, not every preference/session entry. Live privacy/provider operation, Figma fidelity and complete assistive-technology behavior are not certified by this offline review.
