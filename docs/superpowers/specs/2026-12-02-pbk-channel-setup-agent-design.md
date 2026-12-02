# PBK repair-first channel setup agent

Design for review — 2 December 2026. Product implementation and deployment have not started.

## Intent and selected approach

Give PBK operators a clear way to repair existing domains/senders first, then provision additional domain, email/Instantly and phone resources when needed. Surface operational gaps in public forms and buttons alongside their real integration evidence. Keep this inside the existing Command Center Settings and Electron surface, supervised by Ava, with Rex/DeepSeek advising in Brain and existing Slack/admin approvals controlling effects.

The user selected **Repair existing + support new setup**. Three approaches were considered:

1. **Repair-only tools:** least implementation work, but leaves future purchases and phone verification fragmented.
2. **Repair-first guided setup, then new resources:** chosen; reuses the three owned domains, existing Instantly workspace and current phone lane, with an explicit path for expansion.
3. **New domain/workspace first:** could bypass the immediate repairs but risks duplicate assets, unnecessary subscriptions and unresolved account-level issues. Not selected.

This is one project delivered in dependency order: evidence/readiness and form gaps, guided workflow, then approved provider adapters and staging qualification. It does not replace existing campaign, approval, communication, memory or desktop systems.

## Evidence baseline and success

See [December 2 audit](../../operations/2026-12-02-pbk-operational-setup-audit.md). Three domains are active, sender-domain DNS checks pass, and Instantly costs $107/month already. Ten sender records include seven errors, five explicitly disabled Microsoft users. Existing Settings can label an API key as Ready. One listed Telnyx toll-free line has matching bridge routing; messaging verification remains unknown. GoDaddy's connected tools do not expose domain purchase or DNS writes.

Success means an operator can see what exists, understand the next repair, obtain a current cost, request the appropriate approval, complete any human sign-in/verification step and resume a durable job. A green status must have dated evidence for its exact claim. A completed setup must not imply that outreach or campaign launch is authorized.

## Constraints and non-goals

- Preserve PBK sky/amber/graphite, Fraunces/Geist/JetBrains Mono, existing rail/cards/dialogs, mobile responsiveness and Electron wrapper. Enhance Settings; no second portal or desktop app.
- Preserve website gradients, native form fields/routes, CRM owners/history, Calendly and GA4 success counting. Gold badges and guide connection remain staging-only.
- DND remains on. Missing, false, unchecked, malformed, unsigned or untrusted SMS evidence grants no SMS permission. A checked box does not clear an existing opt-out or DND. Inquiry permission never becomes marketing permission.
- Native HighLevel/property writes remain blocked. No purchases, DNS changes, mailbox provisioning, billing changes, registration submissions, phone orders, warmup, outreach or deployments occur merely from design approval or a chat suggestion.
- No secrets in source, URLs, logs, screenshots, frontend storage, memory, model prompts or job evidence. Memory stays anonymized and PBK-scoped.
- No automatic acceptance of provider contracts, bypassing MFA/CAPTCHA/identity checks, false registration declarations, spending to test a capability, or weakening tenant security.
- No new Instantly workspace unless the operator explicitly selects it after inspecting the existing one. No Telegram, ERP, inventory, SQLite or Sheets lanes.

## Operator experience — proposed implementation choices

Extend **Settings → provider connections** with a guided setup dialog/drawer using existing components. Cards show separate checks for Connected, Authentication, DNS, Verification and Operational test, including source and checked-at time. Unknown/error/stale is not green. Do not interpret an unfamiliar provider status enum as healthy.

The initial screen is repair-first: owned domains, existing workspace, sender account issues and phone resources. A secondary **Set up something new** action allows a domain/mailbox/number request without confusing it with existing assets. Operators can inspect and draft; only the existing authorized admin role can approve provider effects. Deep links back to Settings and Slack approval receipts identify the same job.

```text
Settings / Connections                         [Refresh evidence]
Email: Connected · 7 sender errors              [Repair setup]
  DNS checked ✓   Authentication needs attention   Checked: date/time
Phone: Routing checked · SMS verification unknown [Review setup]
Website forms: Staging consent present · mapping unverified [Review gaps]

Repair setup
  Inspect → Findings → Cost → Approval → Run → Verify
  Account | finding | evidence date | next step
  Disabled Microsoft user              [Open administrator steps]
  Awaiting sign-in                      [Continue secure connection]

Cost: Existing $107/mo · Additional Unknown      [Request quote]
Next action: exact account / provider / effect / permissions
[Save and close]                 [Request approval] or [Resume]
```

Use plain language, short action descriptions, inline validation, keyboard operation, focus return, labelled progress and live status announcements. Avoid unresponsive buttons: unavailable actions explain the missing capability and offer the supported human handoff. At 320/390px the drawer becomes one column; tables become accessible stacked rows. No horizontal overflow at 951px or desktop. Show failures, retries, evidence age and costs without exposing backend payloads to normal operators.

## Backend and advisory separation

