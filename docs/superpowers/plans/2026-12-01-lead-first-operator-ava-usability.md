# Lead-First Operator And Ava Usability Implementation Plan

> **For agentic workers:** REQUIRED WORKFLOW: Use `superpowers:subagent-driven-development` with one focused implementation pass per task and review between tasks, unless the founder explicitly approves a different execution method. For this slice the founder approved native execution, as recorded below; this header does not retroactively claim subagent implementation. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make assignment, stored next steps and stage provenance easy to scan in the current Leads roster and preview without changing operational authority or saved data.

**Architecture:** Extend the existing pure leadTriage display seam, consume it from LeadWorkflowContext in the two roster renderings and selected preview, and refine existing operator-workspace styles. Preserve transport, handlers, storage, canonical roster/detail loading and all other pages. Test actual modern UI against disposable synthetic responses, not a live bridge.

**Tech Stack:** Existing React/TypeScript, PBK CSS tokens, Lucide, date-fns 3.6.0, Node tests and Playwright Chromium/WebKit. No new dependency, backend endpoint or data schema.

**Spec:** `docs/superpowers/specs/2026-12-01-lead-first-operator-ava-usability-design.md` (founder approved 2026-12-01).

**Status:** Founder-approved native local implementation is retained on `codex/lead-first-operator-usability`. Tasks 1-2 are implemented and verified. Task 3's feature checks and full unit suite passed; the approved local follow-up strengthened the race regression and passed the complete Analyzer browser sequence with tracing enabled and disabled. The historical WebKit failure did not recur but remains unexplained. See both local verification receipts for evidence and limits. The founder subsequently authorized a scoped commit, branch push and draft PR to main on 2026-12-01. Merge, deployment and provider actions remain unauthorized.

## Global Constraints

- Only the current Leads roster's desktop and ledger/mobile renderings and its selected-lead preview. No full Lead Portal, Inbox, Calendar, Command Center, nav or Electron redesign.
- No new API, polling interval, per-row hydration, auto-review call, browser storage, event exporter or data migration. No new Ava write authority.
- Preserve call/SMS/nurture callbacks, accessible action labels, disabled rules, confirmation/approval flows, consent/DNC and recording/transfer safeguards. Open lead remains navigation, never a derived command from free text.
- Keep search/filter/paging, selected IDs, queue return and focus behavior. Preserve operator wording, cache, drafts and lead data; no rendering-time writes or mutation of input records.
- Preserve graphite/sky/amber, Fraunces/Plus Jakarta Sans/JetBrains Mono, light mode and the existing rail. Touch targets at least 44px; no fixed-height clipping, silent instruction truncation or horizontal overflow.
- No invented goals, due times, verified/fresh/stale/overdue claims or completion receipts. Stage-change time is not record-update time or successful sync time.
- Use isolated sample data, disposable browser profiles, all non-fixture/provider traffic blocked and sanitized test environments. Keep existing query, test and operation deadlines unchanged.
- No commits, pushes, merges, deployment, billing/settings changes, Actors, live lead edits, calls, sends, production forms or memory exports without separate explicit authorization. Demo/investor sites unchanged; Netlify production and previews private.
- Figma file link remains pending. Do not claim a canvas result, create an alternate file/brand or import an Envato kit. Existing approved code/design references ground this local slice; screenshots shared externally must be fictional.

## Review Focus

1. Compact omission, explicit empty, malformed or contradictory assignment aliases must not become a false Ava assignment; Task 1 matrix.
2. Malformed canonical identities and foreign nested references, including storage-row IDs and same-name/prefix IDs, must not leak another lead's metadata; Task 1 identity tests and Task 3 browser selection checks.
3. Saved next-stage choices must not replace full operator next-step wording or imply an executed GHL transition; Task 1 resolution and Task 2 rendering assertions.
4. Invalid/ambiguous stage times and record timestamps must not imply freshness, deadlines or confirmation; Task 1 time matrix and Task 3 UI assertions.
5. Richer detail payloads, hidden responsive branches, filtering and delayed replies must not cause mismatched metadata, lost focus/drafts or extra hydration; Task 3 browser matrix.

## Isolation And File Ownership

At execution, follow the worktree skill to verify/reuse the existing isolated checkout and create a separate local `codex/lead-first-operator-usability` branch from freshly verified main. Preserve the pushed legacy-guard branch; do not carry its unmerged implementation into this UI branch. Carry only the approved spec and this plan, preserve unrelated `output/`, and re-read CLAUDE.md/DESIGN.md/PBK_DESIGN.md/AGENTS.md. Reconcile any intervening main changes before TDD; no reset, stash, clean or force operation.

