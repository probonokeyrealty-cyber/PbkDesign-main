# Real-estate language: local first pass

> **REQUIRED WORKFLOW:** Use superpowers:subagent-driven-development for future
> implementation unless the founder explicitly approves native execution. This
> slice used founder-approved native execution with independent safety review.

## Scope

Use the existing PBK interface and routes. Keep AI agents, Ava, Rex, wholesale
deal terms, and source evidence. Replace implementation jargon in navigation,
lead work, Inbox, and common page states with plain business language.

## Implementation

1. Add regression checks for navigation labels, source disclosures, and lead copy.
2. Align navigation and favorites: AI agents, Team knowledge, Playbooks.
3. Keep technical source evidence behind Source details. Do not imply that a
   wired endpoint proves that an operation succeeded or that data is fresh.
4. Rewrite app-owned messages and form descriptions, preserving approval,
   opt-out, pending confirmation, simulated-call, and destructive-action meaning.
5. Run isolated checks, typecheck, local build, and synthetic Chromium desktop /
   WebKit phone checks, including narrow-screen overflow and source disclosure.

## Safety

No route, endpoint, actor, storage key, data model, calculation, approval gate,
provider policy, or user-authored content changes. No live-data actions, push,
deployment, messages, or calls. Leave production, demo and investor sites alone.
This is the first wording pass, not a claim that every specialist/settings view
or every externally returned error has been rewritten.

## Local Results

- Navigation, pinned pages, lead forms, Inbox messages, common page states, and
  source/build disclosures updated. AI-agent names and technical source evidence
  remain available.
- Screenshot review found mobile navigation covering the seller form's source
  details. A scoped rule hides that navigation only while this form is open;
  browser checks confirm it returns after Cancel.
- Four copy/layout regression tests, two lead-evidence identity/revision tests,
  eleven targeted smoke scripts, TypeScript, and the local Vite build pass.
- Compiled-build Chromium 1440px and WebKit 390px / 320px checks pass with
  synthetic records, intercepted requests, no business writes, no renderer
  errors, and no page/form horizontal overflow. Synthetic storage markers stay
  unchanged across the check and reload; these are not live draft recovery tests.
- Cold development-server runs timed out. A combined final run also timed out
  during a WebKit click; the isolated phone-only rerun passes without changing
  interaction deadlines. No claim of improved runtime performance is made.
- The local preview serves synthetic data only, blocks writes, and limits browser
  connections to its own origin. No hosted/runtime smoke or full unit suite was
  run for this local wording slice. No commit, push, or deployment was performed.

## Second Pass: Appointments And Notifications

Continue the same approved business-language direction locally. No new notification
delivery, calendar integration, or automated follow-up is in scope.

- [x] Test delivery labels: missing status must not say Sent; known pending,
  failed, sent, and approval-required states stay distinct.
- [x] Rewrite callback notices to identify PBK's callback list, not imply a
  confirmed external calendar booking. Keep call and booking operations unchanged.
- [x] Simplify campaign wizard, hold requests, cost caveats, and Calendar source
  warnings without editing source identifiers, stored drafts, or provider gates.
- [x] Run focused regressions, TypeScript, a fresh local build, and synthetic
  desktop/WebKit mobile read-only checks before updating the local preview.

### Second-Pass Results

- Five notification/campaign-copy regressions, the four first-pass regressions,
  four calendar-projection tests, eleven targeted smoke scripts, and the campaign
  prototype smoke pass. TypeScript and the separate local build pass.
- Chromium 1440px and WebKit 390px / 320px checks pass for missing versus confirmed
  message delivery, campaign wizard instructions, proposed calendar appointments,
  limited overlap checks, and callback notification fit/dismissal. No business
  requests were issued, and a synthetic storage marker remained unchanged.
  The toast layout check dispatches a synthetic notification, not a real callback.
- Independent read-only review found no actionable second-pass issues.
- An additional `shell-callmode-callfloor-smoke.mjs` check fails its existing
  CallMode note-sync source assertion. Replaying the unchanged HEAD test against
  HEAD fixtures reproduces the same failure. The test and CallModeTab are unchanged;
  this is not a passing full-suite claim or a completed functional notes audit.
- A new loopback-only preview serves this build with synthetic records, a
  same-origin connection policy, and write requests blocked. The prior preview is
  left running rather than reloading any existing browser tab. No commit, push,
  deployment, live-data action, notification-permission request, call, or message.

