# PBK Calendar workspace

## What staff can do

Open **Calendar** from the existing Command Center navigation. See booked appointments, Ava follow-ups and handoffs, team calendar blocks, and scheduling emails that need review. Open the relevant lead, Inbox thread, or approval from the item. A confirmed appointment, an Ava proposal, and a practice run each have a distinct label and business meaning.

The first release is a private, read-only view of verified PBK records. External feeds become available as their business accounts are authorized and their adapters verified. Until then, **Sources** marks each feed as disconnected. Calendar reads create no booking, invite, message, CRM update, or approval. Any future action that changes a provider goes through the existing approval flow.

## Page design

| Area | Desktop | 390 CSS px |
| --- | --- | --- |
| Navigation | **Calendar** in the existing PBK rail | Existing mobile navigation, with Calendar reachable through its workspace menu |
| Date and view | Current range, previous/next, **Today**, and **Day / Week / Month / Agenda**. Week is the default. One visible display time zone. | Agenda is the default. A seven-day date strip, **Today**, and compact view and filter controls. A selected Week view can scroll within its grid. |
| Audience | A persistent **Show** switcher above the calendar, with **All · Realtors · Investors · Ava · JV partners · Homeowners**. | A compact **Show: All** chooser exposes the same six options. Keep the chosen audience visible beside the active list. |
| Smart Lists | Mini month and a compact stack of filters with counts. Active filters are visible above results. | Filters open in a disclosure. Keep the active list and count visible after closing it. |
| Schedule | Seven-column week with an all-day row, current-day highlight, and timed events. Day uses the same time layout. Month shows event counts and opens the selected date. | Group the agenda by date and order items by time with a separate all-day group. Keep time, title, and state readable on each row. |
| Details | Selecting an item opens the existing-style side drawer. Show time, status, ownership and the appropriate next action before source details. | Use the existing modal drawer with a visible close button. Restore focus to the selected item when the drawer closes. |

Use PBK’s graphite panels, sky accents, amber review indicators, and existing typography. Borrow date navigation and saved-filter behavior from the reference images. Use the PBK shell, spacing, and controls for the visual design. Source names belong in **Sources** and item details where staff need to check provenance. Keep a visible **Practice** label on synthetic appointments and omit them from the default operational calendar.

### Audience switcher and Smart Lists

Start on **All**. The audience switcher selects one view at a time and combines with the current Smart List, date range, and source filters. Switching from **All → Homeowners** while viewing **Needs review** keeps the selected week and shows only homeowner items needing review. On desktop use one keyboard-accessible radio group. On narrower layouts use the compact chooser instead of shrinking or clipping labels. Preserve selections in the Calendar URL using only date, view, audience, and list values. Browser back and forward restore those selections. Count unique visible items in each list after audience, date and source filters, before applying that particular list. **Needs review** also includes undated items, clearly marked. **Follow-ups** includes a separate overdue group for open items due before today and outside the selected range. Smart Lists apply fixed rules that staff can see and understand.

| Show | Includes | PBK examples |
| --- | --- | --- |
| All | Every item the current staff session may view within the other filters | Internal staff meetings, events without a verified audience, and any known audience. Practice appears only when explicitly selected. |
| Realtors | A verified agent or broker relationship | Listing walkthroughs, agent callbacks, access coordination, and offer-review meetings |
| Investors | A verified buyer or investor relationship | Buyer qualification, property tours, deal inquiries, and diligence dates |
| Ava | A saved Ava assignment, workflow, or handoff linked by the bridge | Callbacks, proposals waiting for staff, and handoffs already accepted by a closer. Show the actual current owner after handoff. |
| JV partners | A verified JV partner relationship | Deal review, assignment coordination, buyer introductions, and agreed milestone dates |
| Homeowners | A verified owner, seller, or authorized representative on an owner-side lead | Discovery calls, walkthroughs, co-owner conversations, and closer follow-ups. The filter does not establish authority to sign. |

