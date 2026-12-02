import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { approveMockOutreachLane, openMockOutreachLane, runMockOutreach, stopMockOutreachLane } from './fixtures/pbk-mock-outreach.mjs';

const lead = {
  id: 'fixture-seller', phone: '+12025550108', email: 'seller@example.invalid',
  consent: { call: true, sms: true, email: true },
};
const commands = {
  call: 'Call this lead.',
  sms: 'Send a text to this lead saying we can talk tomorrow.',
  email: 'Send an email to seller@example.invalid saying we can talk tomorrow.',
};

function setup(t) {
  const directory = mkdtempSync(join(tmpdir(), 'pbk-mock-outreach-'));
  t.after(() => {
    for (const file of readdirSync(directory)) unlinkSync(join(directory, file));
    rmdirSync(directory);
  });
  return { directory, orderId: 'fixture-order', leadId: lead.id, leads: [lead], localHour: 13 };
}

test('all three real planning routes finish against mock sinks without human approval', (t) => {
  const input = setup(t);
  for (const [channel, command] of Object.entries(commands)) {
    const expected = { ...input, orderId: `fixture-order-${channel}`, command };
    const result = runMockOutreach(expected);
    assert.equal(result.receipt.channel, channel);
    assert.equal(result.receipt.status, 'mock_delivered');
    assert.equal(result.receipt.liveProviderCalled, false);
    assert.equal(result.receipt.humanApprovalUsed, false);
    assert.equal(result.replayed, false);
    const replay = runMockOutreach({ ...expected });
    assert.deepEqual(replay, { receipt: result.receipt, replayed: true });
  }
  assert.equal(readdirSync(input.directory).length, 3);
});

test('mock outreach still denies opt-outs, missing consent, quiet hours, and uncertain recipients', (t) => {
  const input = setup(t);
  for (const command of Object.values(commands)) {
    assert.throws(() => runMockOutreach({ ...input, command, leads: [{ ...lead, dnc: true }] }), /dnc_block/);
    assert.throws(() => runMockOutreach({ ...input, command, leads: [{ ...lead, optedOut: true }] }), /dnc_block/);
    assert.throws(() => runMockOutreach({ ...input, command, leads: [{ ...lead, consent: {} }] }), /missing_channel_consent/);
    assert.throws(() => runMockOutreach({ ...input, command, localHour: 23 }), /outside_pilot_hours/);
  }
  assert.throws(() => runMockOutreach({ ...input, command: commands.call, leads: [lead, { ...lead }] }), /exact_fixture_lead_required/);
  assert.throws(() => runMockOutreach({ ...input, command: 'Call +12025550109.' }), /recipient_mismatch/);
  assert.throws(() => runMockOutreach({ ...input, command: 'Send an email to other@example.invalid saying hello.' }), /recipient_mismatch/);
  assert.throws(() => runMockOutreach({ ...input, command: 'Draft an email to seller@example.invalid saying hello.' }), /unsupported_fixture_outreach/);
  assert.throws(() => runMockOutreach({ ...input, command: commands.call, leads: [{ ...lead, phone: '+12025550100', email: 'seller@example.com' }] }), /synthetic_target_required/);
  assert.equal(readdirSync(input.directory).length, 0);
});

test('an existing work-order ID cannot be reused for a changed action', (t) => {
  const input = setup(t);
  runMockOutreach({ ...input, command: commands.call });
  assert.throws(() => runMockOutreach({ ...input, command: commands.sms }), /work_order_mismatch/);
  assert.throws(() => runMockOutreach({ ...input, command: commands.call, leads: [{ ...lead, optedOut: { call: true } }] }), /dnc_block/);
  assert.equal(readdirSync(input.directory).length, 1);
});

function standingLane(t) {
  const { directory, leadId, leads } = setup(t);
  const laneId = 'fixture-lane';
  let timestamp = Date.parse('2026-12-01T13:00:00Z');
  const now = () => timestamp;
  const request = { orderId: 'fixture-first', leadId, leads, senderId: 'fixture-voice', command: commands.call };
  const grant = {
    laneId, startsAt: '2026-12-01T12:00:00Z', expiresAt: '2026-12-01T16:00:00Z',
    startHourUtc: 12, endHourUtc: 15, maxActions: 3,
    routes: [
      { leadId, channel: 'call', senderId: 'fixture-voice', target: lead.phone },
      { leadId, channel: 'sms', senderId: 'fixture-sms', target: lead.phone },
      { leadId, channel: 'email', senderId: 'fixture-email', target: lead.email },
    ],
  };
  return { directory, laneId, request, grant, now, advance: (date) => { timestamp = Date.parse(date); } };
}

test('one saved lane approval permits automatic mock actions; replays do not spend the cap', (t) => {
  const { directory, laneId, now, grant, request } = standingLane(t);
  const open = () => openMockOutreachLane({ directory, laneId, now });
  assert.throws(() => open().dispatch(request), /lane_approval_required/);
  approveMockOutreachLane({ directory, grant });
  assert.throws(() => approveMockOutreachLane({ directory, grant: { ...grant, maxActions: 99 } }), /lane_already_approved/);
  const first = open().dispatch(request);
  assert.equal(first.receipt.laneId, laneId);
  assert.equal(first.receipt.humanApprovalUsed, false);
  assert.deepEqual(open().dispatch(request), { receipt: first.receipt, replayed: true });
  const sms = { ...request, orderId: 'fixture-second', command: commands.sms, senderId: 'fixture-sms' };
  assert.equal(open().dispatch(sms).receipt.channel, 'sms');
  assert.equal(open().dispatch({ ...request, orderId: 'fixture-third', command: commands.email, senderId: 'fixture-email' }).receipt.channel, 'email');
  assert.throws(() => open().dispatch({ ...sms, orderId: 'fixture-fourth' }), /lane_budget_exhausted/);
  assert.equal(open().dispatch(request).replayed, true);
});

test('scope, expiry and stop controls fail closed with no outbound receipt', (t) => {
  const { directory, laneId, now, advance, grant, request } = standingLane(t);
  const runner = openMockOutreachLane({ directory, laneId, now });
  approveMockOutreachLane({ directory, grant: { ...grant, routes: grant.routes.slice(0, 2) } });
  assert.throws(() => runner.dispatch({ ...request, senderId: 'fixture-wrong' }), /outside_lane_scope/);
  assert.throws(() => runner.dispatch({ ...request, command: commands.email }), /outside_lane_scope/);
  assert.throws(() => runner.dispatch({ ...request, leads: [{ ...lead, phone: '+12025550109' }] }), /outside_lane_scope/);
  assert.throws(() => runner.dispatch({ ...request, leads: [{ ...lead, optedOut: true }] }), /dnc_block/);
  advance('2026-12-01T15:00:00Z');
  assert.throws(() => runner.dispatch(request), /outside_lane_hours/);
  advance('2026-12-01T16:00:00Z');
  assert.throws(() => runner.dispatch(request), /lane_inactive/);
  advance('2026-12-01T13:00:00Z');
  stopMockOutreachLane({ directory, laneId });
  assert.throws(() => runner.dispatch(request), /lane_stopped/);
  assert.equal(readdirSync(directory).filter((name) => name.startsWith('fixture-first')).length, 0);
});
