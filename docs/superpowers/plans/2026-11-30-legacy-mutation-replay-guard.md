# Legacy Mutation Replay Guard Implementation Plan

> **For agentic workers:** REQUIRED WORKFLOW: Use superpowers:subagent-driven-development for reviewed task execution unless the founder explicitly selects native execution. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make each legacy PBK mutation dispatch at most once from the client, including after a lost acknowledgement, while preserving the existing permitted read fallback.

**Architecture:** First guard the existing fetchWithTimeout fallback by HTTP method, deadline and captured authority. Then replace invokeOpenClawTool's four-route mutation probing with one canonical /invoke dispatch. Keep the legacy engine, bridge authority and approval/dispatch reconciliation unchanged; backend idempotency remains necessary and is not replaced by this client guard.

**Tech Stack:** Existing index.html classic JavaScript, native Node test runner, node:vm, existing TypeScript parser for extracting named declarations, existing isolated smoke/browser fixtures. No dependencies, schema, new endpoints or worker changes.

**Spec:** `docs/superpowers/specs/2026-11-30-runtime-request-diagnostics-design.md`, Proposed Legacy Safety Prerequisite only. Diagnostic metadata is a separate follow-up, not part of this implementation plan.

**Status:** Approved local execution complete, including the separately approved event POST safeguard. Transport/invoke/event guards pass 126 native regressions and isolated desktop/mobile fixtures; combined unit suite passes 96/96 suites (2673 passed tests, 13 existing skips). Original review's Important patch defect was fixed RED/GREEN; focused event review found no defect. Build/hosted verification remains unapproved. No commit, push, merge, deployment, Actor or live-data action is authorized. Brain-ingest retry handlers remain outside approved scope. The detailed verification receipt is the execution record for the original task checklists below.

## Global Constraints

- Preserve PBK UI, Electron surface, stored endpoint/key/session configuration, drafts, cache, lead data and existing approval/dispatch gates. No new Ava authority.
- Keep PR176 draft and unchanged. Do not add this work to its branch or carry its unmerged cache changes into a new guard branch by accident.
- No actual provider/CRM calls, live server data writes, sends, calls, scraping, Actor runs, Netlify settings changes, billing changes or hosted build/deploy. Demo/investor sites unchanged; production/previews remain private.
- Preserve caller-supplied timeout values and the existing 6000ms fetchWithTimeout default and 12000ms tool invocation timeout. No extra retry budget, delay, route or fallback host.
- Only GET/HEAD may retain the existing fallback eligibility. The mutation guard covers every other method; it does not invent a retry exception for POST read-shaped operations in the legacy adapter.
- A timeout/network loss is not evidence of non-execution. Never replace a provider approval, dispatch id or reconciliation check with a request id.
- Use synthetic fixtures, fake fetch and disposable local state only. Sanitize ambient provider/DB credentials in child test environments; block non-loopback network and all telemetry/Slack delivery. Never print credentials.
- Make no shell/module/boot-order refactor and no diagnostic UI or logging/export change. Keep the direct React chat path and its current read-recovery rules unchanged.

## Review Focus

- Failure after upstream acceptance: test one mutation dispatch even if HTTP status, body decoding, EOF or network result is ambiguous; Tasks 1 and 2.
- Abort during fallback classification: the original deadline/caller signal must win before any second fetch; Task 1.
- Operator switches team session or configured authority while a read is pending: do not fallback using stale captured authority; Task 1.
- Lowercase, absent and unusual HTTP methods: normalize GET/HEAD consistently, default absent to GET, never treat a non-read as recoverable; Task 1.
- Legacy bridge with only alternate invoke routes: fail visibly on the canonical route rather than silently replaying a mutation to discover compatibility; Task 2.

## Execution Isolation

After plan review, follow the worktree skill to create a dedicated local `codex/legacy-mutation-replay-guard` branch from a verified current-main revision. Record the exact base SHA and inspect whether main has since changed these functions. Reproduce against that chosen base before patching; do not reset, stash, clean or rebase the dirty primary checkout or the current cache branch.

Carry only the reviewed design and this plan to that branch. Leave existing output/ contents and the local saved Apify dataset/status untouched. Recheck CLAUDE.md, DESIGN.md, PBK_DESIGN.md and the nearest AGENTS.md. Local commits require explicit authorization; no push, PR or deploy is part of this plan.

## Task 1: Prove And Bound Legacy Transport Fallback

**Files:**
- Modify: `index.html`, fetchWithTimeout and its immediately adjacent fallback helpers only.
- Create: `scripts/fixtures/legacy-transport.mjs`.
- Create: `scripts/legacy-mutation-replay.node-test.mjs`.

