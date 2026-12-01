# Lead-First Usability For Manual Operators And Ava

Status: founder approved this design on 2026-12-01. Prepare the implementation plan next; design approval alone is not authorization to implement, push or deploy. Existing safeguards, data and production privacy stay unchanged.

## Intent

Make the current modern Leads roster and selected-lead preview answer three questions quickly: who is assigned, what is the stored next step, and which system supplied the current stage. Improve the same work surface used by manual staff and to supervise Ava. Do not create a separate agent dashboard, new execution lane or a redesign of the Command Center.

## Approaches And Working Choice

1. Recommended, in-place enrichment: improve existing roster rows and preview with truthful assignment/next-step/source metadata and a clear existing Open lead action. Lowest workflow change; useful without new backend fields or writes.
2. Due-based queue and review drawer: regroup work by urgency and add a larger evidence drawer. Better for cross-lead scheduling, but needs trustworthy due/goal contracts and changes navigation/scanning. Deferred.

Approved choice: approach 1. Goal inference, due scheduling, new notifications and a queue redesign are not bundled into this slice.

## Evidence And Existing Work To Reuse

- Claude consultation: https://claude.ai/chat/0682d0ba-74bc-4498-8c4b-5a87776431fe. Only an abstract product brief was shared. Claude recommended owner/next-step row enrichment before a larger queue. Its suggested verified/stale states are deliberately narrowed here: a call or message merely existing cannot prove an appointment or stage outcome.
- `src/app/routes/Leads.tsx`: `LeadWorkflowContext` already shows stage source/contact records and saved next-stage or next-step information. Missing next steps can be hidden in roster rows, and a saved next-stage label can take the place of operator next-step wording. Desktop and ledger/mobile branches must agree.
- `src/app/utils/leadTriage.ts`: `readStoredNextStep` already distinguishes recorded, explicit-empty and unavailable values, validates ownership references, and preserves operator wording. Extend/reuse this seam rather than invent a parallel resolver.
- `src/app/components/leads/leadPortalModel.ts`: `buildLeadPortalModel` provides existing assignment aliases and the full workspace model. Do not reuse its display defaults blindly for partial roster records.
- Existing `AvaLeadReviewCard`, `GhlLeadPipeline` and `SetterHandoffInbox` already solve read-only review, stage review and human handoff. Leave their requests, writes and approval boundaries unchanged.
- A private local capture of the scrolled selected-lead context showed competing action emphasis. It is not a complete roster/Inbox/accessibility audit, and must not be uploaded to design services.

## First-Slice Scope

Only the current Leads roster's desktop and ledger/mobile renderings and its selected-lead preview. Reuse the existing filters, paging, selected lead, links, source status and refresh behavior. The full Lead Portal, Inbox, Calendar and Command Center routes remain functional and unchanged; existing links continue to reach them.

The new content is presentation-only. It neither assigns a lead nor starts Ava. No new API, polling interval, per-row hydration, auto-review call, browser storage, event exporter or data migration.

### Assignment

- Label the field `Assigned to`, not `Running`, `Working now` or `Autonomous`.
- Reuse the supported assignment paths: `assignment.assignedAgent`, the existing merged `portal_record`/`portalRecord` Ava assignment, and root `assignedAgent`. Read strings only. Do not derive assignment from activity actor, lead source, stage, score or a default Ava value.
- A valid non-empty stored value displays as recorded. An explicit empty string with no competing assignment displays `Unassigned`. Absent, malformed or partial/omitted metadata displays `Assignment unavailable`, not `Unassigned`.
- Conflicting non-empty assignments display `Assignment needs review`; do not silently choose a winner. Preserve the underlying values and allow the existing Open lead route for review, without a reassignment control.
- Author's conservative display decision: a supported explicit-empty assignment conflicting with a non-empty assignment also needs review. Do not assume alias order proves which value is newer. The cost is extra manual review, not assigning the wrong operator in the UI.
- Match the current canonical lead identity exactly. Founder-approved review correction (2026-12-01): a valid explicit root `leadId` is canonical; otherwise use `id`. Manual intake can retain a distinct valid storage-row `id`, which is not a competing canonical alias and cannot authorize nested metadata. Malformed explicit canonical IDs or row IDs remain unavailable. Reject nested assignment/portal records explicitly tagged for a different canonical lead. Never join by seller name, address, score, array position or ID prefix. No valid identity means metadata unavailable, not another lead's values.
- Use an existing Lucide Bot symbol only for an explicit stored Ava assignment; otherwise the existing person/assignment treatment. Text remains the source of meaning, not color or icon alone.

### Next Step And Next Stage

- Always show `Next step` in both roster branches and selected preview. Use `readStoredNextStep`: recorded text stays operator-authored text, explicit empty becomes `No next step recorded`, absent/malformed becomes `Next step unavailable`.
- Do not trim, summarize, translate or classify recorded wording into a new recommendation. Render escaped text, preserving meaningful line breaks and wrapping long strings.
- Show a valid stored `ghlPipeline.nextStageId` matching exactly one stage option as a separate `Next stage` line. It never replaces the stored next-step line. Unknown, duplicate or conflicting stage references must not produce a guessed label; show `Next stage unavailable` only when a next-stage selection was present but could not be resolved.
- A matched stored GHL next-stage choice is a local selection for review, not proof that GoHighLevel advanced. Label it `Next stage for review` where needed to avoid an execution claim.
- No CTA is generated from free text. A next step containing "call" or "send" cannot trigger or pre-authorize that action.

### Current Stage And Time

