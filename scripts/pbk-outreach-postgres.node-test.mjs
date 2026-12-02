import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startIsolatedBridge } from './bridge-smoke-isolation.mjs';
import { openPostgresMockOutreachLane } from './fixtures/pbk-mock-outreach-postgres.mjs';
import { withRetentionPostgres } from './fixtures/recording-retention-postgres.mjs';
import { retentionStorageFixtureFlag } from './fixtures/recording-retention-storage-contract.mjs';

const approvalId = 'fixture-pg-outreach';
const lead = { id: 'fixture-seller', phone: '+12025550108', email: 'seller@example.invalid', consent: { call: true, sms: true, email: true } };
const command = { call: 'Call this lead.', sms: 'Send a text to this lead saying we can talk tomorrow.', email: 'Send an email to seller@example.invalid saying we can talk tomorrow.' };
const request = (channel, orderId = `fixture-${channel}`) => ({
  orderId, senderId: `fixture-${channel}`, leadId: lead.id, leads: [lead], command: command[channel],
});
const grant = {
  laneId: approvalId, startsAt: '2026-12-02T12:00:00Z', expiresAt: '2026-12-02T16:00:00Z',
  startHourUtc: 12, endHourUtc: 15, maxActions: 3,
  routes: Object.keys(command).map((channel) => ({
    channel, leadId: lead.id, senderId: `fixture-${channel}`, target: channel === 'email' ? lead.email : lead.phone,
  })),
};

test('the mock Postgres runner refuses an unissued fixture binding', async () => {
  await assert.rejects(openPostgresMockOutreachLane({ binding: {}, approvalId }), /disposable_outreach_fixture_required/);
});

test('the actual PBK approval gates durable mock outreach, including restart and stop', { timeout: 240_000 }, () => withRetentionPostgres(async ({ pool, binding }) => {
  let bridge;
  const runners = [];
  const open = async (id = approvalId) => {
    const runner = await openPostgresMockOutreachLane({ binding, approvalId: id, now: () => Date.parse('2026-12-02T13:00:00Z') });
    runners.push(runner);
    return runner;
  };
  try {
    bridge = await startIsolatedBridge({ args: [retentionStorageFixtureFlag], retentionPostgres: binding,
      retentionStorage: async () => null, startupMs: 90_000 });
    const post = async (url, body) => {
      const res = await bridge.fetch(bridge.origin + url, { method: 'POST',
        headers: { Authorization: `Bearer ${bridge.apiKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const result = await res.json();
      assert(res.ok && result.ok, `${url}: ${res.status} ${result.error || result.result || ''}`);
      return result;
    };
    const row = (id = approvalId) => pool.query('SELECT * FROM public.approvals WHERE id=$1', [id]).then(({ rows }) => rows[0]);
    const runner = await open();
    await assert.rejects(runner.dispatch(request('call')), /lane_approval_required/);
    await post('/api/approvals', { id: approvalId, type: 'mock-outreach-lane', source: 'outreach-lane-fixture', payload: { mockOutreachLane: grant } });
    assert.equal((await row()).status, 'pending');
    await assert.rejects(runner.dispatch(request('call')), /lane_approval_required/);
    await post(`/api/approvals/${approvalId}/approve`, { actor: 'Fixture operator' });
    const approved = await row();
    assert.equal(approved.status, 'approved');
    assert(approved.decided_at);
    assert.deepEqual(approved.payload.payload.mockOutreachLane, grant);
    await assert.rejects(runner.dispatch({ ...request('call'), senderId: 'fixture-unapproved' }), /outside_lane_scope/);
    await assert.rejects(runner.dispatch({ ...request('call'), leads: [{ ...lead, dnc: true }] }), /dnc_block/);
    await post('/api/approvals', { id: 'fixture-unrelated', type: 'mock-other-review', source: 'outreach-lane-fixture',
      payload: { mockOutreachLane: { ...grant, laneId: 'fixture-unrelated' } } });
    await post('/api/approvals/fixture-unrelated/approve', { actor: 'Fixture operator' });
    await assert.rejects((await open('fixture-unrelated')).dispatch(request('call')), /lane_approval_required/);
    await bridge.stop();
    bridge = null;

    const call = await runner.dispatch(request('call'));
    assert.equal(call.receipt.status, 'mock_delivered');
    assert.equal(call.receipt.liveProviderCalled, false);
    assert.equal(call.receipt.approvalId, approvalId);
    await runner.close();
    const restarted = await open();
    const competitor = await open();
    assert.deepEqual(await restarted.dispatch(request('call')), { ...call, replayed: true });
    await assert.rejects(restarted.dispatch({ ...request('sms'), orderId: request('call').orderId }), /work_order_mismatch/);
    const phones = await Promise.all([restarted.dispatch(request('sms')), competitor.dispatch(request('sms'))]);
    assert.deepEqual(phones.map(x => x.replayed).sort(), [false, true]);
    assert.equal(phones[0].receipt.id, phones[1].receipt.id);
    const last = await Promise.allSettled([restarted.dispatch(request('email')), competitor.dispatch(request('email', 'fixture-email-other'))]);
    assert.equal(last.filter(x => x.status === 'fulfilled').length, 1);
    assert.match(last.find(x => x.status === 'rejected').reason.message, /lane_budget_exhausted/);

    await competitor.stop();
    const afterStop = await open();
    await assert.rejects(afterStop.dispatch(request('call')), /lane_stopped/);
    await assert.rejects(afterStop.dispatch(request('email', 'fixture-after-stop')), /lane_stopped/);
    assert.equal((await row()).status, 'approved', 'stop must not rewrite the original operator decision');
    const receipts = await pool.query('SELECT receipt FROM public.pbk_mock_outreach_receipts ORDER BY order_id');
    assert.equal(receipts.rowCount, 3);
    assert.deepEqual(receipts.rows.map(({ receipt }) => receipt.channel).sort(), ['call', 'email', 'sms']);
  } finally {
    await bridge?.stop();
    await Promise.all(runners.map(runner => runner.close()));
  }
}));
