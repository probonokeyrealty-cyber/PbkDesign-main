import assert from 'node:assert/strict';
import test from 'node:test';
import { createTelnyxRecordingConsent } from './telnyx-recording-consent.mjs';

const call = { call_control_id: 'call-a', call_leg_id: 'leg-a', call_session_id: 'session-a', connection_id: 'staging-app' };

function fixture(overrides = {}) {
  const actions = [];
  const receipts = [];
  let now = Date.now();
  const consent = createTelnyxRecordingConsent({
    connectionId: 'staging-app', now: () => now, timeoutMs: 100,
    send: async (id, action, body) => {
      actions.push({ id, action, body });
      return { ok: true };
    },
    save: async (id, receipt) => { receipts.push({ id, ...receipt }); },
    isLive: () => true,
    ...overrides,
  });
  function event(action, fields, { signature = { ok: true }, binding = call, stateAction = action } = {}) {
    const client_state = actions.findLast(entry => entry.action === stateAction)?.body.client_state;
    return consent.receive({ signature, payload: { data: {
      event_type: action === 'speak' ? 'call.speak.ended' : action === 'hangup' ? 'call.hangup' : 'call.gather.ended',
      id: 'evt-' + action, occurred_at: new Date(now).toISOString(),
      payload: { ...binding, client_state, ...fields },
    } } });
  }
  return { consent, actions, receipts, event, advance: ms => { now += ms; } };
}

const settle = () => new Promise(resolve => setImmediate(resolve));
async function openGather(f) {
  const done = f.consent.request(call);
  await settle();
  assert.deepEqual(f.actions.map(a => a.action), ['speak']);
  f.event('speak', { status: 'completed' });
  await settle();
  assert.deepEqual(f.actions.map(a => a.action), ['speak', 'gather_using_speak']);
  return { done };
}

test('recording starts exactly once after verified opt-in and a stored receipt', async () => {
  const f = fixture();
  const { done } = await openGather(f);
  f.event('gather_using_speak', { status: 'valid', digits: '1' });
  f.event('gather_using_speak', { status: 'valid', digits: '1' });
  assert.equal((await done).result, 'recording_started');
  assert.equal(f.receipts.length, 1);
  assert.equal(f.receipts[0].eventId, 'evt-gather_using_speak');
  assert.deepEqual(f.actions.map(a => a.action), ['speak', 'gather_using_speak', 'record_start']);
  assert.equal(f.actions.at(-1).id, call.call_control_id);
  assert.equal(f.actions.at(-1).body.format, 'mp3');
});

for (const [label, response] of [
  ['decline', { status: 'valid', digits: '2' }],
  ['timeout', { status: 'timeout', digits: '' }],
  ['invalid input', { status: 'invalid', digits: '1' }],
]) {
  test(`${label} never starts recording`, async () => {
    const f = fixture();
    const { done } = await openGather(f);
    f.event('gather_using_speak', response);
    await done;
    f.event('gather_using_speak', { status: 'valid', digits: '1' });
    assert.equal(f.actions.length, 2);
    assert.equal(f.receipts.length, 0);
  });
}

test('unsigned, out-of-order and cross-leg answers cannot start capture', async () => {
  const f = fixture();
  const done = f.consent.request(call);
  f.event('gather_using_speak', { status: 'valid', digits: '1' }, { stateAction: 'speak' });
  f.event('speak', { status: 'completed' });
  await settle();
  for (const options of [
    { signature: { ok: true, skipped: true } },
    { signature: { ok: false } },
    { binding: { ...call, call_leg_id: 'other' } },
    { binding: { ...call, call_session_id: 'other' } },
    { binding: { ...call, connection_id: 'other' } },
    { stateAction: 'speak' },
  ]) {
    f.event('gather_using_speak', { status: 'valid', digits: '1' }, options);
  }
  f.advance(101);
  f.event('gather_using_speak', { status: 'valid', digits: '1' });
  await done;
  assert.equal(f.actions.length, 2);
  assert.equal(f.receipts.length, 0);
});

test('the wrong app and incomplete call bindings never get a prompt', async () => {
  const f = fixture();
  await f.consent.request({ ...call, connection_id: 'different-app' });
  await f.consent.request({ ...call, call_session_id: '' });
  assert.deepEqual(f.actions, []);
});

test('hangup before consent finishes invalidates the attempt', async () => {
  const f = fixture();
  const { done } = await openGather(f);
  f.event('hangup');
  f.event('gather_using_speak', { status: 'valid', digits: '1' });
  await done;
  assert.equal(f.actions.length, 2);
});

test('a failed consent receipt write prevents recording', async () => {
  const f = fixture({ save: async () => { throw new Error('staging store unavailable'); } });
  const { done } = await openGather(f);
  f.event('gather_using_speak', { status: 'valid', digits: '1' });
  await done;
  assert.equal(f.actions.length, 2);
});