Use existing bridge authentication, role checks, runtimeBridge client adapters, admin-task/approval registry, Slack approval receipts, provider proof ledger and `scripts/provider-action-dispatch.mjs`. Do not add a parallel client-side provisioning engine. Provider calls remain server-side, allowlisted and typed. Model output can propose a structured draft; it cannot choose executable URLs/tools, approve, dispatch or mutate configuration.

Add an explicitly read-only advisory/preflight path which enforces read-only intent **before** browser/admin routing. Naming Instantly or a domain must not create a task or approval. Test that no activity/action queue/provider adapter is invoked by read-only advice. Model structured outputs are validated server-side; schema validity is not authorization. Retain the existing DeepSeek connection for conceptual analysis, not as an execution credential.

Proposed bridge surface, final naming left to builder to fit existing conventions:

- GET setup capabilities and evidence; provider/workspace-scoped inventory, pagination and sanitized diagnostics.
- Create/update a local draft job and request a quote; these never dispatch provider effects.
- Request approval through the existing lane; return the job/step/approval binding.
- Resume an approved step after backend authorization, quotation/binding revalidation and a durable claim.
- Read job timeline, refresh verification or record a human handoff receipt with evidence provenance.

Durable job data must use the existing Postgres/runtime persistence, never only a browser session or process memory. Reuse existing workflow/admin persistence where it supports versioned step history; a minimal job journal may be added if needed. Any schema migration is prepared locally and applied only through existing approved deployment/schema controls, not a GET/preflight request.

Each job/step records workspace, intent, selected existing/new resource, provider/account, version, status, timestamps, evidence references, quote, approval binding, dispatch identifier and sanitized outcome. Provider secrets are opaque server-side references. Evidence access is role-scoped and sensitive source material stays out of general memory.

## State, approvals, costs and duplicate prevention

State sequence: `draft → inspecting → needs_input / quote_ready → awaiting_approval → approved → dispatching → verifying → complete`. Other explicit states: `blocked`, `expired`, `failed`, `reconciliation_required`, `cancelled`. Async provider review is `verification_pending`, not complete. Closing a dialog does not cancel a job.

Every effectful step needs an approval bound to actor/role, workspace, provider, exact target/action, canonical payload hash, quote/version/expiry, currency and maximum additional charge. Approval of one step never authorizes an unrelated purchase or campaign. No authorized spend ceiling means quotation and drafts only. Recheck eligibility, inventory and costs immediately before dispatch; material changes force a new quote and approval.

Show existing charges separately from additional spend: one-time, monthly, annual/upfront, renewal, taxes and usage/carrier/model fees, with Unknown where unavailable. Quote expiry is bounded by vendor validity and at most 15 minutes for a purchase unless a shorter vendor period applies. Catalog prices are estimates until checkout confirms exact SKU/term/quantity/payable total. Never call the existing $107/month an incremental charge. No premium-domain substitutions, auto-refill credits, increased mailbox counts or annual commitments without explicit bound approval.

Reuse the shared Postgres provider-action lease and provider-proof ledger for dispatch. Block effectful hosted operations if durable coordination is unavailable; no process-local fallback. A unique approval ID alone is insufficient across newly generated approvals: lock the canonical resource key (account/workspace/domain/mailbox/phone and action), check existing inventory and journal outcomes, and prevent duplicate active dispatches across jobs. Require the same binding for Slack, dashboard and worker paths. Build on existing resource locks instead of weakening them.

A timeout/ambiguous response becomes reconciliation_required. Do not release the resource for a second billable attempt, mint a new approval to bypass the lock, or report failure as proof no order exists. Query provider receipts/inventory using supported identifiers. If outcome cannot be established, require an administrator reconciliation record; a human approval alone does not make an unknown prior purchase safe to retry. Definite rejection and expiry remain in history. Cancellation after dispatch stops future steps; it does not pretend to reverse an irreversible provider action.

## Provider-specific flows

### Existing email repair

Inspect owned domains/workspace/senders and each provider's diagnostic evidence. Separate DNS from mailbox authentication and delivery. For Microsoft users, show the disabled-user administrator handoff and licensing/authentication checks without guessing the cause. Reconnect each sender via supported Microsoft OAuth. Never silently turn on tenant SMTP AUTH, disable MFA/security defaults, store a Microsoft password, or replace valid DNS. Custom providers require TLS-protected SMTP **and IMAP**, supported host/port validation and secrets kept on the server. Never use arbitrary operator/model URLs as an SSRF-capable credential test.

OAuth uses exact provider redirect allowlists, short-lived state/PKCE where supported, workspace/actor binding and least privilege. The user completes sign-in/MFA on the provider page. An unsupported embedded OAuth/API flow becomes a labelled handoff to the official connector, followed by a fresh inventory check. Do not scrape credentials or automate CAPTCHA/OTP bypass.

Re-use the current paid Instantly workspace. Refresh diagnostics after repair. Do not enable warmup, send a test email, resume a campaign or change send limits as a side effect. A delivery test remains unverified until separately authorized to an approved internal destination.

### New domain and mailbox setup

