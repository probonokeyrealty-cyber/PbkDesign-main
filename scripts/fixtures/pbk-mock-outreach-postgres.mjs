import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { bindMockLaneWork } from './pbk-mock-outreach.mjs';
import { pollMockOutreach } from './pbk-mock-outreach-worker.mjs';
import { getRetentionPostgresLease } from './recording-retention-postgres.mjs';
import { expectedRenderMockDb, mockDatabase, mockDatabaseUser } from './pbk-render-mock-outreach-contract.mjs';

export async function openPostgresMockOutreachLane({ binding, approvalId, now = Date.now, readLead, leaseMs = 30_000 }) {
  const url = getRetentionPostgresLease(binding);
  if (!url || !/^fixture-[a-z0-9-]{1,64}$/.test(approvalId)) throw new Error('disposable_outreach_fixture_required');
  return openLane({ pool: makePool(url), approvalId, now, readLead, leaseMs });
}

export async function openRenderMockOutreachFixture({ env, approvalId, readLead, policyAt }) {
  const url = expectedRenderMockDb(env);
  if (!/^fixture-[a-z0-9-]{1,64}$/.test(approvalId) || typeof policyAt !== 'function') {
    throw new Error('invalid_hosted_fixture_parameters');
  }
  const pool = makePool(url.href, 2);
  try {
    const { rows: [identity] } = await pool.query(`SELECT current_database() AS db, current_user AS role,
      to_regclass('public.leads') AS leads, to_regclass('public.pbk_knowledge') AS knowledge`);
    if (identity.db !== mockDatabase || identity.role !== mockDatabaseUser || identity.leads || identity.knowledge) {
      throw new Error('invalid_mock_staging_database');
    }
    await pool.query(`CREATE TABLE IF NOT EXISTS public.approvals (
      id text PRIMARY KEY, workspace_id text NOT NULL, status text NOT NULL,
      type text NOT NULL, decided_at timestamptz NOT NULL, payload jsonb NOT NULL
    ); CREATE TABLE IF NOT EXISTS public.pbk_mock_restart_probe (
      order_id text PRIMARY KEY, first_boot text NOT NULL
    );`);
  } catch (error) {
    await pool.end();
    throw error;
  }
  return { pool, lane: await openLane({ pool, approvalId, readLead, policyAt }) };
}

function makePool(connectionString, max = 1) {
  return new pg.Pool({ connectionString, ssl: false, max, connectionTimeoutMillis: 15_000, statement_timeout: 15_000 });
}

