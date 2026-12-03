# Operational Draft Safety Implementation Plan

> **For agentic workers:** REQUIRED WORKFLOW: Use `superpowers:subagent-driven-development`. Execute one focused implementation task, perform spec review and code-quality review, then move to the next task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Prevent the existing deployment recovery mechanism from clearing open operator work.

**Architecture:** Extend `src/app/utils/deployVersion.ts`; do not introduce another draft store or duplicate release system. Conservatively defer automatic reloads for open forms, entered text, and busy operations. Recheck immediately before the existing delayed reload and retain the existing stale-chunk recovery for idle workspaces. Once deferred, retain the hold for the document lifetime: closing or losing DOM controls is not proof the work was saved. Staff refresh manually after securing their work.

**Tech Stack:** TypeScript, the existing notification event, Node behavioral tests, disposable Chromium/WebKit fixtures.

**Spec:** The founder's request to fix operational gaps while preserving drafts, cache, lead data, privacy, and provider approval boundaries.

## Global Constraints

- Keep Netlify private and locked; no publication from this local fix.
- Do not change provider authority, send anything, save leads, or touch live form values.
- Do not persist form contents in a new browser store or log their text.
- Retain newer lead previews, Smart Lists, exact links, plain-language labels and draft recovery.
- Keep the existing 80ms reload delay and test deadlines; no timing waivers.

## Confirmed Evidence

- The live Create lead dialog contains entered text; its values exist in React state.
- `reloadForCurrentDeploy` currently writes a marker and reloads after 80ms without checking forms.
- Its route loader waits indefinitely once a reload is scheduled; late cancellation must settle back to the loader.
- Encrypted local backups are verified, but a backup is not permission to discard live work.

## Review Focus

- A form opens after the reload was scheduled: cancel without consuming the one-time marker.
- A stale route import fails while work is protected: reject normally instead of hanging.
- Repeated guard installation: do not accumulate event handlers or intervals.
- Storage is denied: never reload without the existing loop protection.
- A notification contains only generic wording, never draft text or seller details.
- Disabled form fields remain protected; pending Leads actions expose their existing busy lifetime.
- Vite errors remain visible while recovery is only scheduled, because the delayed attempt can be cancelled.

## Task 1: Reload Safety

- [x] Add behavioral regressions and observe the unsafe baseline fail.
- [x] Add the smallest shared work-preservation guard and one-time plain-language notice.
- [x] Protect manual browser reloads with the standard before-unload warning, where supported by the browser.
- [x] Preserve route-loader settlement when a pending reload is cancelled.
- [x] Verify behavioral tests, existing stale-chunk tests, typecheck and lint.
- [x] Verify synthetic desktop/mobile and reload-race scenarios with business network writes blocked.
- [x] Build locally and obtain an independent review.

## Verification Record

- Thirty focused Node regressions pass (22 shared-guard checks and eight intake checks); unsafe reload, late cancellation, disabled fields, DOM removal, swallowed preload failures, stalled version responses, misleading version notices, discarded-response cleanup and intake draft losses were observed failing before their fixes.
- Twenty-seven disposable browser checks pass on Chromium 1440px and WebKit 390px/320px. These include real stalled HTTP headers/body, proof that rejected/non-JSON response connections close and protection for temporarily closed React drafts. Business requests are blocked; no live records or credentials are used.
- The compiled Leads scenario passes on Chromium desktop/390px and WebKit 390px. Compiled Inbox draft recovery and business wording pass on desktop and WebKit 390px/320px.
- Existing conversation draft tests (15), approval-concurrency tests (16), lead-control safety, manual offline action routing, shell production boot, manual UX, primary-path reliability, production truth labels, connection-health and loopback heartbeat/deadline checks pass.
- Typecheck, lint, a separate local production build, and `git diff --check` pass. The build retains existing large-chunk warnings.
- A fresh source-only independent review found no remaining actionable defects in this scope after its findings were fixed.
- Final local Jest verification passed after Task 3 on December 3: 96 suites, 2,674 tests passed, 13 skipped, zero failures, 1,296 seconds. The long audit and coverage suites passed with original query/operation/test budgets unchanged. The log is ignored local output at `.pbk-local/deploy-draft-unit-final.log`. Task 3 also has fresh focused, compiled browser, typecheck, lint, formatting and build verification.
- Remote CI has not run for these uncommitted changes. Earlier release-branch CI is not proof for this new patch.
- Local synthetic read-only preview: `http://127.0.0.1:4214/leads`.
- Pre-handoff checkpoint: scoped changes are staged on `codex/deploy-draft-safety`; no push, merge, publication, restart, provider action, or live lead edit was performed. GitHub handoff and remote CI results must be verified separately.

