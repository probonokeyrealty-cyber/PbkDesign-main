# Ava saved Analyzer review pilot

From a saved lead, open Ava Chat and enter **Review saved Analyzer evidence for this lead.** The review uses the same lead ID as the open chat and reads the durable PBK lead profile. It lists reviewed recorded sales and up to three saved scenarios. Each shared figure has an evidence version. Scenario ceilings use the existing flip calculation and are labeled as scenario results.

A scenario saved before this pilot may lack a verified property binding. Confirm the property and save a new scenario to include its figures. If the reviewed comps change after the save, review the scenario again before using the figures. A saved Analyzer result is historical and its comp basis is unverified.

## Staging setup

1. Apply `supabase/migrations/20261129230100_pbk_agent_context_snapshots.sql` and `supabase/migrations/20261129230200_pbk_coach_memory_text_ids.sql` using the existing migration process against the isolated PBK staging Postgres. The second migration lets a database created from the legacy brain schema accept the bridge’s text coaching IDs during startup. It preserves existing IDs and skips the conversion if the column is already text.
2. Set `PBK_AVA_ANALYZER_REVIEW_ENABLED=1` on the staging bridge. The pilot defaults to off.
3. Sign in with a PBK team session. Open a fictional lead with reviewed comps and save a scenario. Run the prompt and match the cited amounts and revisions to the saved evidence. Confirm the single manifest row for the response’s snapshot ID. The manifest contains references and a context digest.
4. Update a reviewed comp price and rerun the prompt. The corrected sale should get a different version and the old scenario should report a review gap. A second unit and second workspace should never supply evidence for the open lead. Check unavailable storage separately from an empty lead.
5. Record p95 of the evidence read and manifest write on the isolated staging service before widening the pilot. Use the existing request timing fields `analyzer_context_read` and `analyzer_context_snapshot`.

Remove the flag to turn off the pilot. Existing lead reviews, approval routing, and provider dispatch use their normal paths.

## Local verification

Run `npm run test:pbk-intelligence-context`, `npm run test:ava-agent-delegation-runtime`, and `npm run test:agent-context-safety`. The resolver suite applies the migration to an in-memory Postgres engine and tests exact lead scope and the references-only manifest. The local bridge smoke checks the signed session requirement, the open-lead requirement, and unavailable Postgres on the normal chat route. Founder Verify and Release Qualification qualify the branch when it enters review.
