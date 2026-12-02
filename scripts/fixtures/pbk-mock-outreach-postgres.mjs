import pg from 'pg';
import { bindMockLaneWork } from './pbk-mock-outreach.mjs';
import { getRetentionPostgresLease } from './recording-retention-postgres.mjs';

// No connection-string override: only the disposable fixture can issue this binding.
export async function openPostgresMockOutreachLane({ binding, approvalId, now = Date.now }) {
  const url = getRetentionPostgresLease(binding);
  if (!url || !/^fixture-[a-z0-9-]{1,64}$/.test(approvalId)) throw new Error('disposable_outreach_fixture_required');
  const pool = new pg.Pool({ connectionString: url, ssl: false, max: 1, connectionTimeoutMillis: 15_000, statement_timeout: 15_000 });
  try {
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

  let close;
  return Object.freeze({
    close: () => close ??= pool.end(),
    stop: () => withApprovedLane(async (client) => {
      await client.query('INSERT INTO public.pbk_mock_outreach_stops (approval_id) VALUES ($1) ON CONFLICT DO NOTHING', [approvalId]);
    }),
    dispatch: (request) => withApprovedLane(async (client, grant) => {
      if ((await client.query('SELECT 1 FROM public.pbk_mock_outreach_stops WHERE approval_id = $1', [approvalId])).rowCount) {
        throw new Error('lane_stopped');
      }
      const { orderId, channel, fingerprint } = bindMockLaneWork({ grant, laneId: approvalId, request, at: now() });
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
    }),
  });
}
