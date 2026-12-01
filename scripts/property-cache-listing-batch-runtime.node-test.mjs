import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { createStatePersistenceCoordinator } from './state-persistence-coordinator.mjs';
import { fingerprintCacheEntry, hashListingBatchRequest } from './property-cache-listing-batch.mjs';
let createListingBatchRuntime;
try { ({ createListingBatchRuntime } = await import('./property-cache-listing-batch-runtime.mjs')); }
catch (error) { if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error; }
const normalizeAddressKey = (x) => x.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const record = (n = 1) => ({ address: `${n} Sample St, Beverly Hills, CA 90210`, zip: '90210', propertyType: 'house',
  askingPriceUsd: 1000000, priceBasis: 'asking_price', datasetId: 'syntheticDataset', capturedAt: '2026-11-30T22:00:00.000Z',
  sourceLinks: ['https://www.realtor.com/sample'], listingFacts: {}, photoUrls: [] });

function fixture({ unhealthy = false, loseResponse = false, initial = [] } = {}) {
  assert.equal(typeof createListingBatchRuntime, 'function');
  const live = { propertyCache: structuredClone(initial), lead: { id: 'synthetic', stage: 'preserve' }, draft: 'preserve draft', approvalGate: true };
  let stored = structuredClone(live); let version = '1'; let reads = 0; let writes = 0; let coordinator;
  const runtime = createListingBatchRuntime({
    getCoordinator: () => coordinator, getLiveCache: () => live.propertyCache,
    setLiveCache: (cache) => { live.propertyCache = cache; }, normalizeAddressKey,
    buildEntry: (params, now) => ({ id: `property-cache-${normalizeAddressKey(params.address)}`, key: normalizeAddressKey(params.address),
      ...params, createdAt: params.createdAt || now, updatedAt: now, expiresAt: '2026-12-30T23:00:00Z',
      values: { arv: 0, mao: 0, repairsMid: 0, targetOffer: 0, comps: [] } }),
    readDurableCache: async () => { reads++; return { version, cache: structuredClone(stored.propertyCache) }; },
    postgresReady: () => !unhealthy, now: () => '2026-11-30T23:00:00.000Z', capacity: 320,
  });
  coordinator = createStatePersistenceCoordinator({
    captureLive: () => ({ serialized: JSON.stringify(live), rexLeadImports: [] }),
    stageBatch: runtime.stageBatch, publishBatch: runtime.publishBatch,
    writeSnapshot: async (candidate) => {
      assert.equal(candidate.expectedVersion, version); writes++;
      stored = JSON.parse(candidate.serialized); version = String(Number(version) + 1);
      if (loseResponse) throw Error('synthetic lost acknowledgment');
      return { attempts: 1, version };
    },
    readSnapshotProof: async (candidate) => {
      reads++;
      return { outcome: JSON.stringify(stored) === candidate.serialized ? 'committed'
        : version === candidate.expectedVersion ? 'not_committed' : 'conflict', version };
    },
  });
  coordinator.initialize({ serialized: JSON.stringify(stored), version });
  return { runtime, coordinator, live, read: () => structuredClone(stored), reads: () => reads, writes: () => writes,
    external() { stored.lead.stage = 'external newer'; version = String(Number(version) + 1); } };
}
function input(records = [record()]) {
  const request = { mode: 'apify-listing-batch-v1', zip: '90210', datasetId: 'syntheticDataset', capturedAt: '2026-11-30T22:00:00.000Z', records,
    baseEntryHashes: Object.fromEntries(records.map((r) => [normalizeAddressKey(r.address), null])) };
  request.requestHash = hashListingBatchRequest(request);
  request.operationId = `${request.requestHash}.${randomUUID()}`;
  return request;
}

for (const mode of ['apify-listing-batch-v1', 'apify-listing-batch-proof-v1', 'apify-listing-batch-resume-v1']) {
  test(`operator authentication is required before any ${mode} database access`, async () => {
    const f = fixture(); const result = await f.runtime.handle({ ...input(), mode }, { operatorAuthenticated: false });
    assert.equal(result.status, 403); assert.equal(f.reads(), 0); assert.equal(f.writes(), 0);
  });
}

test('a valid 25-record batch saves once, returns compact proof and leaves lead/draft/gates intact', async () => {
  const f = fixture(); const request = input(Array.from({ length: 25 }, (_, i) => record(i + 1)));
  const result = await f.runtime.handle(request, { operatorAuthenticated: true });
  assert.equal(result.status, 200); assert.equal(result.body.durability, 'confirmed');
  assert.equal(result.body.counts.confirmedPresent, 25); assert.equal(f.writes(), 1);
  assert.equal(f.read().draft, 'preserve draft'); assert.equal(f.read().lead.stage, 'preserve'); assert.equal(f.read().approvalGate, true);
  assert.equal(Object.hasOwn(result.body, 'state'), false);
  assert.equal(result.body.operationId, request.operationId);
});

