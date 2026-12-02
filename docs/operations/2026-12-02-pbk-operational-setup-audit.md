# PBK operational setup audit — 2 December 2026

Status: discovery and design only. No website submission, outreach, purchase, DNS mutation, sender reactivation, phone order, registration submission, deployment or live publication occurred. Existing DND settings and blocked native CRM writes were not changed.

## Website forms and buttons

Fresh anonymous browser inspection covered the 21 published static content pages inventoried through Webflow. All returned HTTP 200 at the canonical www domain; none had document-level horizontal overflow at 1440px or 390px. This is a bounded layout check, not certification of every viewport, embedded service, or CMS detail layout.

The 79 unique internal URL destinations discovered on those pages, including linked CMS/state pages, returned HTTP 200. Placeholder anchors used by menu/search/lightbox controls were excluded from the URL-status test; HTTP success does not prove a button's behavior or a working downstream integration.

With all outgoing POST/PUT/PATCH/DELETE browser requests blocked and a capture-phase submit guard, Home, Contact Us, Callback and Investor reached their final form step on both live and Webflow staging. They required 2, 4, 2 and 6 steps respectively for the selected property-inquiry path. No form was submitted. No overflow was observed at the final 390px-wide step.

| Form | Live observation | Staging observation |
| --- | --- | --- |
| Home | No SMS consent checkbox found | Optional inquiry checkbox, unchecked, visible before Submit |
| Contact Us | Optional inquiry checkbox, unchecked, visible before Submit | Same optional negative-default choice |
| Callback | No SMS consent checkbox found | Optional inquiry checkbox, unchecked, visible before Submit |
| Investor | No SMS consent checkbox found | Optional inquiry checkbox, unchecked, visible before Submit |

The Contact checkbox was initially hidden because it belongs to a later form step; progressing through the form confirmed it is visible before Submit. It is not a hidden-consent defect. Unchecked must remain no SMS permission, whether or not a field is omitted from a submission payload. Checkbox presence is not proof of signed delivery or CRM mapping.

The live shared `pbk_accepted_lead_measurement-1.0.0.js` asset was fetched afresh. Its `generate_lead` path observes Webflow's success UI after a valid submission instead of counting the submit attempt. This supersedes the November 25 report that the fix had not yet been installed. No conversion event or successful CRM receipt was generated in this audit. QA exclusion, analytics duplicate counting and accepted server receipt matching still need dedicated isolated verification.

Historical negative-only CRM evidence remains documented in the November 24–25 consent reports. The current read-only audit does not resolve the missing raw signed delivery proof, subscription-to-Zap binding, trustworthy staging isolation, or automatic CRM mapping. Client-supplied hidden source markers are not authentication. Native CRM/property writes remain blocked.

Additional read-only checks confirmed Landowner `propertyType=land` prefilled a property inquiry with Land selected, and Partner `intent=partner` prefilled the Partner inquiry. Both named homeowner/investor Calendly pages returned HTTP 200 and rendered their date/time selectors; no date/time selection or booking was made. BrowserOS on monitor 1 confirmed the Home Menu expanded to navigation controls and collapsed again.

Pending functional coverage: search/lightbox controls, calculators and all secondary buttons, booking entry-point handoffs, public mailbox delivery and authenticated downstream CRM processing. A working HTTP destination or standalone calendar alone is not a pass for these lanes. No new end-to-end QA submissions are included in the new setup work. The subsequent local implementation is recorded in the [local build report](2026-12-02-pbk-channel-setup-local-build.md).

## Existing domains and email

Connected GoDaddy inventory returned three ACTIVE, auto-renewing domains:

| Domain | Expiry |
| --- | --- |
| probonokeyrealty.com | 7 January 2027 |
| probonokeyrealtyconnect.com | 5 February 2027 |
| probonokeyrealtygroup.com | 9 February 2027 |

The GoDaddy Business Email mailbox endpoint returned no items. This product-specific result does not establish that Microsoft 365 or other mailboxes are absent.

Connected Instantly reads found one existing workspace on the Hyper Growth plan, billed at **US$107/month**, with ten sender records after exhausting the returned pagination cursor. Seven report status -1: five contain Microsoft AADSTS50057 user-disabled errors; one reports tenant SMTP AUTH disabled; one has no detailed reason. Three have raw status 2, whose meaning has not yet been confirmed from authoritative current documentation. None has raw status 1. No account was reconnected, resumed or warmed up.