Search/check availability and inspect existing ownership before offering a purchase. Present exact domain, registrar, registration/renewal term, privacy/add-ons, mailbox provider/count and total; require explicit approval. Current GoDaddy connector capabilities support inventory, availability, email eligibility/provisioning and checkout-cart handoff, **not domain purchase or DNS writes**. Therefore ship truthful capability-based checkout/DNS handoffs; do not expose an enabled automatic Purchase/DNS action until a supported entitled adapter is implemented and verified. Cart creation is also intentional and not auto-retried; cart tokens stay server-side.

After confirmed ownership/payment, reconcile inventory. Discover current DNS and email provider first; prepare a precise additive DNS diff for the correct authority. Protect existing MX/SPF/DKIM/DMARC, website routes and verification records; a domain purchase does not imply permission to replace them. Provider adapters must perform read-before-write and detect drift. Unsupported DNS APIs require a team handoff and observed DNS checks afterward. Mailbox create is approval-backed, checks existing addresses first and reconciles unknown outcomes. DNS propagation is pending, not failure. Domain creation does not create a mailbox, and a mailbox does not establish Instantly connectivity.

### Phone setup and verification

Inspect the existing Telnyx number/connection/messaging profile first; preserve the existing call lane. Support Twilio resources only if their actual ownership/provider connection is established. Present capability, number type, country, rental/usage cost, intended use and registration requirements. Existing website number versus bridge number needs routing/ownership evidence before any replacement.

Local US long-code setup is brand → campaign review → number assignment → verification. Toll-free uses its separate verification process. Phone possession/OTP verification is distinct from messaging-program approval. Gather truthful business/legal identity, consent URLs, use-case-specific sample messages and opt-out/help evidence. The human attests/submits through an approved adapter or provider handoff; never invent legal details or submit broad marketing permission for inquiry-only forms. Provider approval pending stays pending. No number order, re-review fee, sample message send or call without its own approval. Do not infer compliance or deliverability from an active number or matching webhook URL.

## Forms and buttons gap closure

Maintain an evidence inventory of every discovered form/CTA with intended action, native identity, destination, consent scope, owner/task/newsletter rule, environment and last verification. Preserve native multistep validation and accessibility. Test links, menus, prefills, calculators, form Back/Continue, booking/Calendly and error/success navigation without submitting. A page HTTP 200 is only destination availability.

Staging must keep the four inquiry-only SMS choices unchecked, optional, readable and immediately before final Submit, with Privacy/Terms links and current disclosures. Do not silently publish the three missing live choices while live publication is prohibited. Confirm consent semantics, signing and downstream mapping before presenting messaging readiness. Existing opt-out/DND wins over new consent; email subscription and marketing permission remain separate.

Automatic receipt mapping must authenticate the raw body/signature/timestamp and exact subscription binding, prove staging from server-owned evidence, prevent replay and correlate native form identity and original receipt. Shared site/page/path and client hidden markers are insufficient isolation. Unknown source, absent signing material or contradictory evidence blocks mapping. Existing receipt-only dry run remains non-writing; no new replay/submission is permitted by this design. Native CRM writes stay blocked until separately verified atomic protection and explicit authorization. Maintain owners, tasks, history, deduplication and newsletter's no-sales-task rule; no new action task as a side effect of reading a receipt.

Recheck current measurement before editing: the success-based lead script is now live. Preserve GA4 and accepted-success counting; verify QA exclusion and non-duplication using isolated fixtures, not fake live leads or conversions. Badge/guide connection host gates stay staging-only.

## Validation and delivery boundaries

1. Local meaningful tests for approval scope/expiry/revocation/cost changes; role/workspace isolation; same-resource concurrent jobs; crash/restart/timeout reconciliation; no fallback when Postgres is absent; secret redaction, OAuth state, safe provider endpoints and advisory read-only behavior.
2. Mock provider contract tests for existing-resource reuse, paginated inventory, mailbox error details, unsupported capabilities, no-submit registration drafts, consent-negative defaults and unchanged DND. Never execute real paid/messaging endpoints from tests.
3. UI checks for resume/error/loading/quote/approval/handoff states, keyboard/focus, mobile 320/390px, header 951px and desktop. Run repository type checks, appropriate focused tests and build. Report pre-existing failures honestly.
4. After local review and authorized staging deployment: hosted runtime smoke, BrowserOS on monitor 1, read-only public CTA/form/Calendly and mobile checks. Staging deployment alone does not authorize a provider order, traffic or production publication. No fresh QA form submissions are in this build scope.
5. Handoff: sanitized evidence, current costs, exact remaining blockers/capabilities and the specific next approval. Never claim all forms or messaging are fully ready while automatic mapping, delivery or external verification is unproven.

## Left to the builder

Fit endpoint names, component boundaries and durable job representation to existing conventions; avoid adding dependencies where current libraries suffice. Keep source diagnostics readable and bounded. Implement staged adapters only for actually supported capabilities; handoffs are valid outcomes. No unresolved user choice blocks local design: new domain/quantity/budget remain intentionally unset until the operator starts that path. The only current user selection is repair-first plus support for new setup; proposed UI/state/expiry details above are engineering recommendations.
