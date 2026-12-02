# PBK channel setup agent implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement task-by-task in this session, followed by one fresh whole-change review.

**Goal:** Provide repair-first setup, truthful provider readiness and durable, approval-safe provisioning orchestration inside existing Settings.

**Architecture:** Focused server modules own diagnostics, jobs, quotes and authorization; current bridge routes/adapters and provider-action leases supply integration. Existing Settings consumes typed bridge requests. Unsupported provider effects remain blocked and offer official handoffs rather than simulated success.

**Tech Stack:** Existing Node/ESM, PostgreSQL, React/TypeScript, node:test and Playwright. No new dependencies.

**Spec:** ../specs/2026-12-02-pbk-channel-setup-agent-design.md (approved in chat December 2).

## Global constraints

- Preserve existing PBK UI, Electron, Brain/Rex, Slack/admin approvals, gradients, forms, CRM and Calendly.
- DND remains on; unchecked/missing consent grants no SMS permission; native CRM writes remain blocked.
- No external orders, messaging, warmup, registrations, schema application, submissions, deployment or live publication during implementation.
- Durable provider dispatch required; no local-memory production fallback. No secrets in source/UI/logs.
- Existing worktree is explicitly user-selected; preserve unrelated dirty files.

## Review focus

- A provider key, zero deliveries, an unfamiliar status or stale evidence must not show operational readiness.
- Duplicate resource requests, changed quote/approval or uncertain dispatch cannot cause another charge.
- Missing database/schema/adapter/role must block effectful operations with clear UI guidance.
- Read-only Brain advice naming providers must not queue actions; read-only inspection must not initialize schema.
- Mobile form stages and provider handoffs must remain usable and not imply proven delivery/compliance.

### Task 1: Readiness and read-only routing

Files: create `scripts/lib/channel-setup.mjs`, `scripts/channel-setup.node-test.mjs`; modify bridge imports, sender normalization, provider metadata and Brain routing; create `src/app/utils/providerReadiness.ts` and use in Settings.

- [x] Add failing node tests for key-only readiness, provider errors, raw unknown status, secret-redacted diagnostics, negative consent and read-only intent policy. Run to witness failure.
- [x] Implement pure diagnostic normalization and guard helpers; preserve provider errors as bounded categories rather than credential-bearing raw responses. Integrate provider ready=false unless verified, preserving configured separately.
- [x] Guard read-only requests before effectful Brain browser/admin routing. Test actual handler routing with isolated stubs.
- [x] Run focused tests and syntax check; commit this task's files only.

### Task 2: Durable setup jobs and guarded orchestration

Files: `scripts/lib/channel-setup.mjs`, create `scripts/lib/channel-setup-store.mjs`, local-only migration `scripts/sql/channel-setup.sql`; extend tests and bridge `/api/channel-setup` routes.

Interfaces: `createChannelSetupService({store, inspect, adapters, createApproval, getApproval, dispatch, now})` provides `status`, `inspect`, `list`, `create`, `quote`, `requestApproval`, `resume`. Store provides workspace-scoped list/get/create/CAS; production PostgreSQL only, test memory implementation injected.

- [x] Add failing tests for inventory reuse, bounded input, quote expiry/price binding, actor/workspace/role, concurrent/repeated resource requests, missing durable store, unknown response/reconciliation and unsupported adapter. Run RED.
- [x] Implement versioned journal/CAS, server-generated action/capability allowlists, opaque server secret references and expiring quotes. Reuse existing approvals and provider lease, with fixed action metadata; no executable model-supplied endpoints.
- [x] Add Postgres repository and migration without auto-applying it. Integrate live read-only Instantly/Telnyx diagnostics through existing functions; registrar/registration adapters are handoff-only until actual supported credentials/capabilities are verified.
- [x] Routes authenticate through existing bridge and require authorized admin context for approval/resume. Missing storage returns unavailable; GET never creates tables.
- [x] Run tests and appropriate existing provider-dispatch suites. Commit owned files.

### Task 3: Interactive Settings workflow

Files: create `src/app/components/settings/ChannelSetupPanel.tsx`, `src/app/utils/channelSetup.ts`, `src/styles/pbk-channel-setup.css`; minimal Settings integration.

- [x] Add meaningful UI/contract checks for unavailable backend and quote-only/draft behavior, including 320/390/951px overflow, keyboard focus and no side-effect actions.
- [x] Build accessible repair-first details flow: evidence refresh, existing/new path, target/type inputs, cost breakdown and next-step guidance, persisted job resume/history. Use existing bridgeRequest; no parallel auth or client provider calls.
- [x] Use real availability states. Disabled purchase/DNS/registration routes explain supported handoffs. No secret/password field. Admin approval is requested only with a current quote and supported adapter; provider execution does not become enabled from client state.
- [x] Run type check and build. Use a local isolated fixture for browser smoke; do not start existing bridge/workers or expose real credentials.

### Task 4: Final evidence and review

- [x] Finish read-only prefill/Calendly/menu observations; update audit without claiming end-to-end CRM success.
- [x] Run focused setup/routing/store/dispatch tests, syntax, type check, build and local runtime/browser mobile smoke. Record baseline failures and hosted limits accurately.
- [x] Fresh reviewer checks the approved design and complete owned diff. Fix important findings with RED/GREEN tests and rerun relevant checks.
- [x] Commit owned changes, document setup/migration/activation limits and report exact capability/blocker state. No deployment or provider execution.

## Execution ledger

- Baseline: `107f022e`; unrelated LeadPortal/readiness/styles changes are present and excluded.
- Ruling: use the user-selected existing worktree instead of creating another — preserves explicit cwd and avoids moving concurrent work.
- Ruling: inline execution with one final review — user approved local implementation in this session; no additional execution-preference gate is needed.
- Ruling: phone and registrar effects with unverified runtime adapters are handoff-only — avoids inventing purchase/DNS/verification capabilities; orchestration is testable with injected adapters.
- Pre-implementation evidence: 21 static pages, 79 internal destinations, 8 native form walks; no submissions. DeepSeek advisory receipt confirmed. Accidental research draft rejected with zero executions.


- Completed locally: 34 setup regressions plus 10 existing web-readiness checks pass; provider lease suites 6 pass / 1 DB integration skipped; type check, build and isolated HTTP/mobile UI smoke pass. No migration, deployment or provider effect performed.
- Review fix pass: exact quote/approval expiry checks inside resource lease; exact-binding durable approval lookup; receipt-backed shared-hold resolution with matching hashtextextended lock, evidence preservation and in-flight lock refusal. All findings addressed with RED/GREEN tests.
- Ruling: one integrated implementation commit follows the design commit because server, engine, client and readiness changes share the same approved contract; unrelated existing work remains excluded.
