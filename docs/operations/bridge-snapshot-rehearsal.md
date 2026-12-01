# Bridge snapshot storage rehearsal

Render Support traced the production Postgres restarts to memory spikes during 2–6 second `bridge_state` JSONB updates. The split snapshot prototype uses a revision manifest and bounded binary values so a small state change can reuse the previous snapshot's data. Postgres publishes the new revision and removes obsolete chunks in one transaction. The bridge still uses its existing snapshot store.

Run the fictional-data rehearsal locally with `node --test scripts/postgres-split-snapshot.node-test.mjs scripts/postgres-state-snapshot.node-test.mjs scripts/state-write-queue.node-test.mjs`.

- The 2,175,077-byte fixture backfills from the legacy JSONB row and round-trips. A status change writes 3,912 bytes of payload and manifest. Replacing one item in the activity list writes 71,700. Each binary value is at most 49,152 bytes. These counts exclude SQL overhead and PostgreSQL's storage and log overhead.
- In local PostgreSQL 16.14, 30 status updates generated 21.38 MB of write-ahead log with the current store and 0.15 MB with the prototype. Two writers competing from the same revision yielded one commit and one conflict. The test used fictional data and had no provider connections.

Before enabling a split store, migrate the bridge bootstrap and snapshot writes, including the helper that bypasses the normal write queue. Preserve the Rex lead-import outbox insert in the snapshot transaction. Move readers of the singleton row, including do-not-call, Fleet, uncertain lead-intake saves, batch apply, and readiness diagnostics, to the same authoritative revision. Rehearse the switch with all legacy writers fenced so approvals and consent cannot diverge between stores. A rollback needs the latest committed revision and the same fencing before it restores legacy writes.

Run the initial backfill and mixed read/write workload on isolated Render Postgres. Measure peak memory, timeouts, restarts, and save latency alongside the current store. The local results measure write volume and concurrency. Render memory and production stability are still unverified. [Render service metrics](https://render.com/docs/service-metrics)