test('a forged semantic hash is rejected before database or state mutation', async () => {
  const f = fixture(); const request = input(); request.records[0].askingPriceUsd = 1;
  const result = await f.runtime.handle(request, { operatorAuthenticated: true });
  assert.equal(result.status, 400); assert.equal(f.reads(), 0); assert.equal(f.writes(), 0);
});

test('binding the hash into operation identity rejects conflicting reuse even after restart', async () => {
  const f = fixture(); const request = input();
  request.operationId = `${'a'.repeat(64)}.${randomUUID()}`;
  const result = await f.runtime.handle(request, { operatorAuthenticated: true });
  assert.equal(result.status, 400); assert.equal(f.reads(), 0);
});

test('read-only proof returns fresh entry hashes without a canonical write', async () => {
  const f = fixture(); const request = input();
  const result = await f.runtime.handle({ ...request, mode: 'apify-listing-batch-proof-v1' }, { operatorAuthenticated: true });
  assert.equal(result.status, 200); assert.equal(result.body.counts.unresolved, 1);
  assert.equal(result.body.observedEntryHashes[normalizeAddressKey(record().address)], null);
  assert.equal(f.writes(), 0); assert.deepEqual(f.live.propertyCache, []);
});

test('lost acknowledgment retains detached data until explicit matching recovery', async () => {
  const f = fixture({ loseResponse: true }); const request = input();
  const failed = await f.runtime.handle(request, { operatorAuthenticated: true });
  assert.equal(failed.status, 503); assert.deepEqual(f.live.propertyCache, []);
  const proof = await f.runtime.handle({ mode: 'apify-listing-batch-proof-v1', operationId: request.operationId, requestHash: request.requestHash }, { operatorAuthenticated: true });
  assert.equal(proof.body.outcome, 'committed'); assert.deepEqual(f.live.propertyCache, []);
  assert.equal(f.runtime.capability().ready, false);
  const resumed = await f.runtime.handle({ mode: 'apify-listing-batch-resume-v1', operationId: request.operationId, requestHash: request.requestHash }, { operatorAuthenticated: true });
  assert.equal(resumed.status, 200); assert.equal(f.writes(), 1);
  assert.equal(f.live.propertyCache.length, 1); assert.equal(f.runtime.capability().ready, true);
});

test('held proof rejects a different request hash before reading durable state', async () => {
  const f = fixture({ loseResponse: true }); const request = input();
  await f.runtime.handle(request, { operatorAuthenticated: true });
  const reads = f.reads();
  const result = await f.runtime.handle({ mode: 'apify-listing-batch-proof-v1', operationId: request.operationId,
    requestHash: '0'.repeat(64) }, { operatorAuthenticated: true });
  assert.equal(result.status, 409); assert.equal(f.reads(), reads);
  assert.equal(f.runtime.capability().ready, false);
});

test('unhealthy database or externally advanced revision stops application', async () => {
  const down = fixture({ unhealthy: true });
  assert.equal((await down.runtime.handle(input(), { operatorAuthenticated: true })).status, 503);
  assert.equal(down.writes(), 0);
  const conflict = fixture(); conflict.external();
  assert.equal((await conflict.runtime.handle(input(), { operatorAuthenticated: true })).status, 409);
  assert.equal(conflict.writes(), 0); assert.equal(conflict.read().lead.stage, 'external newer');
  assert.equal(conflict.runtime.capability().ready, false, 'A known stale writer cannot authorize another Actor reservation');
  assert.equal(conflict.coordinator.inspect().ready, false);
  assert.equal(conflict.coordinator.inspect().version, '1', 'Never adopt the external revision');
});

test('normal newest-first hydration order does not conflict with the same durable cache entries', async () => {
  const old = { key: normalizeAddressKey(record(99).address), address: record(99).address, source: 'manual', data: {} };
  const f = fixture({ initial: [old] });
  assert.equal((await f.runtime.handle(input(), { operatorAuthenticated: true })).status, 200);
  f.live.propertyCache.reverse();
  const result = await f.runtime.handle(input([record(2)]), { operatorAuthenticated: true });
  assert.equal(result.status, 200); assert.equal(f.live.propertyCache.length, 3);
  assert.deepEqual(f.live.propertyCache.find((x) => x.key === old.key), old);
});

test('identical durable listings are confirmed without refreshing or writing again', async () => {
  const f = fixture(); const request = input(); await f.runtime.handle(request, { operatorAuthenticated: true });
  const stored = f.read().propertyCache[0];
  const repeated = input(); repeated.baseEntryHashes[stored.key] = fingerprintCacheEntry(stored);
  repeated.requestHash = hashListingBatchRequest(repeated); repeated.operationId = `${repeated.requestHash}.${randomUUID()}`;
  const result = await f.runtime.handle(repeated, { operatorAuthenticated: true });
  assert.equal(result.status, 200); assert.equal(result.body.counts.confirmedPresent, 1);
  assert.equal(f.writes(), 1); assert.deepEqual(f.read().propertyCache[0], stored);
});