Resolve audiences from verified PBK contact, lead, deal, or assignment links. Reuse existing owner and agent relationships and add typed mappings only when a source actually supports them. A display name, email domain, subject line, or model suggestion cannot assign a role. An item may appear in several audiences. An Ava-created homeowner walkthrough appears once in **All**, once when **Ava** is selected, and once when **Homeowners** is selected. Totals across audiences may overlap. Unclassified or ambiguous items remain in **All**, with an audience review cue only when classification is needed for the work. Include only the audience flags the session is allowed to see, and never use the selector as an access control.

Keep the filter rail predictable when a view is empty. Distinguish **No homeowner events this week** from **No bookings from this source yet**, **Source disconnected**, and a partially loaded schedule. Offer one relevant action such as **Show all audiences** or **Go to today**. Focus stays on the chosen filter after the result updates. Announce the new result count once without moving focus.

| List | Rule | Next action |
| --- | --- | --- |
| Upcoming | Confirmed appointments and team events | Open event or lead |
| Needs review | Ava proposals awaiting staff or closer, possible scheduling emails, and records with unclear timing or ownership | Review in Inbox or open the existing approval |
| Ava schedule | Saved Ava callbacks, workflow milestones, and closer handoffs | Open lead or handoff |
| Follow-ups | Saved work due in the range, including overdue open items | Open task or thread |
| Conflicts | Two confirmed busy records overlap for the same verified owner or resource | Open both records |
| Practice | Synthetic setter rehearsals and other explicitly flagged test data | Open practice handoff |

Conflict detection uses overlapping time intervals with an exclusive end. Two back-to-back events do not overlap. Proposals, practices, tasks, email suggestions, free events, and cancelled events do not consume availability. Compute overlaps across authorized calendars before applying audience filters. If a realtor event overlaps a homeowner event for the same closer, either audience can show the relevant conflict. Other event details are subject to the same permissions. An unavailable feed makes conflict coverage partial. The empty state says which sources were checked.

### Hover, keyboard and touch

- On a fine-pointer desktop, hovering over an event opens a small anchored preview after a short dwell. A card follows the visible edge of the event and flips away from viewport boundaries. Moving the pointer into the preview keeps it open. Event blocks stay fixed in place.
- The preview shows the title, date and time in the display zone, booking state, workflow audience, and verified owner when available. Use **Owner to confirm** for unresolved ownership. Redacted entries display **Busy** with only the permitted time. Keep contact details, property addresses, and email text out of this compact view.
- Keyboard focus opens the same non-interactive preview. **Escape** dismisses it without moving focus. **Enter** or **Space** opens the full details drawer, as does clicking or tapping the event. Show a visible focus ring. Hover never moves focus, submits a change, or starts outreach. Use a short fade only where reduced-motion settings permit it.
- The full drawer contains the accessible record and actions such as **Open lead**, **Open handoff**, or **Review in Inbox**. Mobile opens this drawer on the first tap. Show clear text labels for **Confirmed**, **Proposed**, **Rescheduled**, **Cancelled**, **Needs review**, and **Practice** wherever the distinction affects staff decisions. Color is secondary. Closed details return focus to the triggering event, or to the calendar heading if that occurrence disappeared during refresh.

### Operational cases

| Case | What staff see |
| --- | --- |
| New proposal, missing person, or unverified time | **Needs review** with the missing fact and a route back to Inbox or the lead. Keep undated items out of the timed grid. |
| Reschedule or cancellation | The confirmed replacement occupies its new time. Release the old hold only when the source confirms it. Exclude cancelled occurrences from Upcoming and availability. If mirrors disagree, show the source discrepancy for review. |
| No-show or overdue callback | Show the saved outcome or due date and open the lead. A past time alone never marks a no-show. |
| Closer accepts an Ava handoff | Show the saved owner and where staff can see the original handoff. A practice handoff remains **Practice** after acceptance. |
| Two audiences and two provider copies | Show one appointment where the same occurrence is verified. Keep both authorized sources and verified audiences in the detail. |
| Co-owner, representative, multiple lead matches | Show the relationship from the saved evidence. Missing or conflicting links go to review. Keep a booked event’s status independent of uncertainty about the lead link. |
| Restricted event, revoked source, or stale calendar | Show **Busy** for allowed private blocks, hide revoked records, and label stale results as reference only. Keep the other sources available. |
| All-day, multi-day, travel buffer, or midnight crossover | Preserve the source time zone and true date range. A buffer blocks availability only when it is an authorized source record marked busy. |

