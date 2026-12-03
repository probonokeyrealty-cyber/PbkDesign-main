# Conversation Draft Recovery Implementation Plan

> **REQUIRED WORKFLOW:** Use superpowers:subagent-driven-development for future
> implementation unless the founder explicitly approves native execution. This
> slice used founder-approved native execution with independent safety review.

**Goal:** Recover conversation drafts across same-tab reloads and navigation without
mixing leads, channels, recipients or signed-in connections.

**Architecture:** Keep the existing composer and transport. Add a tab-only draft
store and a small React subscription. Namespace by a SHA-256 digest of the existing
connection/authentication context; never store credentials. Bind slots to thread,
canonical lead, channel and exact recipient. Use sessionStorage, not localStorage;
do not adopt old compose slots or closed-tab/cross-session drafts. Stored text is
browser-session data, not an encrypted or server-side backup.

**Tech Stack:** Existing React, TypeScript, Web Crypto and sessionStorage.

**Spec:** Earlier approved tab-isolated draft-protection boundary, plus the
confirmed component-local loss documented in the fourth real-estate wording pass.

## Constraints

Local only. Keep all existing changes, live tabs, encrypted backups, cache, lead
records, Netlify settings and provider approval controls untouched. No commits,
pushes, deployment, live provider/LLM requests, calls or messages. Existing static
previews remain alone. No automatic send, sender adoption, schedule execution,
cross-session migration or broad replacement/Undo redesign in this fix.

## Tasks

- [x] Reproduce reload loss with an isolated browser regression before source edits.
- [x] Test and implement a versioned session draft store: key isolation, malformed
  storage, storage-denied/quota warnings, unknown-send holds, atomic completion
  and protection of newer edits after async completion.
- [x] Integrate draft state in the existing composer. Save input synchronously;
  recover SMS/email body, subject and schedule fields separately. Require review
  of the recipient for recovered content. Retain DNC, consent, sender checks,
  manual invocation, approval gates and existing submission protection.
- [x] Run focused node and safety checks, TypeScript, a separate local build,
  independent review, desktop and 390px/320px WebKit synthetic tests.

## Verification

Tests may simulate store submission outcomes but never contact real providers.
Browser tests block all business writes and external connections; the existing
read-only sender-recommendation POST is fixture-served. Verify drafts after reload,
channel switching and navigation; check recipient changes, a separate tab, storage
failure and unchanged unrelated session/local markers. Verify no page overflow or
renderer errors. No live draft recovery claim is made by synthetic tests.

## Review Rulings

- Recovery failure is a warning, not a new authorization gate. Keep existing
  explicit manual sends available under their existing consent/approval checks;
  retain in-memory holds if session storage is unavailable. The warning makes
  clear that recovery cannot be promised in this state. No automatic retry.
- Scope memory-only fallbacks to the full connection/auth context as well. Never
  adopt an earlier connection's draft just because Web Crypto is unavailable.
- Detach dictation callbacks before stopping recognition; guard queued callbacks
  by mount, slot identity and revision so stale transcripts cannot change a draft.

## Results

- The pre-change desktop browser regression reproduced an empty body after
  reload. The final implementation passes the same recovery expectation.
- Thirty-two focused node tests pass: recovery store, actual dictation callback
  execution, and the four existing wording passes. Eleven targeted static/safety
  smoke scripts pass. TypeScript and a separate local Vite build pass; existing
  chunk-size warnings remain. This is not a full Jest unit-suite pass claim.
- Final Chromium 1440px and WebKit 390px/320px checks pass: SMS/email separation,
  subject and schedule recovery, navigation/reload, changed recipient and auth
  context, separate new tabs, quota-warning memory retention, explicit recipient
  review, DNC blocking, no credentials in draft storage, and unchanged unrelated
  session/legacy-draft markers. No business-write request or renderer error.
- Phone screenshots were inspected; the new recipient review guard wraps within
  the composer. Initial WebKit harness runs exposed cancelled read requests during
  rapid navigation. The final fixture owns its local API and settles reads before
  navigation under unchanged 20-second assertions, without filtering errors.
- Independent review found three issues (fallback scoping, warning/send coupling,
  late dictation). Each was fixed and covered; re-review has no remaining findings.
- `npm run test:conversation-drafts` runs the fifteen store/dictation regressions.
  They are Node tests, separate from the repository's Jest-only `test:unit` command.
- Read-only synthetic preview: port 4220, loopback-only, same-origin connections
  and all business writes blocked. Existing previews and live tabs remain alone.

## Limits And Preservation

Recovery is intended for this tab under the same authenticated connection. No
automatic cross-authentication migration, closed-tab recovery service, or server
backup is added. Browser session restore/duplicate-tab storage behavior remains
browser-controlled; only separate newly opened no-opener tabs were verified.
If storage or hashing is unavailable, keep the conversation open: in-memory
protection and existing manual sending still work, but reload recovery is not
promised. Malformed saved bytes remain untouched with a visible warning.

No legacy draft slot, encrypted backup, live draft, cache, lead record, provider
configuration, approval authority, Netlify privacy setting, demo/investor surface
or deployment changed. No commit, push, provider call, message, Actor or billing
action. The existing unrelated worktree changes and output directory are intact.
