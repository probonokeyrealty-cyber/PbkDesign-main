import assert from 'node:assert/strict';
import test from 'node:test';
import { createListingBatchRuntime } from './property-cache-listing-batch-runtime.mjs';
import { createStatePersistenceCoordinator } from './state-persistence-coordinator.mjs';
let runListingBatchClient;
try { ({ runListingBatchClient } = await import('./property-cache-batch-client.mjs')); }
catch (error) { if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error; }
const key = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const listing = (i) => ({ address: `${i} Synthetic St, Beverly Hills, CA 90210`, zip: '90210', propertyType: 'house',
  askingPriceUsd: 1000000 + i, priceBasis: 'asking_price', datasetId: 'sampleDataset',
  capturedAt: '2026-11-30T00:00:00.000Z', sourceLinks: ['https://www.realtor.com/sample'], photoUrls: [], listingFacts: {} });
const plan = (n = 1) => ({ zip: '90210', datasetId: 'sampleDataset', capturedAt: '2026-11-30T00:00:00.000Z',
  records: Array.from({ length: n }, (_, i) => listing(i + 1)) });
function fixture({ initial = [], loseResponse = false, loseWriteAck = false, mutateAfterSecondApply = false, corrupt = null, databaseReady = true } = {}) {
  const live = { propertyCache: structuredClone(initial), lead: 'keep', draft: 'keep' };
  let stored = structuredClone(live); let version = '1'; let writes = 0; let progress = null;
  let coordinator; let lost = false; const requests = []; const progressEvents = [];
  const service = createListingBatchRuntime({ getCoordinator: () => coordinator, getLiveCache: () => live.propertyCache,
    setLiveCache: (cache) => { live.propertyCache = cache; }, readDurableCache: async () => ({ cache: stored.propertyCache, version }),
    normalizeAddressKey: key, now: () => '2026-11-30T01:00:00.000Z', postgresReady: () => databaseReady,
    buildEntry: (params, now) => ({ ...params, key: key(params.address), id: key(params.address), createdAt: params.createdAt || now,
      updatedAt: now, values: { arv: 0, comps: [], mao: 0, targetOffer: 0, repairsMid: 0 } }),
  });
  coordinator = createStatePersistenceCoordinator({ captureLive: () => ({ serialized: JSON.stringify(live) }),
    stageBatch: service.stageBatch, publishBatch: service.publishBatch,
    writeSnapshot: async (candidate) => { writes++; assert.equal(candidate.expectedVersion, version);
      stored = JSON.parse(candidate.serialized); version = String(Number(version) + 1);
      if (loseWriteAck && writes === 1) throw Error('synthetic lost database acknowledgment');
      return { attempts: 1, version }; },
    readSnapshotProof: async (candidate) => ({ version, outcome: JSON.stringify(stored) === candidate.serialized ? 'committed'
      : version === candidate.expectedVersion ? 'not_committed' : 'conflict' }),
  });
  coordinator.initialize({ serialized: JSON.stringify(stored), version });
  async function fetch(url, options = {}) {
    assert.ok(['/health', '/api/property-data'].includes(url), 'No Actor, provider or single-record fallback');
    const body = options.body ? JSON.parse(options.body) : null; requests.push(body || { health: true });
    let result;
    if (url === '/health') result = { status: 200, body: { features: { stateBackend: 'postgres',
      postgresHealth: { ready: databaseReady, status: databaseReady ? 'up' : 'down' }, propertyCacheListingBatch: service.capability() } } };
    else {
      if (body.mode === 'apify-listing-batch-v1') {
        assert.equal(progress?.pending?.operationId, body.operationId, 'Identity must be saved before dispatch');
        assert.equal(progress.pending.requestHash, body.requestHash);
      }
      result = await service.handle(body, { operatorAuthenticated: true });
      if (mutateAfterSecondApply && body.mode === 'apify-listing-batch-v1' && writes === 2) {
        live.propertyCache[0].data.askingPriceUsd = 777777;
        await coordinator.saveLive();
      }
      if (loseResponse && !lost && body.mode === 'apify-listing-batch-v1') { lost = true; throw Error('synthetic lost HTTP response'); }
    }
    if (corrupt) result = corrupt(result, body);
    return new Response(typeof result.body === 'string' ? result.body : JSON.stringify(result.body), { status: result.status });
  }
  const options = { fetch, loadProgress: async () => structuredClone(progress), saveProgress: async (next) => {
    progress = structuredClone(next); progressEvents.push(progress);
    assert.doesNotMatch(JSON.stringify(next), /Synthetic St|askingPriceUsd|keep/);
  } };
  return { options, requests, progressEvents, coordinator, writes: () => writes, stored: () => structuredClone(stored),
    progress: () => structuredClone(progress) };
}

