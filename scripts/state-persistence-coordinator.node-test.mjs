import assert from 'node:assert/strict';
import test from 'node:test';
import { fingerprintCacheEntry } from './property-cache-listing-batch.mjs';

let createStatePersistenceCoordinator;
try { ({ createStatePersistenceCoordinator } = await import('./state-persistence-coordinator.mjs')); }
catch (error) { if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error; }
const copy = (value) => structuredClone(value);
const hash = (value) => value ? JSON.stringify(value) : null;
const gate = () => { let release; const promise = new Promise((r) => { release = r; }); return { promise, release }; };

function fixture({ count = 0, failure = '', hold = null, noChange = false } = {}) {
  assert.equal(typeof createStatePersistenceCoordinator, 'function');
  const live = { leads: [{ id: 'synthetic-lead', stage: 'keep' }], draft: 'keep draft',
    propertyCache: Array.from({ length: count }, (_, i) => ({ key: `old-${i}`, value: 'keep' })) };
  let durable = copy(live);
  let version = '1';
  const writes = [];
  let proofs = 0;
  const coordinator = createStatePersistenceCoordinator({
    captureLive: () => ({ serialized: JSON.stringify(live), rexLeadImports: [] }),
    stageBatch(request, baseline) {
      if (noChange) return { serialized: baseline.serialized, cacheDelta: [], requestHash: request.requestHash, changed: false };
      const staged = JSON.parse(baseline.serialized);
      const cacheDelta = request.records.map((entry) => ({ key: entry.key,
        baseHash: hash(staged.propertyCache.find((x) => x.key === entry.key)), entry: copy(entry) }));
      staged.propertyCache.push(...request.records.map(copy));
      return { serialized: JSON.stringify(staged), cacheDelta,
        baseEntryHashes: Object.fromEntries(cacheDelta.map((x) => [x.key, x.baseHash])), requestHash: request.requestHash };
    },
    publishBatch(candidate, { trackedCacheEntries }) {
      const next = copy(live.propertyCache);
      const conflicts = [];
      for (const change of candidate.cacheDelta) {
        const index = next.findIndex((x) => x.key === change.key);
        if (hash(next[index]) !== change.baseHash) { conflicts.push(change.key); continue; }
        if (index < 0) next.push(copy(change.entry)); else next[index] = copy(change.entry);
      }
      const untracked = conflicts.some((key) => fingerprintCacheEntry(live.propertyCache.find((x) => x.key === key)) !== trackedCacheEntries[key]);
      if (next.length > 320 || untracked) return { untrackedConflict: true, conflicts };
      live.propertyCache = next;
      return { conflicts, untrackedConflict: false };
    },
    async writeSnapshot(candidate) {
      writes.push(copy(candidate));
      if (hold && writes.length === 1) await hold.promise;
      if (failure === 'before') throw Error('synthetic write unavailable');
      if (candidate.expectedVersion !== version) throw Object.assign(Error('external revision'), { code: 'PBK_POSTGRES_SNAPSHOT_CONFLICT' });
      durable = JSON.parse(candidate.serialized);
      version = String(Number(version) + 1);
      if (failure === 'after') throw Error('synthetic acknowledgment lost');
      return { attempts: 1, version };
    },
    async readSnapshotProof(candidate) {
      proofs++;
      const outcome = JSON.stringify(durable) === candidate.serialized ? 'committed'
        : version === candidate.expectedVersion ? 'not_committed' : 'conflict';
      return { outcome, version };
    },
  });
  coordinator.initialize({ serialized: JSON.stringify(durable), version });
  return { live, coordinator, writes, proofCount: () => proofs, read: () => copy(durable),
    external(next) { durable = copy(next); version = String(Number(version) + 1); } };
}
function request(key = 'A') { return { operationId: `operation-${key}`, requestHash: `hash-${key}`, records: [{ key, value: 'listing' }] }; }
async function started(f) { for (let i = 0; i < 20 && !f.writes.length; i++) await new Promise(setImmediate); assert.equal(f.writes.length, 1); }

