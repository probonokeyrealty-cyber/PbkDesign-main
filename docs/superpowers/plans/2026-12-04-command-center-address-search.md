# Command Center Address Search Implementation Plan

> **For agentic workers:** REQUIRED WORKFLOW: Use `superpowers:subagent-driven-development`. Execute one focused implementation task, perform spec review and code-quality review, then move to the next task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Offer Google address suggestions on physical address entry fields and populate the current form gracefully after explicit selection.

**Spec:** The founder's December 4 request: address search throughout the Command Center, with a dropdown that fills the screen being used.

**Architecture:** Extract a shared controlled address picker from the existing Analyzer picker. Reuse `fetchAddressSuggestions` and the existing authenticated bridge endpoint; keep provider credentials server-side. Preserve each form's state, validation, pending guards and explicit save boundary. Full-address fields receive a formatted address; split forms receive street/city/state/ZIP in one local state update.

**Tech Stack:** Existing React, TypeScript, Radix popover, PBK CSS tokens, Node and disposable Chromium/WebKit fixtures. No new dependency or provider configuration.

## Scope and Boundaries

- Physical subject/property, comparable-sale, contact/contract postal address entry and address-mode parcel lookup; inventory actual active entry points before claiming complete coverage.
- Do not replace email fields, parcel-ID input, private lead searches, notes, prompts or template bodies with Google searches.
- Keep PR #195 and its branch unchanged. This task uses `codex/google-address-dropdown`. On December 5 the founder authorized committing and pushing the address changes and opening a draft PR to main; merging, deployment and production setting changes remain prohibited.
- Preserve unrelated drafts, notes, seller details, prices, comps and lead identities. Typing and selecting do not create/save leads, send documents, place calls or dispatch agents.
- Preserve existing explicit property-intelligence refreshes; Google address completion must not trigger extra property-fact lookups or evidence writes.
- Keep existing Google US-address validation, session tokens and limits. No real Google queries or credentials in tests. No new address suggestion cache or logging.
- Keep manual entry available when search is unavailable. Retain visible Google Maps attribution for its suggestions.

## Shared Picker Contract

`AddressSearchField` accepts controlled `value`, `onChange(value)`, optional `onSelect(address)`, and existing native input attributes including labels, classes and disabled/read-only states. `onSelect` receives the existing `AttomPreviewAddress` shape. Without a structured callback, selection invokes `onChange` once with the full address.

- Reuse the current 350ms debounce and minimum four characters.
- Abort superseded requests through the existing bridge request signal; ignore late responses after edits, blur, disable, record replacement or unmount.
- Use an independent Google session per field/search; terminate it on selection or abandonment without resetting a newer session from an older response.
- Keyboard arrows, Enter selection without form submission, Escape dismissal, touch selection and unique accessible list IDs.
- A collision-aware portal keeps the dropdown visible above modal scrollers and mobile navigation without changing PBK styling.

## Tasks

### 1. Shared Picker and Analyzer

- [x] Reproduce the current automatic-mode Analyzer bypass with a synthetic browser regression.
- [x] Add the shared picker and cancellable bridge call; retain the Analyzer wrapper's explicit property-fact behavior.
- [x] Add suggestions to the three manual comp address fields without changing sold-price evidence or calculations.
- [x] Test debounce, stale replies, selection, per-field isolation, unavailable service, disabled fields and desktop/mobile containment.

### 2. Form Coverage

- [x] Inventory physical entry points, including dynamic and active legacy forms.
- [x] Wire split-address create/edit forms with atomic local updates and unchanged save gates.
- [x] Wire full-address contact and parcel address-mode fields; keep parcel IDs and lead searches separate. No editable contract postal inputs were found.
- [x] Add source/behavior regressions proving every inventoried field uses the picker and no selection auto-submits.

**Coverage:** Analyzer subject, three comp slots, Leads create, Leads quick edit, complete seller-profile edit, Conversations quick capture, and ParcelDialer address mode (nine modern fields). The shared legacy form renderer covers new lead, lead edit, BatchData, nurture, simulation and buyer-match address forms. Separate public investor-portal entry is outside the private Command Center and is not connected to a team-only bridge by this change.

### 3. Verification

- [x] Run focused Google adapter, address picker and affected form safety checks.
- [x] Run typecheck, lint, build and relevant isolated runtime smoke tests without real provider traffic.
- [x] Verify compiled screens and screenshots at desktop, 390px and 320px; inspect dropdown clipping, wrapping and selection results.
- [x] Obtain independent review and record remaining deployment/configuration limitations honestly.

## Local Verification Record

- Address coverage, adapter and opt-in fixture isolation: 17 passing tests.
- Shared picker and legacy adapter: 70 passing browser tests covering Chromium desktop and WebKit at 390px/320px, including linked-record focus, stale explicit facts, and rapid blur/refocus cancellation. Review findings were reproduced before fixing.
- Compiled screens: all nine modern entries pass at 1440px, 390px and 320px (27 combinations); screenshots inspected for wrapping and clipping. Tests use natural click and sequential typing, not a focus-racing fill shortcut.
- Affected explicit Analyzer/property flows pass at all three widths; saved property-workspace and CRM evidence regressions pass using fictional, intercepted records. The old saved-workspace fixture was aligned with the already-existing canonical enrichment contract, not a new provider action.
- Typecheck, lint, production build (including the optional legacy shell), isolated hosted/runtime checks, and release-plan alignment passed during implementation. Fresh pre-commit verification is recorded in the draft PR; remote CI starts only after the authorized push.
- December 5 live verification used an isolated local picker against the existing authenticated live Google address endpoint: desktop keyboard selection and WebKit mobile touch selection filled street/city/state/ZIP, with dropdown containment at 390px and 320px. Unrelated fields stayed unchanged and no business-write requests ran. This was not a published UI rollout or a physical-phone test.
- Independent review has no outstanding findings after fixes. Test traces/screenshots stay in task-specific ignored local directories, not user data or draft backups.
- The authorized release action is limited to committing, pushing and opening a draft PR, with Netlify/Render skip markers on both the commit and PR title. No merge, deployment, live lead edits, calls, messages, Actor runs, credential changes or production setting changes.

## Configuration and Release Hold

The existing bridge requires its address-search enable flag and Google Places credential. The connection was verified through bounded live reads without obtaining or changing credentials or enable flags. Netlify remains password-protected for all deploys and publishing locked. Publication is not authorized by this draft-PR request.