async function openLane({ pool, approvalId, now = Date.now, policyAt = now, readLead, leaseMs = 30_000 }) {
  try {
    if (!Number.isSafeInteger(leaseMs) || leaseMs < 1 || leaseMs > 300_000) throw new Error('invalid_job_lease');
    await pool.query(`
      CREATE TABLE IF NOT EXISTS public.pbk_mock_outreach_receipts (
        order_id text PRIMARY KEY,
        approval_id text NOT NULL REFERENCES public.approvals(id),
        receipt jsonb NOT NULL
      );
      CREATE TABLE IF NOT EXISTS public.pbk_mock_outreach_stops (
        approval_id text PRIMARY KEY REFERENCES public.approvals(id),
        stopped_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS public.pbk_mock_outreach_jobs (
        order_id text PRIMARY KEY,
        approval_id text NOT NULL REFERENCES public.approvals(id),
        request jsonb NOT NULL,
        status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','leased','completed','blocked')),
        lease_token text,
        lease_until timestamptz,
        result jsonb,
        created_at timestamptz NOT NULL DEFAULT now()
      );
    `);
  } catch (error) {
    await pool.end();
    throw error;
  }

  async function withApprovedLane(work) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Stop and dispatch take the same lock before changing any pilot state.
      const { rows: [approval] } = await client.query(`SELECT status, type, decided_at, payload
        FROM public.approvals WHERE id = $1 AND workspace_id = 'pbk' FOR UPDATE`, [approvalId]);
      const grant = approval?.payload?.payload?.mockOutreachLane;
      if (approval?.status !== 'approved' || approval.type !== 'mock-outreach-lane' || !approval.decided_at ||
          approval.payload?.source !== 'outreach-lane-fixture' || grant?.laneId !== approvalId) {
        throw new Error('lane_approval_required');
      }
      const result = await work(client, grant);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async function assertOpen(client) {
      if ((await client.query('SELECT 1 FROM public.pbk_mock_outreach_stops WHERE approval_id = $1', [approvalId])).rowCount) {
        throw new Error('lane_stopped');
      }
  }

  async function dispatchInTransaction(client, grant, request) {
      await assertOpen(client);
      const { orderId, channel, fingerprint } = bindMockLaneWork({ grant, laneId: approvalId, request, at: policyAt() });
      const { rows: [existing] } = await client.query('SELECT approval_id, receipt FROM public.pbk_mock_outreach_receipts WHERE order_id = $1', [orderId]);
      if (existing) {
        if (existing.approval_id !== approvalId || existing.receipt.fingerprint !== fingerprint) throw new Error('work_order_mismatch');
        return { receipt: existing.receipt, replayed: true };
      }
      const { rows: [{ used }] } = await client.query('SELECT count(*)::int AS used FROM public.pbk_mock_outreach_receipts WHERE approval_id = $1', [approvalId]);
      if (used >= grant.maxActions) throw new Error('lane_budget_exhausted');

      const receipt = { id: `mock-${orderId}`, orderId, approvalId, channel, fingerprint, status: 'mock_delivered',
        liveProviderCalled: false, humanApprovalUsed: false };
      const inserted = await client.query(`INSERT INTO public.pbk_mock_outreach_receipts (order_id, approval_id, receipt)
        VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [orderId, approvalId, receipt]);
      if (!inserted.rowCount) throw new Error('work_order_mismatch');
      return { receipt, replayed: false };
  }

  async function claimNext() {
    const ts = now();
    const { rows: [job] } = await pool.query(`WITH candidate AS (
      SELECT order_id FROM public.pbk_mock_outreach_jobs WHERE approval_id = $1 AND
        (status = 'queued' OR (status = 'leased' AND lease_until <= $2))
      ORDER BY created_at, order_id LIMIT 1 FOR UPDATE SKIP LOCKED
    ) UPDATE public.pbk_mock_outreach_jobs AS job
      SET status = 'leased', lease_token = $3, lease_until = $4
      FROM candidate WHERE job.order_id = candidate.order_id
      RETURNING job.order_id AS "orderId", job.lease_token AS token`,
    [approvalId, new Date(ts), randomUUID(), new Date(ts + leaseMs)]);
    return job ?? null;
  }

  const blockedReasons = new Set(['lane_stopped', 'outside_lane_scope', 'outside_lane_hours', 'lane_inactive',
    'lane_budget_exhausted', 'exact_fixture_lead_required', 'synthetic_target_required', 'unsupported_fixture_outreach',
    'recipient_mismatch', 'missing_channel_consent', 'dnc_block', 'tcpa_consent_missing', 'outside_calling_hours',
    'safety_review_required', 'work_order_mismatch']);

  function processClaim(claim) {
    return withApprovedLane(async (client, grant) => {
      const { rows: [job] } = await client.query(`SELECT request, lease_until FROM public.pbk_mock_outreach_jobs
        WHERE approval_id = $1 AND order_id = $2 AND status = 'leased' AND lease_token = $3 FOR UPDATE`,
      [approvalId, claim?.orderId, claim?.token]);
      if (!job || Date.parse(job.lease_until) <= now()) throw new Error('job_lease_lost');
      let result;
      try {
        await assertOpen(client);
        const lead = await readLead(job.request.leadId);
        if (Date.parse(job.lease_until) <= now()) throw new Error('job_lease_lost');
        const { receipt } = await dispatchInTransaction(client, grant, { ...job.request, leads: lead ? [lead] : [] });
        result = { status: 'completed', receipt };
      } catch (error) {
        if (!blockedReasons.has(error.message)) throw error;
        result = { status: 'blocked', reason: error.message };
      }
      // The mock receipt and completion commit together. A failed transaction leaves neither.
      await client.query(`UPDATE public.pbk_mock_outreach_jobs SET status = $1, result = $2,
        lease_token = NULL, lease_until = NULL WHERE order_id = $3`, [result.status, result, claim.orderId]);
      return result;
    });
  }

  async function runNext() {
    if (typeof readLead !== 'function') throw new Error('fixture_lead_reader_required');
    const claim = await claimNext();
    return claim ? processClaim(claim) : null;
  }

  let close;
  return Object.freeze({
    close: () => close ??= pool.end(),
    stop: () => withApprovedLane(async (client) => {
      await client.query('INSERT INTO public.pbk_mock_outreach_stops (approval_id) VALUES ($1) ON CONFLICT DO NOTHING', [approvalId]);
    }),
    dispatch: (request) => withApprovedLane((client, grant) => dispatchInTransaction(client, grant, request)),
    enqueue: ({ orderId, leadId, senderId, command }) => withApprovedLane(async (client) => {
      await assertOpen(client);
      if (![orderId, leadId, senderId].every(id => typeof id === 'string' && /^fixture-[a-z0-9-]{1,64}$/.test(id)) ||
          typeof command !== 'string' || !command.trim() || command.length > 400) throw new Error('invalid_fixture_job');
      const request = { orderId, leadId, senderId, command };
      const inserted = await client.query(`INSERT INTO public.pbk_mock_outreach_jobs (order_id, approval_id, request)
        VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [orderId, approvalId, request]);
      if (inserted.rowCount) return;
      const { rows: [current] } = await client.query('SELECT approval_id, request FROM public.pbk_mock_outreach_jobs WHERE order_id = $1', [orderId]);
      if (current?.approval_id !== approvalId || !isDeepStrictEqual(current.request, request)) throw new Error('work_order_mismatch');
    }),
    claimNext,
    processClaim,
    runNext,
    runUntilStopped: options => pollMockOutreach(runNext, options),
  });
}