test('ordinary snapshots freeze at dispatch and advance only their confirmed anchor', async () => {
  const hold = gate(); const f = fixture({ hold });
  const first = f.coordinator.saveLive(); await started(f);
  f.live.leads[0].stage = 'new stage'; f.live.draft = 'new draft';
  const next = f.coordinator.saveLive(); hold.release(); await Promise.all([first, next]);
  assert.equal(JSON.parse(f.writes[0].serialized).leads[0].stage, 'keep');
  assert.deepEqual(f.writes.map((x) => x.expectedVersion), ['1', '2']);
  assert.equal(f.read().leads[0].stage, 'new stage');
  assert.equal(f.read().draft, 'new draft');
});

test('detached batch publication preserves later live lead and draft edits', async () => {
  const hold = gate(); const f = fixture({ hold });
  const batch = f.coordinator.saveCacheBatch(request()); await started(f);
  assert.deepEqual(f.live.propertyCache, []);
  f.live.leads[0].stage = 'manual'; f.live.draft = 'manual draft';
  const later = f.coordinator.saveLive(); hold.release(); await Promise.all([batch, later]);
  assert.deepEqual(f.read().propertyCache, [{ key: 'A', value: 'listing' }]);
  assert.equal(f.read().leads[0].stage, 'manual');
  assert.equal(f.read().draft, 'manual draft');
  assert.equal(JSON.parse(f.writes[0].serialized).draft, 'keep draft');
});

test('a lost acknowledgment holds staging; read-only proof cannot publish or replay it', async () => {
  const f = fixture({ failure: 'after' }); const input = request();
  await assert.rejects(f.coordinator.saveCacheBatch(input));
  assert.deepEqual(f.live.propertyCache, []);
  await assert.rejects(f.coordinator.saveLive(), { code: 'PBK_STATE_WRITE_BLOCKED' });
  assert.equal((await f.coordinator.proveHeld(input.operationId)).outcome, 'committed');
  assert.deepEqual(f.live.propertyCache, []);
  assert.equal(f.writes.length, 1);
  await f.coordinator.resumeCacheBatch(input);
  assert.deepEqual(f.live.propertyCache, [{ key: 'A', value: 'listing' }]);
  assert.equal(f.writes.length, 1);
  assert.equal(f.coordinator.inspect().phase, 'ready');
});

test('proven noncommit discards only detached cache data and retains live edits', async () => {
  const f = fixture({ failure: 'before' }); const input = request();
  await assert.rejects(f.coordinator.saveCacheBatch(input));
  f.live.draft = 'unsaved but preserved';
  await f.coordinator.resumeCacheBatch(input);
  assert.deepEqual(f.live.propertyCache, []);
  assert.equal(f.live.draft, 'unsaved but preserved');
  assert.equal(f.writes.length, 1);
  assert.equal(f.coordinator.inspect().reservedSlots, 0);
});

test('external revision conflicts never adopt a new version or overwrite external lead data', async () => {
  const hold = gate(); const f = fixture({ hold }); const input = request();
  const batch = f.coordinator.saveCacheBatch(input); await started(f);
  f.external({ ...f.read(), leads: [{ id: 'synthetic-lead', stage: 'external' }] });
  hold.release(); await assert.rejects(batch, { code: 'PBK_POSTGRES_SNAPSHOT_CONFLICT' });
  await assert.rejects(f.coordinator.resumeCacheBatch(input), { code: 'PBK_POSTGRES_SNAPSHOT_CONFLICT' });
  await assert.rejects(f.coordinator.saveLive(), { code: 'PBK_STATE_WRITE_BLOCKED' });
  assert.equal(f.read().leads[0].stage, 'external');
  assert.equal(f.writes.length, 1);
});

test('cache recovery cannot resolve a failed ordinary snapshot or reset the baseline', async () => {
  const f = fixture({ failure: 'before' });
  await assert.rejects(f.coordinator.saveLive());
  await assert.rejects(f.coordinator.resumeCacheBatch(request()), { code: 'PBK_STATE_RECOVERY_SCOPE' });
  assert.throws(() => f.coordinator.initialize({ serialized: '{}', version: '999' }), { code: 'PBK_STATE_ALREADY_INITIALIZED' });
  assert.equal(f.writes.length, 1);
});