**Interfaces:**
- Preserve `fetchWithTimeout(url, init = {}, timeout = 6000): Promise<Response>`.
- Fixture: `createLegacyTransportFixture({ fetchImpl, timers, location, config, teamToken })` returns `{ fetchWithTimeout, invokeOpenClawTool, setAuthority, events }`. It reads real legacy named function declarations without running the inline application bootstrap. Parse the actual classic inline script with the existing TypeScript parser and select the required named declarations; fail if a declaration is missing/duplicated. The VM has only fake fetch, fake timers, minimal URL/window/config/session/event primitives, never a real fetch or application store.
- `setAuthority({ endpoint, apiKey, teamToken })` changes only fixture values; events is a synthetic collector, not PBK's real event bus.

- [ ] Write parameterized failing tests using real extracted fetchWithTimeout. For POST/PUT/PATCH/DELETE/OPTIONS, lowercase post and an unknown method, return 404, 405, 500, 502, 503 and 504 from fake fetch; assert calls.length === 1 and the original response is returned without fallback. For network rejection assert calls.length === 1 and the rejection is preserved.
- [ ] Add fake-clock tests: deadline expires while waiting for headers or fallback response-body classification; assert no later fetch. Already-aborted caller signal makes zero fetches, and caller cancellation during a read makes no fallback. Verify timers/listeners clean up on every exit without changing the timeout duration.
- [ ] Add baseline read tests: eligible same-origin Netlify GET/HEAD failure retains no more than one existing direct-host fallback; absent method behaves as GET. If the fallback fetch itself rejects, the outer catch must not dispatch that fallback a second time (at most two fetches total). Explicit custom/local endpoints never gain a fallback. A changed team token, API key or endpoint suppresses fallback; rejected auth and successful responses do not gain new retries.
- [ ] Run `node --test scripts/legacy-mutation-replay.node-test.mjs`. Confirm RED because current mutation fallback dispatches twice and the relevant deadline/authority cases are not enforced. Record exact failing test names; no skipped/TODO tests.
- [ ] Patch fetchWithTimeout minimally: classify method once, keep the original absolute controller/timer, link and clean up caller cancellation, and permit an existing fallback only when GET/HEAD, current deadline/signal and captured authority still permit it. Call existing status/host classification; do not broaden its routing or introduce an extra loop. Do not swallow or relabel a rejected response as success. Keep original request headers/body unchanged.
- [ ] Re-run the native file to GREEN. Assert original mutation body and method are dispatched exactly once, not reconstructed or resent. Review the diff for unintended changes to polling/config/state or other legacy fetch consumers.
- [ ] Review checkpoint: no commits unless explicitly authorized; retain test evidence locally. Task 1 may be rejected/reworked independently of canonical invoke changes.

## Task 2: Remove Alternate Write-Route Probing

**Files:**
- Modify: `index.html`, invokeOpenClawTool only, using Task 1's guarded transport.
- Extend: `scripts/legacy-mutation-replay.node-test.mjs` and its fixture only if additional stubs are essential.

**Interfaces:**
- Preserve `invokeOpenClawTool(toolName, params = {}): Promise<existing response payload>` and `PBK.openclaw.invoke` bindings.
- Canonical dispatch: `${normalizeOpenClawEndpoint(getOpenClawConfig().endpoint)}/invoke`, POST body `{ toolName, params }`, existing captured headers, timeout 12000ms. No POST probing of /api/invoke, /tools/:name or /api/tools/:name.
- Keep the existing successful payload and openclaw:invoke event contract; emit success only after a complete successful payload. An error remains an error; no new retry/reconciliation tool or task is exposed.

- [ ] Add failing tests invoking the real extracted legacy function: first dispatch accepts then fake fetch rejects, returns a 5xx, returns 404/405, or supplies a successful HTTP response whose body read fails. Assert `calls.length === 1`, canonical URL only, no success event, no attempt against an alternate host/route, and no claim that a timed-out action did not execute.
- [ ] Add success tests proving the exact toolName/params/body/headers and one event are preserved after one complete response. Add rejected HTTP and malformed application/json body cases with no success event; preserve existing successful text-response compatibility. Define missing endpoint/config as pre-dispatch failure with zero fetches; do not weaken existing auth checks.
- [ ] Run `node --test scripts/legacy-mutation-replay.node-test.mjs`. Confirm the alternate-route tests are RED with current invokeOpenClawTool even after Task 1 is green.
- [ ] Replace the attempts loop with one existing canonical invocation. Keep normal successful decoding/event behavior; report an unsupported canonical route as a failure. Where an ambiguous transport/body failure needs guidance, use existing PBK uncertainty language without raw provider details or a claim of non-execution. Do not add automatic retries based on tool names, idempotency-looking params or approval ids.
- [ ] Re-run to GREEN. Inspect every fetchWithTimeout and invokeOpenClawTool call site for another outer mutation replay loop; document source locations examined. Stop and report any additional write dispatcher that requires changes outside this narrow boundary instead of expanding the patch silently.
- [ ] Review checkpoint: confirm one network dispatch in tests does not claim exactly-once provider delivery. The server's approval/dispatch/reconciliation contract remains authoritative.

## Task 3: Regression And Browser Verification

