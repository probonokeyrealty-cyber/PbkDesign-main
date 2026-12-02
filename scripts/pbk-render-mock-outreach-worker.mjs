import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { openRenderMockOutreachFixture } from './fixtures/pbk-mock-outreach-postgres.mjs';
import { pollMockOutreach } from './fixtures/pbk-mock-outreach-worker.mjs';
import { mockOrderId, verifyRestartReceipt } from './fixtures/pbk-render-mock-outreach-contract.mjs';

const approvalId = 'fixture-hosted-lane';
const senderId = 'fixture-hosted-email';
const lead = { id: 'fixture-hosted-lead', phone: '+12025550108', email: 'staging@example.invalid', consent: { email: true } };
const work = { orderId: mockOrderId, leadId: lead.id, senderId,
  command: 'Send an email to staging@example.invalid saying we can talk tomorrow.' };
const grant = { laneId: approvalId, startsAt: '2026-12-01T12:00:00Z', expiresAt: '2026-12-01T16:00:00Z',
  startHourUtc: 12, endHourUtc: 15, maxActions: 1,
  routes: [{ leadId: lead.id, channel: 'email', senderId, target: lead.email }] };
const policyAt = () => Date.parse('2026-12-01T13:00:00Z');
const boot = randomUUID();
const shutdown = new AbortController();
const stop = () => shutdown.abort();
process.once('SIGTERM', stop);
process.once('SIGINT', stop);

async function firstBoot(pool, lane) {
  // Commit the synthetic approval before the lane reads it on a separate connection.
  await pool.query(`INSERT INTO public.approvals (id, workspace_id, status, type, decided_at, payload)
    VALUES ($1,'pbk','approved','mock-outreach-lane',now(),$2) ON CONFLICT DO NOTHING`,
  [approvalId, { source: 'outreach-lane-fixture', payload: { mockOutreachLane: grant } }]);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(923312)');
    const existing = await client.query('SELECT 1 FROM public.pbk_mock_restart_probe WHERE order_id=$1', [mockOrderId]);
    if (!existing.rowCount) {
      await lane.enqueue(work);
      await lane.claimNext();
      const ready = await client.query(`SELECT 1 FROM public.pbk_mock_outreach_jobs AS job
        WHERE job.order_id=$1 AND job.status='leased' AND NOT EXISTS
        (SELECT 1 FROM public.pbk_mock_outreach_receipts WHERE order_id=$1)`, [mockOrderId]);
      if (!ready.rowCount) throw new Error('restart_probe_not_leased');
      await client.query('INSERT INTO public.pbk_mock_restart_probe VALUES ($1,$2)', [mockOrderId, boot]);
    }
    await client.query('COMMIT');
    return !existing.rowCount;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function main() {
  const { pool, lane } = await openRenderMockOutreachFixture({ env: process.env, approvalId, policyAt,
    readLead: async id => id === lead.id ? lead : null });
  try {
    if (await firstBoot(pool, lane)) {
      console.log(JSON.stringify({ event: 'mock_probe_waiting_for_restart', boot, orderId: mockOrderId, receiptCount: 0 }));
      for (;;) await delay(30_000, undefined, { signal: shutdown.signal });
    }

    let verified = false;
    async function maybeReport() {
      if (verified) return;
      const { rows: [row] } = await pool.query(`SELECT probe.first_boot, job.result,
        (SELECT count(*)::int FROM public.pbk_mock_outreach_receipts WHERE approval_id=$2) AS receipt_count,
        saved.receipt FROM public.pbk_mock_restart_probe AS probe
        JOIN public.pbk_mock_outreach_jobs AS job USING (order_id)
        LEFT JOIN public.pbk_mock_outreach_receipts AS saved USING (order_id)
        WHERE probe.order_id=$1`, [mockOrderId, approvalId]);
      if (!row?.result) return;
      if (!verifyRestartReceipt(row, boot)) throw new Error('restart_receipt_not_verified');
      verified = true;
      console.log(JSON.stringify({ event: 'mock_probe_recovery_verified', boot, firstBoot: row.first_boot,
        orderId: mockOrderId, receiptCount: row.receipt_count, receiptId: row.receipt.id, liveProviderCalled: false }));
    }
    await maybeReport();
    while (!shutdown.signal.aborted) {
      await pollMockOutreach(async () => {
        const job = await lane.runNext();
        if (job) await maybeReport();
        return job;
      }, { signal: shutdown.signal, maxRunMs: 600_000, pollMs: 2_000 });
    }
  } catch (error) {
    if (!shutdown.signal.aborted || error?.name !== 'AbortError') throw error;
  } finally {
    await lane.close();
  }
}

main().catch(error => {
  const detail = error?.code || (/^(invalid_mock_staging_|restart_probe_|restart_receipt_)/.test(error?.message) ? error.message : null);
  console.error(JSON.stringify({ event: 'mock_staging_worker_failed', detail }));
  process.exitCode = 1;
});
