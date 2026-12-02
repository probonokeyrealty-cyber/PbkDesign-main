# PBK Database Boundaries

PBK uses two PostgreSQL surfaces with different responsibilities:

- Render Postgres is the canonical OpenClaw bridge runtime database bound through `PBK_DATABASE_URL`.
- Supabase provides Storage and selected service-role-only mirrors such as `pbk_memories`.
- The browser never receives a Supabase service-role key and does not access PBK tables directly.
- Public-schema tables use RLS plus revoked `anon` and `authenticated` grants as a default-deny boundary.

Runtime behavior:

- The bridge auto-creates `public.bridge_state` on startup if it is missing.
- The migration in `migrations/20260430000000_pbk_bridge_state.sql` documents the same table for reproducible Supabase setup.
- The state row id is `singleton`.
- `migrations/20260430001000_pbk_operational_schema.sql` adds the normalized PBK operational tables used for CRM/UI wiring: leads, property details, BrowserOS analyzer cache, messages, calls, appointments, lead-stage transitions, contract path templates, contracts, approvals, Rex admin tasks, CRM sync events, and repository documents.
- Direct browser access to operational tables is prohibited. Any future authenticated client access requires a reviewed, table-specific RLS policy.

Render environment:

- Required for hosted persistence: `PBK_DATABASE_URL`
- Recommended: `PBK_BRIDGE_API_KEY` so mutating endpoints require bearer auth.

Apply migrations:

- Run `npm run db:migrate` first as a dry-run.
- Set `PBK_MIGRATION_DATABASE_URL` explicitly. Runtime variables such as `PBK_DATABASE_URL` and `DATABASE_URL` are ignored.
- Set `PBK_MIGRATION_TARGET` to `supabase`, `render`, or `local`.
- Set `PBK_MIGRATION_EXPECT_HOST` to the exact hostname from the migration URL.
- Set `PBK_MIGRATION_ALLOWLIST` to a comma-separated list of reviewed migration filenames.
- Set `PBK_MIGRATION_APPLY=true` only after the dry-run plan is reviewed.
- Applied files and SHA-256 checksums are tracked in `public.pbk_schema_migrations`.
- The runner uses an advisory lock and bounded lock/statement timeouts.

Advisory tool registry:

- `20261201150000_pbk_advisory_tool_registry.sql` creates the private
  `pbk_governance` schema for the registry and verified forwarding aliases.
  The migration and separate seed are not part of bridge startup.
- `seeds/pbk_advisory_tool_registry.sql` is an insert-only inventory snapshot.
  Existing reviews are not overwritten on reruns. Updates to reviewed rows
  require an explicit later change, not a seed replay.
- `advertised` records the bridge's published list; `implemented` records a
  same-name bridge handler or MCP registration. Neither is a permission check.
  Proposed tiers are independent of any bridge-declared risk and approval
  fields. A null tier needs review. MCP schema entries reference Zod source
  and fingerprint the declaration; they are not compiled JSON Schema.
- Run `node --test scripts/tool-registry-seed.node-test.mjs` for local-only
  validation. To regenerate after source changes, run
  `node scripts/tool-registry-seed.mjs --write` and review the SQL diff.
  Neither command connects to a database service or modifies approvals.
- The bridge compares its advertised list against the database only on
  `GET /api/tools/registry-parity` with the direct bridge bearer. It returns
  `match` or `drift` (HTTP 200), or `unavailable` (HTTP 503) when Postgres or
  the private registry cannot be read. `GET /api/tools` never reads this
  registry and is still the catalog of record.
- No runtime grants are added automatically. For a non-owner bridge DB role,
  the diagnostic requires schema `USAGE`, column `SELECT` on
  `surface, name, advertised, implemented` in `pbk_governance.tool_registry`,
  and a SELECT RLS policy limited to `surface = 'bridge' AND advertised`.
  Do not grant access to browser/Data API roles. The diagnostic does not read
  approval metadata or alter dispatch, approvals, or startup.
- `seeds/tool_registry.seed.json` is the checked-in advisory contract snapshot,
  including the exact unadvertised tool list and verified alias targets.
  Regenerating the SQL seed also regenerates this file. An exclusion means
  the catalog does not advertise it; it does not imply deprecation or denial.
- Run `node --test scripts/bridge-tool-registry-postgres.node-test.mjs` with
  Docker running and `pgvector/pgvector:0.8.7-pg17` cached. The test compares
  order-independent hashes of the seed snapshot, source declarations, and
  persisted metadata, then checks HTTP parity using an isolated read-only
  login. It does not prove live policy enforcement or infer missing bridge
  input schemas. The existing MCP Zod descriptors remain source fingerprints.
- PR verification uploads run-scoped, hash-linked `registry.parity_checked`
  evidence, including both hashes, actor, timestamp, and exact exclusions.
  It does not write a production audit ledger or add rights to the parity
  endpoint. The test-only login and its database are destroyed after the run.

Recording retention rollout:

- Before releasing the updated bridge, apply `20261120016000_pbk_recording_retention_approvals.sql` to the canonical Render Postgres with the migration runner. The Render bridge verifies the schema and runtime-role access before opening its listener; it does not apply migrations on startup.
- Set `PBK_RECORDING_RETENTION_FOUNDER_KEY` in the bridge's private server environment and give it only to the founder. Use a high-entropy secret separate from `PBK_BRIDGE_API_KEY`. Never put it in provider settings, browser builds, or proxies.
- Direct retention decisions (`POST /api/approvals/:id/:decision` or `PUT /api/approvals/:id`) require both `Authorization: Bearer <PBK_BRIDGE_API_KEY>` and `x-pbk-recording-retention-founder-key`. The retention run verifies the durable grant using the server's founder key; the run request does not send that key. Missing or reused configuration blocks decisions and new grant consumption. Re-request unconsumed approvals signed with the old bridge key or before a founder key rotation.
- Resolve ambiguous legacy recording pointers before retention or recording storage writes. A rejected upload is released only after a recognized pre-write rejection and unchanged Storage readback. Ambiguous reservations remain locked; do not clear them or replay Storage writes without independent evidence.
- Live retention checks at most 50 candidates and selects up to 25 verified recordings from Postgres, oldest first. It reports unverifiable rows without deleting them. When `moreCandidates` is true, use the returned `nextScanAfter` as `scanAfter` on a new queue request, never on execution of an existing approval. Start a fresh scan without a cursor to recheck older blocked rows. The dashboard-only dry run is not a full inventory.
- Use the guarded recording deletion route for recording-backed Inbox items. Generic Inbox deletion does not remove recording rows or their Storage pointers.

Verification:

- `GET /health` should report `features.stateBackend = "postgres"`.
- `GET /health` should report `runtime.productionReady = true`.
- Render Postgres should contain the bridge feature tables required by `/health` and `/api/observability/status`.
- Supabase should expose no PBK table or routine to `anon` or `authenticated` unless a future migration intentionally adds a reviewed policy.
