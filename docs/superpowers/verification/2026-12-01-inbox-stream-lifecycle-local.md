# Inbox Renderer Investigation And Local Stream Safeguard

## Boundaries

Branch: `codex/inbox-stream-lifecycle`, based on merged `main` at `cc9ae189`.
The initial investigation and fix were local-only. The founder subsequently
authorized a scoped commit, push and draft PR to `main`, but no merge,
deployment, browser restart, live lead edit, provider action, call or message.
Existing encrypted draft backups remain local and untouched. The recovered
Inbox tab is not reloaded or edited during this investigation or publication.

## Evidence And Uncertainty

The earlier affected browser target emitted `Inspector.targetCrashed`. Its
trivial JavaScript and storage reads timed out while a separate Inbox answered
the trivial read in 6 ms. This confirms a renderer crash, not its cause.

A read-only Windows application-event query found no matching Chromium
exception in the recent four-hour window. The system had approximately 2.4 GB
free of 32 GB when inspected, but that later measurement cannot establish
memory exhaustion at the time of the earlier crash. No crash dump, browser
profile, seller content, or credentials were exported for diagnosis.
The newest file metadata in the local Crashpad reports directory was dated
November 29; no reliable mapping from that dump to the affected target exists,
and dump contents were not opened.

## Reproduced Defect

The shared `useRuntimeSnapshot` hook did not invalidate pending stream-session
handshakes after the last subscriber unmounted. A late handshake could open an
unowned socket; a remount could keep two sockets alive, and a retired socket
could deliver stale state to a new subscriber. An old rejected handshake could
also clear the current startup lock.

Actual React lifecycle tests with synthetic transport reproduced six failures
across Chromium and WebKit before the fix. The shared-current-socket positive
controls passed. The defect is a demonstrated resource leak and stale-data
risk; it is not established as the cause of the historical renderer crash.

## Local Fix

Each startup now has an ownership generation. Cleanup invalidates old
handshakes, detaches retired callbacks and closes the owned socket. Only the
current generation may open a socket, publish state, schedule retries or clear
the startup lock. Normal owned-socket reconnect behavior remains covered.

Polling intervals, request deadlines, snapshot payloads, saved drafts,
cache/lead persistence, provider approvals, route layout and send controls are
unchanged. The regression runs after Chromium/WebKit installation in the
existing Release Qualification workflow.

## Verification

- `node --test scripts/runtime-snapshot-lifecycle-browser.node-test.mjs`: 12
  passed across desktop Chromium and mobile-width WebKit. Covers late success,
  remount ownership, stale messages, shared consumers, late rejection and normal
  reconnect. Synthetic draft and cache values remain unchanged in every case.
- `npm run typecheck`: passed.
- Targeted hook ESLint and Prettier checks: passed.
- Isolated Vite production build to `.pbk-local/inbox-stream-build`: passed;
  existing large-chunk warnings remain. No deploy command was run.
- Unified Inbox and approval-unison smokes: passed.
- Workflow YAML and regression-step ordering: passed.
- Independent static review: one test setup-cleanup issue fixed by registering
  each successful browser launch immediately. Follow-up review found no
  remaining material issues in the reviewed scope.
- Full isolated unit suite: 96 suites passed; 2,673 tests passed and 13 skipped.
  All existing operation/query deadlines remained unchanged. The paged-coverage
  integration and scale fixtures confirmed protected sample history stayed
  unchanged within their original budgets.

Two older source-text smokes fail at assertions unrelated to this patch:
`command-leads-ux-smoke.mjs` expects obsolete activity-feed empty-state wording;
`ui-prototype-upgrades-smoke.mjs` expects a `systemTheme` source marker. Both
fail identically when all file reads are served from the unchanged committed
baseline `191208a938094042eb2b2f2d2a78b1f50edb4927`. Neither test or UI
expectation has been weakened or changed here.

The browser fixture compiles the actual hook and React, substitutes only the
external runtime transport, and blocks non-loopback browser requests. Unit
tests run with provider/database credentials removed and a loopback-only
network guard. No live data is used for reproduction.
The transport is simulated: these tests do not certify native WebSocket
performance, reproduce an out-of-memory crash, or prove historical causation.

## CI Diagnostic Follow-up

At `27cf5909`, Founder Verify passed, including the full 96-suite unit run
(2,673 passed, 13 skipped). Release Qualification passed all 12 new stream
lifecycle cases but failed its existing saved-lead handoff browser check:
mobile WebKit timed out waiting for the seller-profile Save button to become
actionable. Both Chromium sizes had passed. The unchanged WebKit fixture then
passed locally with its existing trace mode enabled, so the CI timeout's cause
is not established and no seller-profile product fix is claimed.

The follow-up enables that existing trace mode in the qualification step using
an isolated runner-temp directory. Only when that step fails, CI retains its
synthetic screenshots and Playwright traces for one day. Upload paths exclude
browser profiles, Vite caches, local draft backups and all other files. There
are no real leads or provider credentials in this browser fixture. The artifact
action is pinned to the verified `actions/upload-artifact` v7 commit.

The new workflow contract test failed before this wiring, then all 97 tests in
`release-qualification-ci.test.mjs` passed after it. The browser commands,
assertions, action deadlines, job deadline and fail-closed qualification reader
are unchanged. This is evidence collection, not a suppressed failure or proof
that the intermittent timeout is fixed.