## Third Pass: Deal And Property Review

Continue the same approved local language direction in staff-only components.
Leave the shared investor PropertyLog workspace, formulas, claim verification,
source matching, comp selection, request bodies, and saved records unchanged.

- [x] Update evidence-brief regression expectations first: plain record-section
  wording must retain original capture dates, unavailable sections, and the
  distinction between sales to compare and reviewed comps.
- [x] Simplify saved-photo and Call Mode notices. Keep call notes, follow-up
  requests, offer email approval, and delivery confirmation clearly distinct.
- [x] Run focused regressions, TypeScript, a local build, independent review, and
  synthetic desktop/WebKit phone read-only checks. Do not refresh live evidence,
  save notes or lead edits, call, send, push, or deploy.

### Third-Pass Results

- Saved property summaries use record-section and reviewed-comp wording. Older
  capture dates, unavailable sections, suggestion-only sales, and photo freshness
  caveats remain explicit. No underwriting or claim-verification logic changed.
- Call Mode notices identify PBK callback entries separately from confirmed
  bookings and offer email requests separately from delivery. Note scope, save
  guards, metadata, request bodies, and approval behavior are unchanged.
- Twenty-nine focused node tests pass, including property identity, saved comps,
  notification/deal wording, timestamps, and unreviewed evidence. Eleven
  targeted smoke scripts, Analyzer input safety, mobile structure, TypeScript,
  and the new separate local Vite build pass.
- Chromium 1440px and WebKit 390px / 320px read-only browser checks pass with
  synthetic saved records, preserved older dates, zero reviewed comps for
  suggestions, saved photos, unchanged notes after reload, no renderer errors,
  and no horizontal overflow. Read-only script selection is fixture-served;
  property refreshes, note/lead saves, calls, and email requests are blocked.
- Independent review found no actionable scoped issues. The known pre-existing
  legacy CallMode note-sync source assertion remains outside this pass; its
  effect and dependency array were not changed. No full unit-suite claim.
- A new loopback-only read-only preview uses synthetic fixture data and blocks
  business writes and external connections. Existing previews/tabs remain alone.
  No commit, push, deployment, provider action, Actor run, billing change, or live
  draft/cache/lead-data change. Shared investor and demo interfaces were not edited.

## Fourth Pass: Inbox Conversations

Continue the approved language pass locally in the composer, new-conversation
dialog and timeline. No changes to drafts, recipient resolution, send outcomes,
consent checks, approval gates, event actions, payloads or saved records.

- [x] Add and run failing outcome/guard/copy regressions before source edits.
- [x] Replace technical app-owned wording, retaining uncertainty and Undo.
- [x] Verify focused regressions, TypeScript, a separate build, independent
  review and synthetic desktop/WebKit phone read-only checks.

### Fourth-Pass Results

- Simplified app-owned sender, contact, conversation-opening, timeline and
  unconfirmed-send notices. Accepted-for-sending is still distinct from delivery;
  opening a conversation explicitly sends nothing. Ava remains named.
- Independent review caught loss of the accepting service name. Retained it in
  a closed Source details disclosure; the receipt renderer is tested for closed
  state and React escaping. Re-review found no remaining scoped issues.
- Seventeen focused wording/receipt/guard node tests, eleven targeted smoke
  scripts, TypeScript, diff checks and the separate local Vite build pass.
  Existing build chunk-size warnings remain; no full-suite pass is claimed.
- Chromium 1440px and WebKit 390px / 320px pass with synthetic records, DNC
  blocking, channel switching, draft retention during the tested interactions,
  dialog fit, no horizontal overflow and no renderer errors. Phone dialogs use
  a separate synthetic page so the drafted conversation is never navigated away.
  The read-only sender-recommendation POST is fixture-served; business writes and
  external requests are blocked. A teardown request was refused at the sanitized
  loopback-only proxy, with no live endpoint involved.
- Existing conversation-composer drafts are component-local. This pass neither
  adds durable recovery nor claims protection across reload/unmount. That remains
  a separate functional gap; no live Inbox tab or encrypted draft backup was used.
- The new loopback-only synthetic preview runs on port 4210. Existing previews,
  tabs, drafts, cache, saved lead records, Netlify settings and provider authority
  are untouched. No commit, push, deployment, message, call, Actor or billing action.
