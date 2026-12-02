# Private Team Release

> **REQUIRED WORKFLOW:** Use superpowers:subagent-driven-development for future
> implementation unless the founder explicitly approves native execution. This
> release uses founder-approved native execution with independent safety review.

Approved: publish the real-estate language and draft-recovery work for the team's
live use. Keep the existing private staff site, data, draft backups, demo/investor
sites and provider approval boundaries intact. No outbound messages or calls.

## Presentation Boundary

Use business labels for the everyday Command Center, Inbox, lead, campaign and
calling controls. Keep AI agents/Ava/Rex. Preserve actual provider IDs, endpoints,
payloads, account addresses, source receipts and necessary admin/OAuth disclosures.
Do not rewrite user-authored labels, saved notes, drafts, tool results, attribution
or external records. Plain labels do not make third-party services PBK-owned.

- [x] Add failing vendor-presentation regressions, then update app-owned copy and
  sender presentation. Keep actual providers in closed Source details.
- [x] Commit only the approved files on the separate branch, carrying forward
  current main without dropping the already-live Ava build pilot.
- [ ] Run focused checks, full unit suite and release gates without weaker
  deadlines; resolve any release blockers and get independent review.
- [ ] Push the release branch; publish the exact tested frontend through the
  existing private staff site. No Render/bridge, demo or investor deployment.
- [ ] Verify the published revision and privacy, then desktop/mobile read-only.
  Never reload or close a live Inbox tab containing drafts.

## Draft Protection Before Publication

- [x] Capture all six open Inbox tabs into new Windows CurrentUser DPAPI backups.
  Verify encryption round trips, encrypted file readback and unchanged source
  fields/storage. Leave the earlier encrypted backup unchanged.
- [ ] Rerun the completed checks after the final presentation fixes. The fresh
  backup is ignored local data, not a PR artifact or permission to send drafts.

## Forward Integration After The Smart Lists Release

The live main release `fcaa9fe9` includes Smart Lists but not this branch's
business wording. Integrate that main revision into the release branch rather
than replacing main's newer Leads implementation with an older snapshot.

- [x] Retain the Smart Lists implementation, exact-record routing, saved next
  steps, and existing approval boundaries. No bridge or function edits.
- [x] Add a regression covering audience/Ava filters alongside business wording,
  and run the combined check in the existing desktop/mobile CI workflow.
- [x] Verify the old main navigation fails the wording contract; the integrated
  version passes 36 focused tests, typecheck, lint, and a separate local build.
- [x] Verify compiled Chromium desktop and WebKit 390px/320px wording/Smart List
  checks, plus isolated exact-record workflow checks, without business writes.
- [x] Complete independent integration and regression-harness review.
- [ ] Require full CI on the final integrated commit before publication.
- [x] Founder approved publishing the combined release after verification,
  including the release-branch commit/push. PR #188 remains draft and unmerged;
  keep the staff site private and locked. Publication still waits for checks.

The local preview uses synthetic records and blocks business writes. Draft
backups, original browser tabs, live cache, and saved lead records are untouched.

### Latest Main And Verification Record

- Main advanced again to `ba753756` while checks ran. Retain its hover/touch
  previews as well as Smart Lists. A scoped shared-style fix preserves saved
  next-step line breaks inside the portaled preview; its new regression was
  observed failing before the style fix and passing afterward.
- The latest combination passes 37 focused node tests, typecheck, lint and a
  separate local build. Compiled Chromium desktop and WebKit 390px/320px checks
  cover wording, Smart Lists, multiline preview text, visible preview geometry,
  source disclosures and exact links. The full Leads scenario also passes
  compiled Chromium desktop/390px and WebKit 390px, including touch, keyboard,
  Analyzer handoff, return navigation and explicit-refresh safeguards.
- The compiled Leads fixture uses an explicit synthetic loopback connection,
  including the legacy Analyzer's existing local configuration slot. External
  requests remain aborted and business writes remain fixture-served. Its
  development cold-load timeout was not waived or lengthened.
- The original full local Jest run had one failure in an unchanged historical
  coverage proof assertion and was stopped after that failure to isolate it.
  The selected original case passed in isolation (one passed, 26 filtered out)
  with unchanged query, operation and test limits. This is not a clean full
  local-suite pass or a claim that the initial cause is proven. Retain only a
  bounded `verified`/`result` failure diagnostic; no runtime code or deadline
  changed. Full CI passed on `7821011c`; the final newer integration requires
  its own full CI result before publication.
