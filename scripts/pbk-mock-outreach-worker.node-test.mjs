import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { pollMockOutreach } from './fixtures/pbk-mock-outreach-worker.mjs';

test('the mock worker polls an empty queue and counts final outcomes until stopped', { timeout: 2_000 }, async () => {
  const controller = new AbortController();
  const results = [null, { status: 'completed' }, { status: 'blocked' }];
  const summary = await pollMockOutreach(async () => {
    const result = results.shift();
    if (results.length === 0) controller.abort();
    return result;
  }, { signal: controller.signal, pollMs: 10, maxRunMs: 1_000 });
  assert.deepEqual(summary, { exit: 'stopped', completed: 1, blocked: 1 });
});

test('shutdown waits for an in-flight attempt, then makes no further claims', { timeout: 2_000 }, async () => {
  const controller = new AbortController();
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  let claims = 0;
  const run = pollMockOutreach(async () => {
    claims += 1;
    entered.resolve();
    await release.promise;
    return { status: 'completed' };
  }, { signal: controller.signal, pollMs: 10, maxRunMs: 1_000 });
  await entered.promise;
  controller.abort();
  assert.equal(await Promise.race([run, delay(10, 'still_in_flight')]), 'still_in_flight');
  release.resolve();
  assert.deepEqual(await run, { exit: 'stopped', completed: 1, blocked: 0 });
  assert.equal(claims, 1);
});

test('idle polling exits at its deadline, including during a long wait', { timeout: 2_000 }, async () => {
  let claims = 0;
  const result = await pollMockOutreach(async () => { claims += 1; return null; }, { pollMs: 5_000, maxRunMs: 30 });
  assert.deepEqual(result, { exit: 'deadline', completed: 0, blocked: 0 });
  assert(claims <= 1);
});

test('a continuously ready queue still stops at the deadline', { timeout: 2_000 }, async () => {
  const result = await pollMockOutreach(async () => ({ status: 'completed' }), { maxRunMs: 30 });
  assert.equal(result.exit, 'deadline');
  assert(result.completed > 0);
});

test('worker errors surface to the supervisor without retrying in the same loop', async () => {
  let claims = 0;
  const fail = new Error('fixture_database_failure');
  await assert.rejects(pollMockOutreach(async () => { claims += 1; throw fail; }), error => error === fail);
  assert.equal(claims, 1);
  await assert.rejects(pollMockOutreach(() => assert.fail('unsafe poll attempted'), { pollMs: 0 }), /invalid_mock_worker_timing/);
  await assert.rejects(pollMockOutreach(() => assert.fail('unsafe poll attempted'), { maxRunMs: Infinity }), /invalid_mock_worker_timing/);
  const controller = new AbortController();
  controller.abort();
  assert.deepEqual(await pollMockOutreach(() => assert.fail('stopped poll attempted'), { signal: controller.signal }),
    { exit: 'stopped', completed: 0, blocked: 0 });
});
