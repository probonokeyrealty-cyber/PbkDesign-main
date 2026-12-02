# PBK guided channel setup — local build

Implemented locally on 2 December 2026 from the approved [repair-first design](../superpowers/specs/2026-12-02-pbk-channel-setup-agent-design.md). No deployment, schema application, provider purchase/provisioning, email warmup, outreach, website submission or live publication occurred.

## Delivered

- Existing Settings now includes an interactive Channel setup panel: fresh evidence reads, sender diagnostics, repair/new-resource paths, exact target validation, safe provider handoffs, saved job selection, quote/approval controls and preserved history. It uses the existing bridge client and authentication, not a parallel portal.
- The backend supports versioned drafts, expiring tax-inclusive USD quotes, payload/target/role/workspace/cost-bound approvals, shared provider leases, final authorization/quote/inventory checks, receipt verification, expiry/requote recovery and read-only reconciliation. Cancellation cannot release uncertain provider operations. Errors and provider responses are normalized before durable dispatch storage.
- Approval details use the fields PBK's existing Slack/dashboard approval rendering actually displays: target, additional payable amount, recurring term, ceiling and expiry. No Slack messages were sent as part of the local tests.
- Read-only Brain requests cannot enter browser/admin action routing merely because provider names or URLs occur in advice. Instantly key presence no longer marks the provider operationally Ready. Sender inventory follows pagination, and safe failure categories reach Settings without raw credential-bearing errors. Environment fallback senders/numbers do not count as inspected resources.
- Durable jobs use PostgreSQL CAS/version checks and a unique active-resource index. The migration is prepared in `scripts/sql/channel-setup.sql` and deliberately not applied at startup or from a GET/preflight request. Missing storage gives a clear blocked state; no memory-only production fallback.
- Receipt-backed shared-hold resolution uses the dispatcher's exact advisory-lock key and `hashtextextended($1, 0)` convention, matches workspace/approval/resource/binding/tool/attempt, and appends reconciliation evidence without deleting prior results. A job cannot report complete while its shared hold remains unresolved.

## Deliberate activation limits

**All effectful runtime setup adapters remain disabled (`adapters: {}`).** This is working local orchestration and UI with read-only provider integration and official handoffs; it is not an active autonomous purchasing or messaging service. The approval/dispatch engine is exercised with injected test adapters only.

Before a staging activation, use the existing approval/deployment lane to review and apply the job migration, verify database permissions and real PostgreSQL concurrency/reconciliation, and deploy the bridge and Settings together. The new routes have not been deployed or hosted-tested. Existing hosted health was read-only healthy during discovery; that does not qualify the new local endpoints.

GoDaddy purchase/DNS runtime capabilities are not verified and are not exposed by the current connected tools. Automatic purchase or DNS changes require a supported, entitled server adapter and a fresh exact quote. Microsoft account repair uses administrator/OAuth handoffs rather than password collection or weakening tenant policy. The existing Instantly workspace is reused; phone messaging registration and toll-free verification are separate, unverified lanes. No spend ceiling is set.

Existing Instantly billing is **$107/month** from the connected account read. New domain, Microsoft license, mailbox, number and verification costs remain unquoted until the exact provider/resource/term is selected. The [audit](2026-12-02-pbk-operational-setup-audit.md) records catalog estimates and their limits; none is a purchase commitment.

Public form readiness remains limited by signed webhook/source evidence and automatic CRM mapping. All four staging forms have negative-default optional inquiry-text choices; live Home/Callback/Investor lack those choices while Contact has one. This work did not change or publish public forms. DND was not changed; missing/unchecked/untrusted consent grants no SMS permission. Native CRM writes remain blocked. Badges and guide connection remain staging-only.

## Verification

- `node --test scripts/channel-setup.node-test.mjs scripts/web-search-readiness.node-test.mjs`: **44 passed** (34 setup + 10 existing web-readiness checks).
- `npm run test:provider-action-dispatch`: **6 passed, 1 database integration case skipped**. The initial attempt to run these Jest tests with node:test used the wrong runner; rerunning the repository command passed. This was a runner error, not a qualified full-suite failure.
- `npm run typecheck`: passed.
- Focused ESLint check for Settings and the new TypeScript UI/client files: passed with zero warnings.
- `npm run build`: passed after correcting the new stylesheet import path. No new dependencies.
- `npm run test:channel-setup-ui`: isolated real HTTP/React fixture passed at 320/390/951/1440px; no horizontal overflow, correct repair prefill/focus, draft save/reuse, unsupported quote blocked, new-resource handoff, missing-schema and undeployed-backend states. External requests were blocked; no real bridge/database/provider was used. The fixture uses esbuild and node:http, independent of the main Vite proxy/config.
- Independent code review findings were corrected with RED/GREEN regressions: approval presentation, expiry recovery, verification/crash recovery, in-lease revalidation, pre-persistence redaction, exact-binding approval recovery and shared-hold resolution/lock compatibility.

The full repository suite was not rerun or certified. Real provider effects, SMS/MMS verification, mailbox delivery and automatic CRM consent processing remain unqualified.

Screenshots and machine-readable fixture results: `output/playwright/channel-setup/`. Read-only public audit/DeepSeek receipts: ignored `.pbk-local/channel-setup-20261202/`. Unrelated LeadPortal/GHL readiness work was preserved.