**Files:**
- Extend: `scripts/legacy-mutation-replay.node-test.mjs` only for final discovered input cases.
- Create: `scripts/legacy-mutation-replay-browser-smoke.mjs`, if existing browser harnesses cannot directly exercise the extracted legacy adapter under isolated fetch routing.
- Create: `docs/superpowers/verification/2026-11-30-legacy-mutation-replay-guard-local.md` after execution, with exact revision/commands/results and unresolved limits, never real data.

**Interfaces:**
- Browser smoke uses actual modified legacy function code in a disposable synthetic fixture, not a live application account. Use existing Playwright Chromium desktop and WebKit mobile conventions. Route all requests through fixture handlers; reject non-fixture/provider traffic. Do not start a normal bridge against live state or populate actual browser profiles/storage.

- [ ] Run the new native regression file, `node scripts/runtime-bridge-error-smoke.mjs`, `node scripts/netlify-bridge-proxy-auth-smoke.mjs`, and `node --test scripts/ava-chat-stream-client.node-test.mjs`. Require all current 45 chat tests plus the new guard regressions to pass without skip or deadline changes.
- [ ] Run isolated proxy suites: `node --experimental-vm-modules ./node_modules/jest/bin/jest.js --config ./jest.config.mjs --runTestsByPath scripts/netlify-stream-proxy.test.mjs scripts/netlify-proxy-verification.test.mjs --runInBand`. Require all existing 52 tests green, with fake upstreams and no delivery.
- [ ] Run the full existing unit command `npm run test:unit` in a sanitized child environment with non-loopback traffic blocked and telemetry/Slack disabled. Preserve established test/query/operation deadlines. Record counts and any existing skips; do not attribute a prior branch's results to the new tree.
- [ ] After explicit local-build approval, run `npm run build` and static packaging checks. Local build is a separate authorization boundary from tests; no Netlify/Render build, push or deployment is implied. If not approved, mark build/browser asset verification pending rather than running it.
- [ ] Run the synthetic browser smoke on desktop Chromium and mobile WebKit: successful canonical response, POST 503/lost response/abort, unchanged GET fallback, changed session and malformed body. Assert single mutation dispatch, no automatic resend, unchanged sample draft/storage values and no provider calls. Capture screenshots only of synthetic fixtures; check no UI/overflow regression if a real shell fixture is used. Function-only fixture screenshots do not certify hosted UI parity.
- [ ] Run `git diff --check`, inspect exact changed files, and request a fresh whole-branch safety review. Fix confirmed issues through RED/GREEN tests, not deadline inflation or removed assertions.
- [ ] Write the verification receipt and stop with local work intact. Do not commit, push, create/alter a PR, merge or deploy without separate explicit direction.

## Approved Addition: Event POST Safeguard

Founder approval: "Include the event POST safeguard" in the scope question naming postOpenClawEvent. This adds only the existing event dispatcher and isolated regression coverage; no changes to Brain ingestion, authority, data or hosted services.

- [x] Extract actual postOpenClawEvent and existing auth helper declarations into the synthetic fixture without booting application state.
- [x] RED: prove repeated dispatch after 401/403/404/405/500/502/503/504, lost acknowledgement, malformed/failed JSON body and the original 9000ms deadline. Confirm supplied config/body/headers/result and pre-dispatch missing-config/auth behavior remain compatible.
- [x] GREEN: dispatch once to /events, never probe /api/events; keep existing auth assertion, config/body/headers and 9000ms deadline. Use status-check uncertainty on ambiguous failures. No new task, endpoint or approval capability.
- [x] Extend the Chromium/WebKit function fixtures with event success/503/lost acknowledgement/malformed-body assertions; retain disposable draft/lead storage and no external traffic.
- [x] Complete the full unit suite on the combined final tree; record a separate focused review of this newly approved event slice, not a re-review of the earlier transport fix.

## Follow-Up And Completion Criteria

The prerequisite is complete only when transport fallback and canonical invocation both prevent mutation replay in the fixture matrix, eligible reads retain bounded recovery, captured-authority/deadline changes stop fallback, relevant/full unit gates are recorded and independent review has no unresolved important findings. Hosted behavior remains unverified until separately authorized release/read-only validation.

Only after this guard is reviewed should a separate implementation plan cover the design's request references, per-tab redacted buffer, proxy/bridge phase metadata and trusted-origin CORS exposure. That later plan must preserve absolute budgets, add no exporter/delivery path, and leave provider/approval authority unchanged.

## Plan Self-Review

- Scope: this plan implements only the design's legacy safety prerequisite; diagnostics and lifecycle draining are explicitly deferred, not omitted accidentally.
- Failure coverage: all five Review Focus items have named assertions in Tasks 1/2; Task 3 carries the isolated browser and full-regression gates.
- Interface consistency: current legacy signatures, canonical /invoke shape and existing timeout values remain stable; fixture-only setters/event collectors cannot reach application data.
- Safety: no real lead/provider data or credentials are required; no hosted state, schedules, settings, cache resume or Actor is touched.