## Data and access

Use a single range-bounded read through the authenticated PBK bridge. Normalize each occurrence server-side with a stable identity, item kind and state, title, confirmed owner or resource if available, verified audience flags and their source links, start and exclusive end, original time zone and date-only all-day dates, permission-checked deep links, source revisions and freshness. Include source refresh status even when a source returns zero items. Bound the separate overdue and undated queues and show when more results exist.

| Source | First supported data | Runtime seam and constraint |
| --- | --- | --- |
| PBK and Ava | Durable appointments, next steps, saved handoffs and callback reminders. Approved campaign starts and approved scheduled Inbox work can appear as operational milestones. | Reuse the appointment bridge and existing Inbox/Campaigns readers. Exclude demo seed data. Use durable records instead of Call Floor browser storage. The current `GET /api/appointments` is a starting point and requires range, provenance and access checks before powering the page. Leave unscheduled drafts in Inbox. |
| Google Calendar | Events on staff-approved business calendars | Add scoped reads with calendar and event allowlists in the server bridge. Preserve provider occurrences, exceptions and deletions. The existing Google sync writes events and cannot serve this read path. [Google Calendar scopes](https://developers.google.com/workspace/calendar/api/auth) · [Events listing](https://developers.google.com/workspace/calendar/api/v3/reference/events/list) · [Sync](https://developers.google.com/workspace/calendar/api/guides/sync) |
| Calendly | Scheduled and cancelled appointments in the authorized PBK organization or staff scope | Add a paginated scheduled-events read with `scheduled_events:read`. Use verified `calendar_event` references where available to link mirrored appointments. [Calendly List Events](https://developer.calendly.com/api-docs/calendly-api/scheduled-events/list-scheduled-events) |
| Outlook Calendar | Team appointments from explicitly authorized calendars | Use a date-range calendar view with least-privilege reads. Preserve private-event redaction and distinguish inaccessible calendars from empty ones. [Microsoft Graph calendar view](https://learn.microsoft.com/en-us/graph/api/calendar-list-calendarview?view=graph-rest-1.0) |
| Gmail and Outlook email | Invitations and scheduling conversations connected to staff work | Start with linked or staff-selected threads, using the existing Inbox where it has material. Add only approved business mailbox reads. Keep extracted details as Review suggestions with source evidence and an **Open thread** action. A conversation about a time cannot confirm a calendar booking. |

Keep credentials and calendar allowlists server-side. The current shared team sign-in can show only business feeds approved for the entire staff role. Personal or restricted calendars and mailboxes require a verified individual identity and a matching access check before they can appear. Never accept provider account IDs supplied by the browser as evidence of access. On timeouts and temporary provider errors, retain the last authorized projection as stale reference material and keep healthy sources usable. Exclude stale records from availability claims. On an authentication or authorization error, or when access is revoked, suppress that source’s cached records immediately. Refreshes should be bounded and idempotent. Store only the fields needed to navigate and show staff the schedule. Email bodies, invitee lists, and private event details are unnecessary for the schedule itself.

Apply access checks and private-event redaction before deduplication, counts, and source labels. Deduplicate by provider account, calendar, event ID and occurrence inside each source. Across providers, merge only with a verified mirror link or an unambiguous calendar-scoped UID and occurrence match. Keep both authorized sources visible in details. Similar titles and times can surface for review and remain separate. Use provider-expanded recurrence and exceptions where available. Compare timed events as instants and preserve original time-zone information. Do not shift date-only events when the display zone changes. A confirmed busy all-day event can block time using its source calendar’s local-midnight boundaries if the calendar zone is known. Send ambiguous or missing times to review.

## Architecture choice and release order

Add `/calendar` to the existing React `ParadiseLayout`, router and sidebar. Reuse the DayPicker wrapper and the drawer. A set of provider embeds would fragment the view and make shared rules and provenance difficult. A separate scheduling product would duplicate the Command Center and its approval workflows. A native Calendar page backed by a server projection fits the existing Electron and private web surfaces.

1. Build the native route on synthetic fixtures and verified PBK-backed schedule reads. Include date navigation, the six audience options, Smart Lists, agenda, hover and focus previews, and links back to the existing work. Keep demo records explicitly marked.
2. Connect allowlisted Google Calendar and Calendly sources after read-only access is authorized. Prove recurrence, mirrored-event deduplication, cancellation, and per-source freshness. Add Outlook Calendar through the same contract.
3. Add the email review queue once mailbox scope is authorized. Classify messages as suggestions with linked evidence. If Ava later summarizes an item, show the underlying record and keep the calendar rules deterministic.
4. Verify the private staging page with synthetic fixtures before a staff release. Check that neither production access controls nor the existing approval flow need to change.

## Read-only feed settings

Set each JSON value as a secret on the PBK bridge. Use a calendar approved for the staff workspace and set the same verified `ownerId` for sources that describe the same availability. Set `owner` to the staff-facing label and `audience` to `ava` only when the owner mapping represents Ava's schedule.

| Bridge setting | Required fields and credential |
| --- | --- |
| `PBK_CALENDAR_GOOGLE_READ_CONFIG` | `calendarId`, IANA `zone`, `clientId`, `clientSecret`, `refreshToken` granted `calendar.events.readonly`. |
| `PBK_CALENDAR_CALENDLY_READ_CONFIG` | Exact PBK host `user` API URI and a scoped `token` granted `scheduled_events:read`. Set `mirrorGoogleCalendarId` only when that host syncs to the specified Google calendar. |
| `PBK_CALENDAR_OUTLOOK_READ_CONFIG` | Exact staff calendar `calendarId`, Microsoft identity `tenant`, `clientId`, `clientSecret`, `refreshToken` granted `Calendars.ReadBasic`. |
| `PBK_CALENDAR_GMAIL_READ_CONFIG` | Approved business `mailbox`, a curated scheduling `labelId`, `clientId`, `clientSecret`, `refreshToken` granted `gmail.metadata`. |

The email feed shows dated-window review suggestions based on received-message metadata. It does not infer appointment times. Calendar providers expose only busy blocks and generic event labels for the shared staff workspace.

## Acceptance checks

- At desktop and 390 CSS px, switch between time views, select dates and Smart Lists, open a detail with the keyboard, dismiss it, and verify focus returns. The page must not scroll horizontally at 390 px.
- Combine all six audience options with Smart Lists and source filtering. Verify a multi-role item is counted once in All, unknown roles remain in All, and browser back restores date and filters. Verify a closer conflict across two audiences still appears with access-safe detail.
- Move the pointer from an event into its preview, dismiss it with Escape, and confirm it stays closed until focus or pointer re-enters. Open and dismiss full details from keyboard and touch. Check near the viewport edges, reduced motion, long titles, redacted records, and 390 px. The preview must not reveal restricted facts or change any record.
- A mirrored Calendly and Google booking produces one visible appointment with both sources. Two unrelated records at the same time stay distinct. A cancelled recurrence instance disappears from availability without removing the series.
- Cover daylight saving transitions, midnight crossover, all-day dates, equal end/start times, and source records without a time zone.
- A proposed Ava appointment, an accepted practice handoff, an unverified scheduling email, and an approved scheduled campaign remain distinguishable. None block live time. A confirmed event on an approved calendar does block time for its verified owner if marked busy.
- A failed external source leaves healthy sources usable and marks coverage as partial. An unauthorized calendar, private event title, and revoked mailbox are absent or appropriately redacted. A restricted event mirror cannot leak through a shared copy. Direct anonymous access to the bridge projection fails.
- A Chrome pass on private staging covers the complete read flow. Requests and integration fixtures prove zero booking, outreach, and CRM writes. Run the build and relevant bridge and hosted smoke tests before release.

## Design review notes

Claude reviewed responsive layout and accessible interaction. DeepSeek reviewed normalization, recurrence, conflicts and source isolation. Both received a fictional scenario. The design keeps Claude’s adaptive day/week layout and details interaction, and DeepSeek’s staged read adapters and deterministic filters. It omits the suggested create-event button in the first release and requires stronger mirror evidence than a matching title and time.