- Keep the existing GHL current-stage source when it belongs to the selected lead; otherwise show the recorded PBK assignment/root stage. Label provenance explicitly. Missing or conflicting stage metadata stays unavailable rather than defaulting the lead to a new stage.
- A nested record with an explicit foreign lead reference cannot supply a stage or stage time. In a conflict, do not silently promote a lower-trust alias to verified data.
- Only a valid GHL `occurredAt` is the reported stage-change time. Record `updatedAt`/`createdAt` stays a separate record timestamp; neither is a successful sync time, due date or booking confirmation.
- Reuse existing date/time conventions and show the timezone when a detailed time is presented. Invalid timestamps do not render as valid freshness indicators. No automatic "Verified", "Fresh", "Stale" or "Overdue" badge without an approved supporting contract/policy.
- Keep existing contact-record labels, clearly descriptive of stored records. They never authorize contact; server checks and existing consent/DNC/approval gates remain authoritative.

## Layout And Interaction

- Preserve PBK's graphite/sky/amber tokens and Fraunces, Plus Jakarta Sans and JetBrains Mono hierarchy from `DESIGN.md` and `PBK_DESIGN.md`; retain light-mode support and the existing rail/Electron surface.
- Desktop: identity and assignment first; stage/provenance/contact status next; stored next step most prominent in the workflow metadata; next-stage-for-review separate beneath it when present. Keep score, deal path and record timestamp secondary.
- Open lead remains the clear existing navigation action. Call, SMS and nurture remain available through their current handlers and confirmation/approval flows, with restrained secondary styling. This slice does not move them into a new menu, change disabled rules, rename their accessible labels or add a new outbound shortcut.
- Mobile: stack the same fields within the existing ledger layout; no separate card system or hidden-only metadata. Buttons retain stable dimensions and touch targets of at least 44px. No nested interactive elements or invisible duplicate tab stops.
- Keep row preview selection, exact-ID Open lead navigation, search/filter state, pagination, queue return and focus restoration unchanged. New metadata is not an extra focus stop. Any tooltip naming an icon must also work through an accessible label.
- Equal input records must produce equal metadata in both roster branches and preview. The existing selected-lead detail request may already supply richer data than the compact roster; that preview may truthfully show more. Do not overwrite compact data, backfill a different lead, or add a hydration request merely to make every display identical.
- Long assignment names and next steps wrap without horizontal overflow. Do not silently line-clamp stored instructions or impose fixed row heights that crop them. Missing-state messages stay visible.
- Selection/filtering/refresh must not clear or adopt another lead's draft. Do not touch composer draft stores or save lead edits as part of rendering metadata.

## Assets And Figma

- Figma connector authentication is confirmed, but no existing PBK file link has been supplied. Inspect that file's components/styles after receiving it; do not create a second brand or claim a canvas was edited. Figma work remains pending, not silently replaced by a claimed Figma result.
- Envato's signed-in catalog is accessible. No kit is selected, licensed or downloaded. A kit may later inform table/drawer anatomy only after license and fit checks; no purchases, new subscription, script/font/icon replacement or arbitrary template import is authorized.
- Existing PBK components and icons are sufficient for this first slice; no decorative stock art or asset dependency is required to make functional lead metadata clear.
- Use fictional records for mockups and screenshots shared with Claude/Figma/Envato. Keep private live captures out of Git and external memory.

## Verification Required After Design And Plan Approval

1. Native read-model cases: exact identity, nested foreign IDs, conflicting assignments, explicit empty versus absent/partial/malformed metadata, duplicate/unknown stage options, invalid times, literal HTML-looking text and unchanged input objects.
2. Next-step regressions: preserve full wording and distinguish explicit-empty/unavailable; a next-stage-for-review never hides stored instructions; no inferred goal, deadline, verified result or automatic command.
3. Local synthetic browser checks: 1440/1280 desktop and 390/320 mobile, including WebKit; same metadata in both roster branches and preview, keyboard selection/Open lead, paging/search/return focus, long words, light/dark containment and touch targets.
4. Count network calls: no new per-row or background requests. Block all non-fixture/provider traffic. Row selection, filtering and metadata display must cause zero writes; explicit sample action tests may use fake endpoints only and must preserve their current gates.
5. Preserve sample lead/cache/draft fingerprints across navigation and reload. Exercise existing composer/approval/session regressions without live edits, calls, sends or browser-profile exports.
6. Run applicable existing roster, triage, portal, mobile, bridge/auth and unit checks plus a local build when implementation is separately approved. Keep current deadlines. Do not claim a live deployment or full accessibility certification from synthetic screenshots.

Usability targets for later validation, not achievements claimed now: operators should identify assignment and the recorded next step without opening a lead; missing or partial metadata must not be mistaken for confirmed execution; all existing actions remain reachable by keyboard and touch.

## Deferred Work And Builder Discretion

Deferred: canonical conversation goals/due-time contracts, new Partner/Owner/Agent taxonomy, scheduling integration, notifications, queue regrouping, new drawers/menus, ownership editing and new Ava automation. These need their own approved scope, not fabricated display values.

Builder may choose the smallest pure helper/component names, test fixture arrangement and existing style-file placement. Reuse `LeadWorkflowContext` and `leadTriage.ts` where practical; no generic state engine or duplicate client/bridge model. Use disposable test output instead of overwriting pre-existing unrelated `output/` contents.

No product code, commits, pushes, deployment, billing, calls, sends, CRM imports, Actor runs, live lead edits or privacy setting changes follow merely from this design document. Netlify production and previews remain private; demo/investor sites stay unchanged. The prior legacy safeguard source push is separate and is not a deployment of this UX design.

## Builder Check And Approval

A fresh read-only frontend/runtime builder check returned `nothing important left`. The author subsequently made the explicit-empty conflict and richer-preview decisions above; these are author decisions for the founder to review, not inferred user requirements. No implementation, visual QA, Figma canvas edit or user usability study has been performed for this design. After founder approval, prepare the implementation plan before changing product code.
