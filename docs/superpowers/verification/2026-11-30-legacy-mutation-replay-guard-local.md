# Legacy Mutation Replay Guard: Local Verification

## Scope And Revision

- Local uncommitted implementation on codex/legacy-mutation-replay-guard from origin/main 1126eea07819be89b8687803585adc89ac5ae190.
- Founder selected native execution of the guard-first plan. No commits, push, app build, deploy, Actor, call, send, live-data or billing/settings actions authorized or performed.
- PR176's branch remains unchanged. The existing linked worktree was reused on a new branch; primary checkout, unrelated output/, saved cache/dataset, drafts and lead data were not edited.

## Changes

- fetchWithTimeout permits fallback only for GET/HEAD, with captured authority unchanged and the original deadline/caller cancellation still valid. The fallback can be dispatched once, not repeated by the outer catch.
- invokeOpenClawTool uses /invoke once with the original body/headers and 12000ms timeout; it does not probe alternate write routes. Lost network/body/JSON results remain uncertain, with check-status-before-retry guidance and no success event.
- After separate explicit approval, postOpenClawEvent uses /events once with the original auth precheck, supplied configuration, body/headers, JSON result and 9000ms timeout. It no longer probes /api/events after an ambiguous failure.
- Existing 6000ms default/custom fetch budgets remain unchanged. No server authority, approval, dispatch ledger, state schema, diagnostic metadata, UI styling, stored configuration or read cache behavior was altered.
- New isolated regression fixtures extract real named legacy declarations through TypeScript AST without booting the app. The existing hosted-proxy gate now includes the native guard tests; browser smoke is available as a manual package command.

## Evidence

- RED: actual old legacy functions dispatched mutations twice via host fallback; after the transport fix, canonical invocation still probed four routes. The new tests reproduced those failures, ignored caller cancellation, authority changes and repeated read fallback before patching.
- Task 1 GREEN: 68/68 native regressions, zero skipped.
- Task 2 GREEN: 83/83 native regressions, zero skipped, including payload/header/event compatibility, malformed/lost body, HTTP rejection and the unchanged 12000ms invoke deadline.
- Review fix RED/GREEN: falsy method values reproduced 20 failures (91 passes). Defaulting only undefined to GET passes 111/111, zero skipped; null/false/0 native browser coercion also retains one dispatch. Empty-string method remains non-read in the fake-fetch matrix; real Fetch rejects invalid methods without dispatch.
- Event-slice RED/GREEN: 12 failures and 114 passes before removing event route probing; 126/126 native regressions pass afterward, zero skipped. This includes event HTTP/auth rejection, lost acknowledgement/body/JSON, supplied config/body/headers/result, missing endpoint/auth preconditions and the unchanged 9000ms deadline. Chromium and WebKit fixtures also pass event success/503/lost acknowledgement/malformed JSON.
- Browser: Chromium desktop 1366x900 and WebKit mobile 390x844 passed isolated function-fixture cases for success, 503/lost acknowledgement/malformed JSON, read recovery, session replacement and cancellation. Disposable sample draft and lead storage entries were unchanged; all network routes were fulfilled/aborted by fixture handlers. This is not hosted UI parity or a full-shell visual test.
- Targeted final checks on the combined tree: chat 45/45 and proxy Jest 52/52; runtime-bridge-error-smoke, netlify-bridge-proxy-auth-smoke and test:runtime-bridge-hosted-proxy exit 0. The latter includes all 126 native regressions.
- Full unit suite on the combined final code: exit 0, 96/96 suites passed; 2673 passed, 13 existing skipped, 2686 total, 1796.35s (unit-events.log). Ran in an OS-only child environment with a loopback-only HTTP/socket guard; no query, operation or test deadline was changed. Operational audit coverage passed 20/20, paged integration 2/2, audit store 77/77 and bounded census scale 1/1. The paged fixture retained 1441 checkpoints with peak query 463.54ms and operation 6878.89ms, below the unchanged 2000ms/15000ms fences.
- Earlier partial evidence: first run interrupted for the review fix after audit coverage passed (unit-full.log); second run interrupted after event-scope approval following audit coverage and paged integration passes (unit-final.log). Neither partial run is counted as full-suite proof. The completed combined run supersedes both.
- Node syntax checks passed for the new fixture and browser smoke; git diff --check passed.
- Independent fresh whole-branch review: completed; no Critical finding, one Important patch defect reproduced and fixed through RED/GREEN above. One Minor coverage gap deferred: directly change authority/session/caller cancellation while asynchronous response classification is pending (current code rechecks correctly). Pre-existing Brain retry paths remain outside approved scope.
- A separate focused read-only review after event-scope approval found no Critical, Important or Minor defect in that addition. It confirmed preserved auth/config/body/9000ms contracts and single canonical dispatch. The combined full suite subsequently passed. Event replay is now fixed within scope; Brain retries remain outside it.

Ignored per-plan logs live under .superpowers/sdd/2026-11-30-legacy-mutation-replay-guard/. They contain synthetic test evidence only and are not for publication.

## Limits And Pending Scope

- The event-dispatch gap discovered by call-site audit was included only after the founder explicitly approved it; the event-only fix/tests are recorded above. Do not extrapolate to all legacy mutation entrypoints.
- Independent review also found existing attachment/source Brain ingest handlers fall back to ingestResearchDoc at index.html lines 31865 and 31955 after upload/ingest or a later state-refresh failure. They can create another document after an ambiguous first write; unchanged pending separate scope approval.
- Successful response-body stalls after headers, stale successful reads/caches, application-level payload validation and browser/provider exactly-once delivery are not solved here. Canonical-route-only behavior intentionally fails visibly for alternate-route-only bridges.
- No local application build, hosted smoke, deployment, UI screenshot/overflow certification or live provider-delivery proof was run. These are not implied by function-level browser results.
- Request-reference/timing instrumentation and generalized shutdown/draining remain separate design work, not implemented here.

## Rulings

- Reused the existing linked worktree on a new origin/main-based branch rather than creating another worktree; branch/status verification protects against accidental carry-over. No unmerged cache implementation was included.
- Kept a PowerShell-compatible manual execution ledger and retained ignored evidence because commits are prohibited; exact per-task commands/results replace shell-specific helper scripts.
- Wired the new native tests into the existing hosted-proxy gate via package.json so future CI discovers them; no dependency or deployment workflow change.
- Dispatched the one fresh static reviewer while the long full unit suite runs; final claims still require final test results and review findings to be resolved.
- After the founder separately approved the event safeguard, restarted full verification on combined code and requested one focused review of that new slice, not a re-review of earlier fixed findings. Extra test/review time avoids certifying superseded code.

## Final Disposition

Approved local transport/invoke/event work is complete and uncommitted on codex/legacy-mutation-replay-guard. PR176 and its branch remain untouched. No commits, push, app/container build, deployment, live cache/lead/draft operation, provider request, Actor, call or message was performed. Netlify and demo/investor settings were not changed. Release/build/hosted validation remains separately gated; this receipt is not a release authorization or a claim that every outer legacy write handler is replay-safe.