Files: `src/app/utils/leadTriage.ts` owns pure display resolution; `src/app/routes/Leads.tsx` owns existing rendering/handlers; `src/styles/operator-workspace.css` owns scoped styling. New native/browser test files own this slice's regressions. `scripts/fixtures/faster-triage-fixture.mjs` may gain only an optional cache-directory override; existing browser harnesses may gain optional isolated artifact/cache paths; `package.json` wires tests into existing gates. No unrelated model/bridge changes.

## Task 1: Pure Lead Workflow Display Contract

**Files:** Modify `src/app/utils/leadTriage.ts`, `package.json`; create `scripts/lead-workflow-display.node-test.mjs`. Keep existing `scripts/lead-triage.node-test.mjs` intact except an independently justified regression addition.

**Interfaces:** Preserve `readStoredNextStep(value: unknown): StoredNextStep` and `resolveTriageLead` unchanged. Add `resolveLeadWorkflowDisplay(lead: unknown): LeadWorkflowDisplay` for a root lead record, not an arbitrary response wrapper:

```ts
export type LeadWorkflowDisplay = {
  leadId: string | null;
  assignment: { state: 'recorded' | 'empty' | 'unavailable' | 'conflict'; text: string; isAva: boolean };
  nextStep: StoredNextStep;
  nextStage: { state: 'recorded' | 'absent' | 'unavailable'; text: string };
  currentStage: { state: 'recorded' | 'unavailable'; text: string; source: 'ghl' | 'pbk' | null; occurredAt: string | null };
};
```

- [ ] Write native test `assignment states are explicit and never inferred`: equal supported strings -> recorded; explicit empty strings only -> `Unassigned`; missing/null/non-string values -> `Assignment unavailable`; different non-empty values or empty/non-empty contradictions -> `Assignment needs review`. No default Ava from stage/activity/source. Only the exact stored canonical `Ava` label enables isAva; unknown/empty/conflict states never do.
- [ ] Write `exact identity fences every workflow field`: accept valid explicit root leadId, otherwise id, and return that exact canonical leadId; missing or malformed canonical IDs return leadId null and unavailable metadata. Founder-approved review correction: a distinct valid storage-row id is permitted but cannot authorize nested metadata. Never fall back from a malformed explicit leadId or use getLeadId's trimming/coercion/externalId/address fallback. Reject foreign or invalid explicit leadId/lead_id references in nested assignment, portal/ava, GHL and next-step contexts; ignore foreign candidates without borrowing their values. Include storage-row/canonical IDs, same-name `lead-1`/`lead-10`, encoded IDs, conflicting nested aliases and unchanged inputs. Normalize a copied root only for readStoredNextStep and strip wrapper fields; do not change shared helpers or saved records.
- [ ] Write `next stage never replaces stored next step`: assert both the exact string `  Keep my wording.\nCall only after I confirm.  ` and a distinct matching GHL selection survive. No selection -> nextStage absent. Present unknown/duplicate ID, blank label, malformed stages or foreign pipeline -> unavailable, never a guessed option. Preserve all existing next-step alias/empty/unavailable behavior via readStoredNextStep for valid identity.
- [ ] Write `stage provenance and time remain separate`: valid bound GHL currentStageLabel/stageLabel -> source ghl; no GHL label -> non-conflicting saved PBK assignment.stage/root stage. Use status only when explicit PBK stage evidence is absent; reply status and pipeline stage are independent fields in the runtime. Conflicting GHL labels or competing PBK stage aliases -> `Stage unavailable`; do not mask a conflict with another source. Invalid canonical identity makes every field unavailable; a foreign GHL object supplies no current/next stage or time and may only leave independently valid PBK stage metadata.
- [ ] Extend the time cases: occurredAt accepts an ISO instant with explicit Z/offset and a valid calendar date using existing date-fns parseISO/isValid; retain the original valid string. Missing, invalid calendar dates, date-only and timezone-less strings -> null. updatedAt/createdAt never fill it. Future valid instants remain reported source times, not freshness/overdue/booking assertions. HTML-looking text remains literal data.
- [ ] Run `node --test scripts/lead-workflow-display.node-test.mjs` and record RED for the missing resolver, not a broken import. Follow the existing native tests' import/missing-export pattern so assertions identify missing behavior.
- [ ] Implement the exact pure interface in leadTriage.ts. Reuse existing record/ID/ownership handling and readStoredNextStep; collect only supported assignment aliases from assignment, each portal_record/portalRecord Ava object, and root. Validate each portal alias before combining so merging cannot hide a conflict. Ignore absent candidates; a present malformed candidate keeps its field unavailable. Compare trimmed assignment/stage labels exactly, preserve next-step text verbatim. Explicit empty vs non-empty assignment is a conflict. No I/O, object mutation, shared store, command inference or writes.
- [ ] Run `node --test scripts/lead-workflow-display.node-test.mjs scripts/lead-triage.node-test.mjs`; require GREEN, no skips/removed assertions. Append the new native file to existing `test:leads-full-roster-bridge` after its current smoke so Founder/release-ui CI discovers it; add no workflow/dependency. Re-run that package command and confirm both old smoke and new tests pass.
- [ ] Record the Task 1 result/checkpoint locally. No commit or staging unless separately authorized.