test('only one active or pending cache operation is admitted', async () => {
  const hold = gate(); const f = fixture({ hold });
  const first = f.coordinator.saveCacheBatch(request()); await started(f);
  await assert.rejects(f.coordinator.saveCacheBatch(request('B')), { code: 'PBK_STATE_CACHE_BATCH_BUSY' });
  hold.release(); await first;
  assert.equal(f.writes.length, 1);
});

for (const count of [318, 319]) test(`a reserved new key protects existing ${count} entries against a distinct manual insertion`, async () => {
  const hold = gate(); const f = fixture({ count, hold });
  const originals = f.live.propertyCache.map((x) => x.key);
  const batch = f.coordinator.saveCacheBatch(request()); await started(f);
  const insert = () => f.live.propertyCache.push({ key: 'B', value: 'manual' });
  if (count === 319) {
    assert.throws(() => f.coordinator.withCacheInsertSlot({ key: 'B', liveKeys: originals }, insert), { code: 'PBK_PROPERTY_CACHE_CAPACITY_RESERVED' });
  } else {
    f.coordinator.withCacheInsertSlot({ key: 'B', liveKeys: originals }, insert);
  }
  const pending = f.coordinator.saveLive(); hold.release(); await Promise.all([batch, pending]);
  assert.equal(f.live.propertyCache.length, 320);
  for (const key of originals) assert.ok(f.live.propertyCache.some((x) => x.key === key));
  assert.equal(f.coordinator.inspect().reservedSlots, 0);
});

test('same-key manual insert consumes its reservation and wins conditional publication', async () => {
  const hold = gate(); const f = fixture({ count: 319, hold });
  const batch = f.coordinator.saveCacheBatch(request()); await started(f);
  f.coordinator.withCacheInsertSlot({ key: 'A', liveKeys: f.live.propertyCache.map((x) => x.key),
    getEntry: () => f.live.propertyCache.find((x) => x.key === 'A') },
    () => f.live.propertyCache.push({ key: 'A', value: 'manual wins' }));
  assert.equal(f.coordinator.inspect().reservedSlots, 0);
  const pending = f.coordinator.saveLive(); hold.release(); await Promise.all([batch, pending]);
  assert.equal(f.read().propertyCache.find((x) => x.key === 'A').value, 'manual wins');
  assert.equal(f.read().propertyCache.length, 320);
});

test('explicit recovery preserves a tracked manual edit even after its queued waiter was rejected', async () => {
  const hold = gate(); const f = fixture({ hold, failure: 'after' }); const input = request();
  const batch = f.coordinator.saveCacheBatch(input); await started(f);
  f.coordinator.withCacheInsertSlot({ key: 'A', liveKeys: [], getEntry: () => f.live.propertyCache[0] },
    () => f.live.propertyCache.push({ key: 'A', value: 'manual wins' }));
  const pending = f.coordinator.saveLive();
  const failed = Promise.allSettled([batch, pending]); hold.release(); await failed;
  await f.coordinator.resumeCacheBatch(input);
  assert.equal(f.live.propertyCache[0].value, 'manual wins');
  assert.equal(f.coordinator.inspect().ready, true);
  assert.equal(f.writes.length, 1, 'Recovery is proof/publication, not a save replay');
});

test('failed insertion retains reservations through an unknown outcome', async () => {
  const hold = gate(); const f = fixture({ count: 319, hold, failure: 'before' }); const input = request();
  const batch = f.coordinator.saveCacheBatch(input); await started(f);
  assert.throws(() => f.coordinator.withCacheInsertSlot({ key: 'A', liveKeys: f.live.propertyCache.map((x) => x.key) }, () => { throw Error('insert failed'); }), /insert failed/);
  assert.equal(f.coordinator.inspect().reservedSlots, 1);
  hold.release(); await assert.rejects(batch);
  assert.equal(f.coordinator.inspect().reservedSlots, 1);
  await f.coordinator.resumeCacheBatch(input);
  assert.equal(f.coordinator.inspect().reservedSlots, 0);
});