Instantly's read-only domain-vitals endpoint reported MX, SPF, DKIM and DMARC passing for both sending domains. This establishes DNS checks, not authenticated mailboxes, successful delivery or permission to send. Microsoft accounts require the Microsoft OAuth connection flow; other providers need both SMTP and IMAP. Disabled users/licensing and tenant security policy require administrator diagnosis. Do not weaken MFA/security defaults or replace working DNS to disguise these failures.

Code gaps: `readinessForProvider` in Settings treats configured credentials or a delivery counter's presence as Ready. `getInstantlyProviderMeta` likewise sets ready from API-key presence. Existing sender normalization omits detailed provider error evidence. The guided setup must distinguish configured, authenticated, DNS checked, operationally verified and unavailable/stale.

## Phone inventory and costs

Authenticated bridge reads returned one active Telnyx toll-free number and ready voice-routing metadata, with the number's call-control connection and messaging profile matching the bridge. These checks do not prove toll-free SMS verification or message delivery. The website's published call number differs from this returned number; that may be intentional routing, and needs an ownership/routing check before any replacement. Twilio inventory and regulatory status were not established in this audit.

| Cost | Evidence and limits |
| --- | --- |
| Existing Instantly subscription | $107/month from connected account; not incremental setup spend |
| GoDaddy Professional Email Pro Light | Catalog 1-year variant: $23.88; tax/renewal and suitability not quoted |
| GoDaddy Professional Email Pro Plus | Catalog 1-year variant: $47.88; same limitations |
| GoDaddy Professional Email Premium | Catalog 1-year variant: $65.88; same limitations |
| Domains, Microsoft mailbox licenses, toll-free verification/rental | Current account-specific payable totals not obtained; show Unknown / Request quote |
| Example local-number 10DLC registration | Telnyx publishes $4.50 brand + $15 per campaign review, recurring campaign fee by legitimate use case, initially billed for 3 months; number rental, traffic/carrier fees and optional vetting additional. This is not a quote for the existing toll-free line. |

No checkout cart or order was created. No spend ceiling has been authorized for provisioning.

## DeepSeek and execution safety

The existing PBK Brain returned `deepseek_conversational_strategist` for an advisory-only conceptual architecture request on December 2. Its useful recommendations were expiring payload/target/cost-bound approvals, durable claims before dispatch, reconciliation after uncertain responses, server-side secrets and distinct configured/usable readiness. Model advice is not authorization or external verification.

Two initial prompts were routed by broad keywords before the read-only Brain path: one queued read-only browser research; the other created an unintended pending Instantly setup admin task. The exact latter draft was rejected without execution; a subsequent read confirmed rejected status, zero execution history and preserved record. No other tasks or approvals were modified. This exposes a required read-only intent-routing guard for the setup agent: advice must never create an actionable request merely because a provider or domain is named.

Local, ignored evidence: `.pbk-local/channel-setup-20261202/` contains the public inventory, link checks, form-step observations, sanitized runtime reads, DeepSeek receipt and research-draft cancellation receipt. Raw provider account material is not included in this report.

## Primary references

- [Instantly account connections](https://help.instantly.ai/en/articles/6222224-how-to-connect-your-email-accounts-to-instantly)
- [Microsoft authenticated SMTP submission](https://learn.microsoft.com/en-us/exchange/clients-and-mobile-in-exchange-online/authenticated-client-smtp-submission)
- [Microsoft application email guidance](https://learn.microsoft.com/en-us/exchange/mail-flow-best-practices/how-to-set-up-a-multifunction-device-or-application-to-send-email-using-microsoft-365-or-office-365)
- [Telnyx 10DLC fees](https://support-v2.telnyx.com/en/articles/5634625-10dlc-fees-and-charges)
- [Twilio A2P overview and toll-free distinction](https://www.twilio.com/docs/messaging/compliance/a2p-10dlc)
- [DeepSeek tool calls](https://api-docs.deepseek.com/guides/tool_calls/)

Next: approve the concrete repair-first guided setup design, implement locally through existing PBK seams, then qualify staging. Nothing here certifies production messaging readiness.