## Task 2: Existing Roster And Preview Presentation

**Files:** Modify `src/app/routes/Leads.tsx`, `src/styles/operator-workspace.css`; create `scripts/lead-workflow-display-browser-smoke.mjs`; modify `scripts/fixtures/faster-triage-fixture.mjs` only for the cache override below.

**Interfaces:** LeadWorkflowContext keeps `{ lead: BridgeRecord; preview?: boolean }`, consumes Task 1's resolver and remains present in both roster branches plus selected preview. Existing callbacks/navigation stay untouched. Preserve `createTriagePreview(port = 0)` callers; add optional second argument `{ cacheDir?: string }`, returning the same `{ server, origin }` with unchanged sample responses and write denial. The new browser harness passes a disposable cacheDir, never the pre-existing output/ path.

- [ ] Create an isolated browser harness using the existing triage fixture and Playwright. Override sample responses locally for exact IDs covering Ava/manual/empty/conflicting/missing assignment, rich detail versus partial roster, both next step and next stage, blocked contact, invalid timestamps and long text. Route/abort all non-fixture traffic and WebSockets; satisfy or deny the existing stream-session handshake locally and count it separately from business mutations. Snapshot every business request, storage entry and sample record.
- [ ] Add a failing UI scenario at Chromium 1440px: row and selected preview show `Assigned to`, the exact stored `Next step` plus separate `Next stage for review`, and explicit missing/conflict copy. Select rows by their existing exact-ID data attribute/accessibility name. Assert no `Working now`, `Verified`, `Overdue` or invented booking result. Record RED before changing product rendering; do not count setup/server errors as RED evidence.
- [ ] Update LeadWorkflowContext to consume the pure display result. Always render next-step state, render next-stage-for-review separately only when present, and label both GHL/PBK provenance. Format valid stage-change time separately with the existing locale pattern plus timezone for detailed time; do not feed it through the record-updated timestamp fallback. Keep existing contact-record interpretation and all handler/transport/draft logic unchanged.
- [ ] Refine only existing scoped CSS: assignment first, next-step emphasis, secondary stage/path/score/record time; preserve typography/tokens/light mode. Use min-width:0, wrapping/pre-wrap for instructions and flexible heights. Use existing Lucide Bot/UserRound icon treatment, with assignment text available to assistive technology. No asset, menu, font, palette, card-system or navigation replacement.
- [ ] Give workflow metadata role group, labelled `Workflow for <seller>` in rows and `Selected lead workflow for <seller>` in preview. Bind `data-lead-workflow-id` only to the resolver's validated leadId; do not use names or getLeadId fallback for metadata identity. Preserve existing action labels/IDs and add no tab stops. Keep Open lead clear and existing quick actions secondary; size adjustments stay within existing styles and minimum 44px targets.
- [ ] Run `node scripts/lead-workflow-display-browser-smoke.mjs` to GREEN for the initial scenario and `node --test scripts/lead-workflow-display.node-test.mjs scripts/lead-triage.node-test.mjs`. Inspect the diff to prove no action callback, disabled expression, polling, draft store or endpoint changed.
- [ ] Record the Task 2 checkpoint locally; no commit or staging without authorization.

## Task 3: Responsive, Safety And Release Regression Evidence

**Files:** Extend `scripts/lead-workflow-display-browser-smoke.mjs`, modify `package.json` for manual `test:lead-workflow-display-browser`, and create `docs/superpowers/verification/2026-12-01-lead-first-operator-ava-usability-local.md` after execution. Modify `scripts/faster-triage-browser-smoke.mjs` and `scripts/leads-design-browser-smoke.mjs` only for the optional artifact/cache isolation below, preserving all test data, scenarios, assertions and deadlines.

**Interfaces:** Browser script must own/close its Vite server, browser/context and disposable cache in finally; optional `--artifacts <absolute-directory>` stores synthetic screenshots for inspection. It must never point at pbkcenter, a real bridge, provider or normal browser profile. Artifact cleanup may touch only its verified temporary directory, never unrelated output/. Existing harnesses gain optional absolute `PBK_LEAD_WORKFLOW_QA_DIR`; when set, use its separate faster-triage/leads-design subdirectories for screenshots and Vite cache. Pass faster-triage's cache path through Task 2's fixture option. With the variable absent, preserve all existing default paths. No other harness behavior changes.