test('untracked overflow holds without partial publication or truncation', async () => {
  const hold = gate(); const f = fixture({ count: 319, hold }); const input = request();
  const batch = f.coordinator.saveCacheBatch(input); await started(f);
  f.live.propertyCache.push({ key: 'bypass', value: 'preserve' });
  hold.release(); await assert.rejects(batch, { code: 'PBK_STATE_PUBLICATION_CONFLICT' });
  assert.equal(f.live.propertyCache.length, 320);
  assert.equal(f.live.propertyCache.some((x) => x.key === 'A'), false);
  assert.equal(f.live.propertyCache.at(-1).key, 'bypass');
  assert.equal(f.coordinator.inspect().reservedSlots, 1);
});

test('an unrelated queued lead save cannot legitimize an untracked cache collision', async () => {
  const hold = gate(); const f = fixture({ hold });
  const batch = f.coordinator.saveCacheBatch(request()); await started(f);
  f.live.propertyCache.push({ key: 'A', value: 'untracked' });
  f.live.leads[0].stage = 'authorized lead edit';
  const pending = f.coordinator.saveLive(); const results = Promise.allSettled([batch, pending]);
  hold.release(); const settled = await results;
  assert.equal(settled[0].status, 'rejected'); assert.equal(settled[0].reason.code, 'PBK_STATE_PUBLICATION_CONFLICT');
  assert.equal(f.coordinator.inspect().ready, false); assert.equal(f.live.propertyCache[0].value, 'untracked');
});

test('caller mutation after admission cannot change a staged batch', async () => {
  const hold = gate(); const f = fixture({ hold });
  const live = f.coordinator.saveLive(); await started(f);
  const input = request(); const batch = f.coordinator.saveCacheBatch(input);
  input.records[0].value = 'mutated later';
  hold.release(); await Promise.all([live, batch]);
  assert.equal(f.read().propertyCache[0].value, 'listing');
});

test('durably unchanged batches make no write and do not advance the anchor', async () => {
  const f = fixture({ noChange: true });
  const result = await f.coordinator.saveCacheBatch(request());
  assert.equal(result.noChange, true);
  assert.equal(f.writes.length, 0);
  assert.equal(f.proofCount(), 1);
  assert.equal(f.coordinator.inspect().phase, 'ready');
});

for (const result of [false, {}, { version: 'not-a-revision' }]) test(`malformed writer acknowledgment ${JSON.stringify(result)} holds the canonical writer`, async () => {
  const coordinator = createStatePersistenceCoordinator({ captureLive: () => ({ serialized: '{"draft":"keep"}' }),
    writeSnapshot: async () => result, readSnapshotProof: async () => ({ outcome: 'not_committed', version: '1' }) });
  coordinator.initialize({ serialized: '{}', version: '1' });
  await assert.rejects(coordinator.saveLive(), { code: 'PBK_STATE_CONFIRMATION_REQUIRED' });
  assert.equal(coordinator.inspect().ready, false);
  await assert.rejects(coordinator.saveLive(), { code: 'PBK_STATE_WRITE_BLOCKED' });
});

test('an untracked overwrite after a recognized cache edit still holds publication', async () => {
  const hold = gate(); const f = fixture({ hold });
  const batch = f.coordinator.saveCacheBatch(request()); await started(f);
  f.coordinator.withCacheInsertSlot({ key: 'A', liveKeys: [], getEntry: () => f.live.propertyCache[0] },
    () => f.live.propertyCache.push({ key: 'A', value: 'recognized manual edit' }));
  f.live.propertyCache[0].value = 'later untracked edit';
  hold.release(); await assert.rejects(batch, { code: 'PBK_STATE_PUBLICATION_CONFLICT' });
  assert.equal(f.live.propertyCache[0].value, 'later untracked edit'); assert.equal(f.coordinator.inspect().ready, false);
});
