# Runtime Request Diagnostics And Legacy Replay Boundary

Status: founder approved the replay-guard prerequisite plan for native local implementation and testing. Diagnostic metadata remains design-only. No approval to commit, push, merge, build, deploy, change service settings, run Actors, place calls or send messages.

Execution update: the founder separately approved the event POST safeguard. Local transport/invoke/event guards and isolated tests are complete; see docs/superpowers/verification/2026-11-30-legacy-mutation-replay-guard-local.md. Brain-ingest outer retry handlers remain outside scope. The proposal/decision text below retains the original design context; it does not supersede these approvals or authorize diagnostic implementation.

## Intent

Make a PBK timeout traceable without guessing which platform caused it or treating a lost response as proof that a write failed. Reuse the current transport, bridge and observability code. Preserve the promoted Command Center and Electron surface, all existing authority checks, drafts, cache and lead data.

The founder's continuation is interpreted as proceeding with the previously recommended diagnostic-first design, not as authority for a queue redesign, billing change or hosted operation. A newly confirmed legacy replay defect requires a separate scope decision before implementation.

## Approaches

1. Recommended: bounded request references and phase evidence on existing transports, with the legacy replay safeguard reviewed first. Smallest useful change; improves diagnosis without adding an execution lane.
2. Durable asynchronous status for a measured long-running endpoint through existing tasks/events. Deferred: there is no request-specific evidence yet that this is the failing boundary, and it does not repair client replay.

No new queue, observability vendor, pinger or automatic retry is proposed. The diagnostic-first direction is the working choice; approval of this document and the legacy prerequisite is still required.

## Evidence And Scope Decision

- PR176 head 70b5aba5 has seven green CI workflows. Keep that cache-batching PR draft and unchanged by this new design.
- React hosted chat already streams directly to Render with team auth and no POST replay. Ordinary reads have bounded existing recovery; an explicit team-session verification POST is treated as a read by existing policy. Do not widen any of these rules.
- The proxy generates/forwards X-Request-ID. Frontend errors discard it; direct chat has no originating request reference. Bridge top-level responses do not consistently echo it or expose cross-origin timing/reference headers.
- Postgres already distinguishes not_submitted from unknown execution and bounds checkout, query and operation time. The design must not weaken those contracts.
- In-memory evaluation of the actual index.html functions found two POST dispatches after a synthetic 503 and eight after a synthetic lost acknowledgement in invokeOpenClawTool. All fetches were stubbed, with zero real network requests. This is a client replay risk, not evidence that a real lead/provider action was duplicated.

Required founder decision: approve a separate local legacy POST-replay safeguard before diagnostics, or explicitly defer legacy-client instrumentation. Do not silently bundle the safeguard into PR176. No live incident is established by the fixture.

## Proposed Legacy Safety Prerequisite

This is a proposed bug-fix boundary, not a new authority grant:

- At fetchWithTimeout, fallback must never replay POST, PUT, PATCH, DELETE or another non-read method after a response, network error, abort or lost body. Only the existing eligible GET/HEAD fallback remains, under the original deadline and captured authority. No additional attempts, endpoints or timeout extensions.
- At invokeOpenClawTool, dispatch once to the existing canonical /invoke route. Do not probe alternate write endpoints by sending the mutation to each. A bridge that lacks the canonical route is unsupported until an operator deliberately configures a compatible endpoint; report the failure instead of probing with a write.
- After an ambiguous write, retain uncertainty and the existing reconciliation/approval guidance. A request reference is never an idempotency key or proof of non-execution. No automatic resubmit button or task is added.
- Check all other legacy invoke/fallback call sites and preserve public/auth/session behavior. Do not refactor the legacy engine or change its stored configuration, polling, state cache, drafts, or data.
- Use isolated regression tests for 503, 404/405, lost response, body failure, abort and alternate-route fallback. The production regression each must catch is a second mutation dispatch. Preserve eligible read recovery and ensure deadline/authority changes stop recovery.

## Diagnostic Contract

Keep the existing runtimeBridge exports, Error.message, RuntimeBridgeError status/code, auth events and session replacement rules compatible. Add optional readonly metadata, not raw provider/debug text in seller-facing copy.

- A logical operation has a random local reference; each actual network dispatch has a fresh opaque request reference in the existing X-Request-ID header. Group permitted read attempts locally rather than conflating multiple dispatches with one server execution.
- References use a fixed PBK prefix plus UUIDv4, with bounded length and a strict grammar. Never derive one from a token, lead id, address, message, URL, approval id or business payload. Invalid external values are replaced, not trimmed into log content. The reference is not authentication, authorization or idempotency.
- Metadata may contain operation/request references, bounded attempt count, known route family, transport (same-origin/direct/local), elapsed/budget milliseconds, last locally observed phase, HTTP status, fixed error code, and outcome (completed, rejected, cancelled or unknown).
- Route families are a small static allowlist with an other fallback. Do not store raw URL paths, IDs, query strings, bodies, headers, cookies, seller text, stack traces or arbitrary error strings in diagnostic records. Durations are finite, non-negative and clamped. No request references in metric labels.
- A browser timeout reports its own observed phase and unknown server execution unless an existing authoritative result proves otherwise. Receiving headers is not proof of commit; stream EOF or partial text is not completion. Preserve existing authoritative done-event rules.
- Browser records live only in a bounded per-tab in-memory buffer (20 recent operations, at most 8 retained dispatch records per operation). Reload clears it. Clear records when team identity/session changes; never put them in draft storage, localStorage, sessionStorage, PBK business memory or a database. If diagnostics fail or UUID generation is unavailable, omit metadata and preserve normal transport behavior without retrying.
- First diagnostic slice exposes optional error metadata and a read-only developer diagnostic accessor only. No new page, auto-export, clipboard action or user-facing copy change. Operator UI presentation can later use existing Settings diagnostics, subject to separate review. This slice makes correlation possible; it does not claim an operator dashboard was added.