test('192 synthetic listings require eight changed-batch saves and preserve all sentinels', async () => {
  assert.equal(typeof runListingBatchClient, 'function'); const f = fixture();
  const result = await runListingBatchClient({ plan: plan(192), ...f.options });
  assert.equal(f.writes(), 8); assert.equal(result.counts.confirmedPresent, 192);
  assert.equal(result.counts.unresolved, 0); assert.equal(f.stored().lead, 'keep'); assert.equal(f.stored().draft, 'keep');
  assert.equal(result.saveRequests, 8); assert.equal(f.progress().status, 'complete');
});

test('protected entries and capacity skips account for every input without eviction', async () => {
  const initial = Array.from({ length: 320 }, (_, i) => ({ address: `${i + 100} Existing St`, source: 'manual' }));
  initial[0].address = listing(1).address;
  const f = fixture({ initial }); const result = await runListingBatchClient({ plan: plan(2), ...f.options });
  assert.deepEqual(result.counts, { confirmedPresent: 0, skippedExisting: 1, skippedCapacity: 1, unresolved: 0 });
  assert.equal(f.writes(), 0); assert.deepEqual(f.stored().propertyCache, initial);
});

test('lost response stops once; a new process proves durable listings instead of replaying the old POST', async () => {
  const f = fixture({ loseResponse: true });
  await assert.rejects(runListingBatchClient({ plan: plan(26), ...f.options }), /unconfirmed|response/i);
  assert.equal(f.writes(), 1); assert.equal(f.progress().status, 'unconfirmed');
  assert.equal(f.progress().counts.unresolved, 26, 'Unconfirmed and unprocessed candidates remain explicitly unresolved');
  const oldId = f.progress().pending.operationId;
  const result = await runListingBatchClient({ plan: plan(26), ...f.options, resumeHeld: true });
  assert.equal(result.counts.confirmedPresent, 26); assert.equal(f.writes(), 2);
  assert.equal(f.requests.filter((r) => r.operationId === oldId && r.mode === 'apify-listing-batch-v1').length, 1);
});

test('an already confirmed dataset is re-proven without a write or historical applied attribution', async () => {
  const f = fixture(); await runListingBatchClient({ plan: plan(), ...f.options });
  const result = await runListingBatchClient({ plan: plan(), ...f.options });
  assert.equal(f.writes(), 1); assert.equal(result.saveRequests, 0); assert.equal(result.counts.confirmedPresent, 1);
  assert.equal(Object.hasOwn(result, 'applied'), false);
});

test('final read-only reconciliation catches an earlier verified listing changed during later batches', async () => {
  const f = fixture({ mutateAfterSecondApply: true });
  await assert.rejects(runListingBatchClient({ plan: plan(26), ...f.options }), /unconfirmed|reconciliation/i);
  assert.equal(f.progress().status, 'unconfirmed'); assert.equal(f.progress().counts.unresolved, 1);
  assert.equal(f.stored().propertyCache[0].data.askingPriceUsd, 777777);
  assert.equal(f.writes(), 3, 'Two batch saves plus the authorized intervening save; no overwrite/replay');
});

for (const [name, change] of [
  ['confirmed-but-absent', (receipt) => ({ ...receipt, counts: { ...receipt.counts, confirmedPresent: 1, unresolved: 0 },
    results: receipt.results.map((x) => ({ ...x, outcome: 'confirmedPresent', reason: 'identical' })) })],
  ['invalid reason', (receipt) => ({ ...receipt, results: receipt.results.map((x) => ({ ...x, reason: 'invented' })) })],
  ['proof declared a save', (receipt) => ({ ...receipt, saveRequests: 1 })],
]) test(`contradictory receipt ${name} fails before applying or completing`, async () => {
  const f = fixture({ corrupt: (r, body) => body?.mode === 'apify-listing-batch-proof-v1' ? { ...r, body: change(r.body) } : r });
  await assert.rejects(runListingBatchClient({ plan: plan(), ...f.options })); assert.equal(f.writes(), 0);
  assert.notEqual(f.progress()?.status, 'complete');
});