## Task 2: Optional Version Checks Must Not Hold Navigation

**Evidence:** Every lazy route awaits `checkForNewDeploy`, whose fetch previously had no deadline. A response can stall before headers or during JSON body reading. Non-string build identifiers were also coerced into strings and could request a reload.

**Fix:** Give the entire optional manifest read a two-second cap using an abortable fetch plus a deadline race. Continue the existing route loader after failure, never retry the probe, reject malformed version identifiers, and ignore results arriving after the deadline. Clear the deadline and abort the owned request on every exit, including discarded non-OK/non-JSON responses with unread bodies. Use the neutral notice `Refresh paused` because an older-file error alone does not prove a new release exists. This does not change business-request, database-query, or provider deadlines.

- [x] Observe stalled-header, stalled-body and malformed-identifier regressions fail on the previous code.
- [x] Pass 21 focused Node tests, including an abort-ignoring transport, late-result suppression and shared-waiter release.
- [x] Pass actual Chromium/WebKit stalled HTTP response scenarios and discarded-body disposal.
- [x] Finish the full local unit suite without deadline changes.
- [x] Verify final typecheck, lint and build, then obtain fresh independent review.

## Remaining Operational Work

This fix does not make already-open older builds reload-safe, add durable lead-intake storage, or establish a clean audit of every PBK business workflow. Keep the current publication hold until the original form is secured. Investigate remaining connection/authentication gaps only from fresh read-only evidence; never guess or broaden credentials/approvals.

The latest encrypted-backup preflight stopped rather than proceeding after staff changed two work tabs to Settings and a Deal workspace, outside the existing Leads/Prospecting capture scope. Earlier verified encrypted copies are preserved. Do not claim those new active surfaces have a fresh verified backup or reload them as part of this local fix.

## Task 3: Preserve Temporarily Closed Seller Intake

**Evidence:** `openNewLeadModal` reseeded on each open and erased manual fields. A compiled WebKit reproduction lost the City field after close/reopen. The `?new=1` shortcut separately reseeded without registering draft protection. Creation also left fields editable while the submitted request was pending, and unlocked the old view before cold destination navigation committed.

**Fix:** Keep the existing React-only draft for the lifetime of the mounted Leads view; use one guarded initializer for both entry paths. Expose only a boolean unsaved-work marker to the shared update guard. Lock the native intake fieldset and close/new-intake controls during the existing action lifetime, and retain the old view's lock after successful navigation is requested. Errors before navigation still release the existing action lock. A fresh mounted Leads view can seed a new intake.

**Limit:** No new storage, browser-wide registry, live record writes, route-unmount persistence, crash recovery, automatic submission, retries or authority changes. This is same-view close/reopen continuity, not durable lead-intake recovery.

- [x] Observe manual-field loss, shortcut bypass, pending-create overlap and early-navigation unlock regressions before their fixes.
- [x] Pass eight focused intake checks plus 22 shared-guard checks.
- [x] Pass six compiled Leads scenarios: normal and cold navigation on Chromium 1440px/390px and WebKit 390px. Fixtures verify exact notes/spacing, changed Analyzer seed isolation, the closed-draft marker, one explicit fake create, disabled pending controls and destination readiness.
- [x] Correct the screenshot-discovered fieldset layout regression using the original scrolling DIV with an inner disabled fieldset. The geometry assertion was observed failing beforehand, then passed across desktop/mobile; inspect the final screenshots locally.
- [x] Pass final build, typecheck, lint, lead-control safety, compiled wording and Inbox recovery checks, and independent source review.
- [x] The founder continued the quoted request to push a draft PR. Proceed with the combined release on `codex/deploy-draft-safety` for review and remote CI only. Do not merge, mark ready, publish, change protection, or touch live records/communications. PR #188 remains draft and unmerged.
- [x] Prepare the verified, scoped patch for a feature-branch commit and draft PR to `main`. Verify its exact head and report remote CI separately; do not treat local proof as remote success. Publication still requires a separate safe-release preflight protecting all active work.
