import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { prepareReplicaRace } from './fsbo-render-replica-race.mjs';

test('both replica participants report against the same Postgres release', { timeout: 5000 }, async () => {
  const control = new Map();
  const pool = { async query(sql, [key, data] = []) {
    if (sql.startsWith('INSERT')) {
      assert.ok(!control.has(key));
      control.set(key, data);
      return { rows: [] };
    }
    if (sql.includes('clock_timestamp()')) return { rows: [{ ms: Date.now() }] };
    return { rows: control.has(key) ? [{ data: control.get(key) }] : [] };
  } };
  const both = Promise.withResolvers();
  let started = 0;
  const participant = (role, instance, admits) => {
    let mockAttempts = 0;
    return prepareReplicaRace({ pool, role, instance, attempts: () => mockAttempts, ask: async () => {
      if (++started === 2) both.resolve();
      await both.promise;
      await delay(admits ? 25 : 10);
      if (!admits) return { result: 'fsbo_search_quota_exceeded' };
      mockAttempts++;
      return { result: 'fsbo_research', candidates: Array(5).fill('synthetic listing') };
    } });
  };
  const leader = participant('leader', 'srv-stage-leader', false);
  const peer = participant('peer', 'srv-stage-peer', true);
  const [replicas, remote] = await Promise.all([(await leader).pair(), peer]);
  assert.deepEqual(replicas.map(v => v.instance), ['srv-stage-leader', 'srv-stage-peer']);
  assert.deepEqual(replicas.map(v => v.mockAttempts), [0, 1]);
  assert.deepEqual(replicas.map(v => v.reply.result), ['fsbo_search_quota_exceeded', 'fsbo_research']);
  assert.equal(remote.peerReceipt.result, 'fsbo_research');
});