test('explicit matching resume proves and releases a held cache operation without another write', async () => {
  const f = fixture({ loseWriteAck: true });
  await assert.rejects(runListingBatchClient({ plan: plan(), ...f.options }));
  assert.equal(f.coordinator.inspect().ready, false); assert.equal(f.writes(), 1);
  await runListingBatchClient({ plan: plan(), ...f.options, resumeHeld: true });
  assert.equal(f.writes(), 1); assert.equal(f.coordinator.inspect().ready, true);
  assert.ok(f.requests.some((r) => r.mode === 'apify-listing-batch-resume-v1'));
});

test('resume cannot release a held ordinary snapshot or mismatched operation', async () => {
  const ordinary = fixture({ loseWriteAck: true }); await assert.rejects(ordinary.coordinator.saveLive());
  await assert.rejects(runListingBatchClient({ plan: plan(), ...ordinary.options, resumeHeld: true }));
  assert.equal(ordinary.requests.filter((r) => r.mode).length, 0);
  const mismatch = fixture({ loseWriteAck: true });
  await assert.rejects(runListingBatchClient({ plan: plan(), ...mismatch.options }));
  const stored = mismatch.progress(); stored.pending.requestHash = 'f'.repeat(64);
  await assert.rejects(runListingBatchClient({ plan: plan(), ...mismatch.options, resumeHeld: true,
    loadProgress: async () => stored }));
  assert.equal(mismatch.writes(), 1); assert.equal(mismatch.coordinator.inspect().ready, false);
});

test('proof cannot claim a capacity skip without an apply planning decision', async () => {
  const f = fixture({ corrupt: (r, body) => body?.mode === 'apify-listing-batch-proof-v1'
    ? { ...r, body: { ...r.body, counts: { ...r.body.counts, skippedCapacity: 1, unresolved: 0 },
      results: r.body.results.map((x) => ({ ...x, outcome: 'skippedCapacity' })) } } : r });
  await assert.rejects(runListingBatchClient({ plan: plan(), ...f.options })); assert.equal(f.writes(), 0);
});

for (const [name, corrupt] of [
  ['wrong capability', (r, body) => body ? r : { ...r, body: { features: {} } }],
  ['wrong protocol', (r, body) => body ? { ...r, body: { ...r.body, protocol: 'wrong' } } : r],
  ['wrong hash', (r, body) => body ? { ...r, body: { ...r.body, requestHash: 'a'.repeat(64) } } : r],
  ['wrong dataset', (r, body) => body ? { ...r, body: { ...r.body, datasetId: 'wrong' } } : r],
  ['inconsistent counts', (r, body) => body ? { ...r, body: { ...r.body, counts: { ...r.body.counts, unresolved: 99 } } } : r],
  ['unconfirmed proof', (r, body) => body ? { ...r, body: { ...r.body, durability: 'unconfirmed' } } : r],
  ['malformed JSON', (r, body) => body ? { status: 200, body: '{bad json' } : r],
  ['HTTP 500', (r, body) => body ? { status: 500, body: {} } : r],
]) test(`${name} stops before application without fallback`, async () => {
  const f = fixture({ corrupt }); await assert.rejects(runListingBatchClient({ plan: plan(), ...f.options }));
  assert.equal(f.writes(), 0); assert.equal(f.requests.filter((r) => r.mode === 'apify-listing-batch-v1').length, 0);
});

test('database health failure prevents any proof/apply', async () => {
  const f = fixture({ databaseReady: false }); await assert.rejects(runListingBatchClient({ plan: plan(), ...f.options }));
  assert.equal(f.requests.length, 1); assert.equal(f.writes(), 0);
});

test('failed progress persistence prevents dispatch of an unrecorded operation', async () => {
  const f = fixture(); await assert.rejects(runListingBatchClient({ plan: plan(), ...f.options,
    saveProgress: async () => { throw Error('synthetic disk full'); } }));
  assert.equal(f.writes(), 0);
});

test('duplicate addresses across batch boundaries are rejected before network', async () => {
  const f = fixture(); const p = plan(26); p.records[25] = p.records[0];
  await assert.rejects(runListingBatchClient({ plan: p, ...f.options })); assert.equal(f.requests.length, 0);
});