## Transport And Server Integration

- Adapt React JSON, blob and streamed assistant transports at dispatch boundaries, not by monkeypatching global fetch. Track caller cancellation separately from deadline expiry. Preserve stream cancellation and all existing absolute budgets, read retry eligibility and token capture/replacement behavior.
- After the prerequisite is approved and verified, adapt the legacy PBK request wrappers and canonical invoke path with the same metadata schema. Do not turn the large legacy script into a module or alter boot ordering. Share pure validation/record-shaping logic only if the existing build/legacy loading pattern supports it without a new runtime fetch or a second browser experience; the builder chooses that packaging detail.
- Proxy: validate or replace incoming references, forward one canonical X-Request-ID and echo it on success and failure, including verifier rejection. Preserve all current header/body allowlists and permissions. Record verifier and upstream-header durations separately through the existing instrumentation seam; no additional upstream request.
- Bridge: establish bounded reference context at HTTP entry, before any route-specific work. Echo it through the existing response helpers and streaming headers. Record header completion separately from body/stream termination, with once-only cleanup for finish, close and disconnect. An already-sent header cannot claim later stream completion.
- For direct trusted-origin browser access, explicitly expose only the new safe reference/timing headers through the existing CORS configuration. Do not broaden allowed origins, credentials, public routes, permissions or exposed authentication headers.
- Server-Timing may contain fixed-name numeric durations known before headers (for example auth and upstream_headers); final-body time stays in the completion record. Do not infer database or provider time by subtracting unrelated clocks. All elapsed calculations use local monotonic time, never cross-host timestamp subtraction.
- Reuse existing observability histograms/spans with low-cardinality attributes. New diagnostic-only events must not call alert-triggering metrics, Slack delivery or provider tools. Do not enable/change OTLP endpoints, exporters, sampling, account settings or alert thresholds. Do not introduce a per-request canonical snapshot/database write. Live log/metric inspection remains gated on the intended Render workspace confirmation.

## Boundaries

No deadline inflation; no queue/worker redesign; no new read or write capability for Ava; no automatic POST retry or ambiguous-write recovery; no generalized SIGTERM/drain rewrite in this slice. Graceful shutdown deserves separate design after measured evidence and lifecycle inventory.

No live data edits, cache refresh/resume, Actor runs, provider requests, CRM imports, calls, sends, external-memory writes, deployment, billing or Netlify changes. Keep production/previews private and demo/investor sites unchanged. Existing PR176 and unrelated output/ contents remain untouched.

## Verification Required After Approval

- Establish failing isolated tests for the legacy replay behavior before its patch. Confirm one mutation dispatch across all failure forms; eligible reads still recover within unchanged bounds and captured-session rules.
- Test JSON/blob/SSE and legacy metadata for successful response, rejection, timeout before headers, stalled body, partial stream, malformed done, abort, replaced session, missing crypto and diagnostic callback/storage failure. No transport replay or new network call is permitted.
- Test strict reference grammar, hostile/oversized values, redaction and buffer bounds; assert no seller data, exact URLs, auth values or arbitrary backend strings reach diagnostics, logs or metric labels.
- Test canonical forwarding/echo, verifier failures, trusted-origin CORS exposure and untrusted origins, no auth-header exposure and body/stream termination recorded once. CORS tests must simulate actual browser header visibility, not only Node fetch.
- Keep deadlines unchanged with fake clocks. Re-run current 52 proxy tests, 45 chat-client tests, auth/error smokes, relevant revision/persistence tests and the full unit suite. Use synthetic fixtures with all external traffic/provider writes blocked and telemetry/Slack disabled; do not start a live bridge against real state.
- Build/local desktop and WebKit mobile smoke only when implementation scope is explicitly approved; use disposable profiles and sample data. Verify unchanged UI/draft/session/approval behavior and no horizontal overflow. This design does not authorize a hosted build or deploy.

## Open Decisions And Builder Discretion

Founder: approve the legacy safety prerequisite and diagnostic scope, or explicitly defer legacy diagnostics. Confirm the PBK Render workspace before any live log/metric inspection. No live access is needed to implement or test an approved local slice.

Builder: choose the smallest existing-compatible packaging for pure helpers, static route-family names and test fixture placement. Do not broaden the metadata contract, logging/export surface, retry rules, timing budgets or storage retention. If sharing the legacy helper requires boot changes, return with a narrower plan instead of changing the shell.

## Builder Check

A fresh software-engineering reviewer checked this design against the local source. The only important unanswered question was the founder's scope choice: legacy replay safeguard first, or explicit deferral of legacy instrumentation. No other planning-blocking question was returned. This check is not approval to implement; the founder must approve the document and prerequisite scope first.
