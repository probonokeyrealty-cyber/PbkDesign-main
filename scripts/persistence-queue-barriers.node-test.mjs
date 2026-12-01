import assert from 'node:assert/strict';
import test from 'node:test';
import { createCoalescedPersistence } from './background-persistence.mjs';

test('a cache barrier is retained between coalesced ordinary save segments', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const writes = [];
  const queue = createCoalescedPersistence({ persist: async (value) => {
    writes.push(value);
    if (value === 'active') await gate;
    return value;
  } });
  assert.equal(typeof queue.scheduleBarrier, 'function');
  const active = queue.schedule('active');
  const earlier = queue.schedule('before-old');
  const before = queue.schedule('before-latest');
  const barrier = queue.scheduleBarrier('batch');
  const later = queue.schedule('after-old');
  const after = queue.schedule('after-latest');
  release();
  assert.deepEqual(await Promise.all([active, earlier, before, barrier, later, after]), [
    'active', 'before-latest', 'before-latest', 'batch', 'after-latest', 'after-latest',
  ]);
  assert.deepEqual(writes, ['active', 'before-latest', 'batch', 'after-latest']);
});

test('expired queued waiters are rejected without retaining their promise until a write completes', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const queue = createCoalescedPersistence({ persist: async (value) => { if (value === 1) await gate; } });
  const active = queue.schedule(1);
  const pending = queue.schedule(2, { deadlineAt: Date.now() + 5 });
  const result = await Promise.race([
    pending.then(() => 'unexpected success', (error) => error.code),
    new Promise((resolve) => setTimeout(() => resolve('waiter retained'), 40)),
  ]);
  release(); await active; await pending.catch(() => {});
  assert.equal(result, 'PBK_STATE_WAITER_TIMEOUT');
});

test('configured waiter capacity rejects overload without adding another write', async () => {
  let release; const gate = new Promise((resolve) => { release = resolve; });
  const writes = [];
  const queue = createCoalescedPersistence({ maxWaiters: 2, persist: async (value) => { writes.push(value); if (value === 1) await gate; } });
  const first = queue.schedule(1); const second = queue.schedule(2);
  const rejected = queue.schedule(3).then(() => 'unexpected', (error) => error.code);
  const outcome = await Promise.race([rejected, new Promise((resolve) => setTimeout(() => resolve('not bounded'), 30))]);
  release(); await Promise.all([first, second]);
  assert.equal(outcome, 'PBK_STATE_QUEUE_FULL');
  assert.deepEqual(writes, [1, 2]);
});