- [ ] Add tests before their final refinements for Chromium widths 1440/1280 and WebKit mobile widths 390/320 in light/dark mode. Assert visible metadata parity for equal input, no document/region overflow, full next-step content without line clamp, at least 44px action targets and no hidden-branch tab stops. Save and inspect synthetic screenshots; do not certify visual QA from assertions alone.
- [ ] Verify keyboard preview/Open lead, exact encoded-ID navigation, search/filter/pager/queue return and existing focus restoration. Delay a detail response while switching leads; no stale assignment/next step may appear for the new lead. Missing compact metadata may become richer only through the existing correct-ID detail response, with no new hydration or model calls.
- [ ] Compare request counts before/after selecting, filtering and rendering: no new background/per-row requests and zero business writes. Preserve sample lead/cache/draft fingerprints across navigation and reload. Call/SMS controls may be opened and cancelled against fictional data, never confirmed; nurture/contract/approval execution is not clicked on a live account. Assert handler/disabled contracts remain unchanged and leave existing gates to their regression suites.
- [ ] Run native/targeted checks: `node --test scripts/lead-workflow-display.node-test.mjs scripts/lead-triage.node-test.mjs scripts/lead-roster-availability.node-test.mjs scripts/operator-session-browseros.node-test.mjs`; `npm run test:leads-full-roster-bridge`; `npm run test:lead-controls-safety`; `npm run test:lead-portal-route`; `npm run test:mobile-workspace-regression`; `npm run test:runtime-bridge-hosted-proxy`. Require all existing assertions plus new ones, no deadline changes.
- [ ] Add and verify the optional directory overrides before running the existing browser harnesses. Point PBK_LEAD_WORKFLOW_QA_DIR at this plan's own absolute ignored qa directory, verify screenshot/cache writes stay there, then run the new manual browser command, `node scripts/faster-triage-browser-smoke.mjs` and `npm run test:leads-design-browser` in sanitized isolated environments. Do not overwrite unrelated output/ or .pbk-local/ contents; preserve every existing scenario/assertion/deadline. Record any harness not safely runnable rather than claiming a pass.
- [ ] When local build execution is approved, run `npm run typecheck`, `npm run build`, `npm run test:root-shell-promotion`, `npm run test:shell-production-boot`, `npm run test:mcp` and isolated `npm run test:bridge`. Test built modern assets; do not enable the legacy shell or treat an old branch's build as evidence. No hosted build or deployment is implied.
- [ ] Run `npm run test:unit` on the final stable code with ambient provider/DB credentials removed, non-loopback network blocked and telemetry/Slack disabled, using this plan's own ignored scratch. Keep established query/operation/test budgets and report actual skips. Do not reuse another plan's scratch/logs or silently fix unrelated audit/backend failures.
- [ ] Run `git diff --check`, inspect exact changed files, and obtain one fresh whole-branch safety review. Resolve confirmed Critical/Important defects by RED/GREEN and fresh regression evidence; ledger deferred Minor findings. Write the verification receipt with revision, commands/counts, screenshots, request/storage assertions and honest Figma/live/build limits.
- [ ] Stop with approved local work and evidence intact. No automatic commit, push, PR, merge, deploy, live test, provider request, call or send follows from local verification. If a build was not approved, mark it pending and do not claim release readiness.

## Plan Self-Review

- Coverage: assignment/identity/state resolution is Task 1; both existing UI branches/preview and source/time copy are Task 2; focus, richer/stale responses, isolation, drafts, responsive visuals and regression gates are Task 3.
- Interfaces: one exported resolver/type feeds unchanged LeadWorkflowContext props. Existing triage exports and fixture callers stay compatible; package wiring reaches an existing Founder gate.
- Artifact/locator check: validated leadId binds repeated metadata groups without name matching; selected-preview group has a distinct accessible name. Optional directory overrides keep old browser regressions runnable without overwriting pre-existing screenshots/cache.
- Five review-focus classes each have a named native/browser test owner. No missing API/goal/due contract is filled with invented UI data.
- Scope: no provider/admin write, stage persistence, scheduler, notification channel, new Figma file, asset purchase or parallel UI. Fresh-main isolation avoids bundling the prior unmerged legacy-guard work.
- Handoff: recommend native execution because the shared resolver, two responsive renderings and exact-ID browser fixture are tightly coupled. The approved design is the authority; approve this plan and local execution/build scope before implementation.
