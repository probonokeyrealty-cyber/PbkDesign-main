import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
let runApifyPropertyCacheRefresh;
try { ({ runApifyPropertyCacheRefresh } = await import('./refresh-apify-property-cache.mjs')); }
catch (error) { if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error; }
const attemptedAt = '2026-11-29T00:00:00.000Z';
async function fixture(t, { ready = true, rows = 3, itemCount = rows, failBatch = false, mode = '--resume' } = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'pbk-refresh-offline-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const local = path.join(root, '.pbk-local'); await mkdir(local);
  const statusPath = path.join(local, 'apify-90210-refresh.json');
  const previous = { status: 'failed', runId: 'sampleRun', attemptedAt, unrelated: 'preserve' };
  await writeFile(statusPath, JSON.stringify(previous));
  await writeFile(path.join(local, 'preserve.json'), 'preserve');
  const calls = []; let connects = 0;
  const options = { args: [mode], root, operatorConfigured: true, now: () => new Date('2026-12-10T00:00:00Z'),
    transport: async (url) => {
      assert.equal(url, '/health');
      return Response.json({ features: { stateBackend: 'postgres', postgresHealth: { ready: true, status: 'up' },
        propertyCacheListingBatch: { protocol: 'apify-listing-batch-v1', maxRecords: 25, maxBytes: 262144, ready,
          blockedReason: ready ? '' : 'state_writer_unconfirmed' } } });
    },
    connect: async () => { connects++; return { close() {}, call: async (tool, input) => {
      calls.push({ tool, input });
      if (tool === 'get-dataset-items') return { items: Array.from({ length: rows }, (_, i) => ({
        'address.zip': '90210', offerType: 'sale', 'source.provider': ['realtor', 'zillow', 'redfin'][i % 3] })) };
      assert.ok(['call-actor', 'get-actor-run'].includes(tool));
      return { runId: 'sampleRun', actorName: 'tri_angle/real-estate-aggregator', status: 'SUCCEEDED',
        finishedAt: '2026-11-30T00:00:00.000Z', storages: { datasets: { default: { id: 'sampleDataset', itemCount } } } };
    } }; },
    normalize: async ({ exportPath, normalizedPath }) => {
      assert.equal(JSON.parse(await readFile(exportPath, 'utf8')).length, rows);
      const plan = { zip: '90210', datasetId: 'sampleDataset', capturedAt: '2026-11-30T00:00:00.000Z', records: [{}] };
      await writeFile(normalizedPath, JSON.stringify(plan));
      return { summary: { candidates: 1, applied: 0, unchanged: 0 }, plan };
    },
    runBatches: async ({ plan, saveProgress, loadProgress }) => {
      assert.equal(plan.datasetId, 'sampleDataset'); assert.equal(await loadProgress(), null);
      await saveProgress({ protocol: 'apify-listing-batch-v1', status: 'unconfirmed', pending: { operationId: 'synthetic', requestHash: 'hash' } });
      if (failBatch) throw Error('synthetic unconfirmed batch');
      return { counts: { confirmedPresent: 1, skippedExisting: 0, skippedCapacity: 0, unresolved: 0 }, saveRequests: 1 };
    }, log() {},
  };
  return { root, options, calls, connects: () => connects, status: async () => JSON.parse(await readFile(statusPath, 'utf8')),
    previous, local };
}

test('unready canonical writer blocks refresh before OAuth, reservation or billable Actor', async (t) => {
  assert.equal(typeof runApifyPropertyCacheRefresh, 'function');
  const f = await fixture(t, { ready: false, mode: '--refresh' });
  await assert.rejects(runApifyPropertyCacheRefresh(f.options), /not ready|capability/i);
  assert.equal(f.connects(), 0); assert.deepEqual(await f.status(), f.previous); assert.deepEqual(f.calls, []);
});

test('resume reads only the saved run/dataset and retains the original reservation timestamp', async (t) => {
  const f = await fixture(t); const result = await runApifyPropertyCacheRefresh(f.options);
  assert.deepEqual(f.calls.map((c) => c.tool), ['get-actor-run', 'get-dataset-items']);
  assert.equal(f.calls[0].input.runId, 'sampleRun'); assert.equal((await f.status()).attemptedAt, attemptedAt);
  assert.equal((await f.status()).runId, 'sampleRun'); assert.equal(result.status, 'complete');
  assert.equal(Object.hasOwn(result, 'applied'), false);
  assert.equal(await readFile(path.join(f.local, 'preserve.json'), 'utf8'), 'preserve');
});

for (const [name, config] of [['empty', { rows: 0 }], ['incomplete', { rows: 2, itemCount: 3 }], ['missing provider', { rows: 2 }],
  ['unconfirmed apply', { failBatch: true }]]) test(`${name} preserves saved run, timestamp and failed state without Actor retry`, async (t) => {
  const f = await fixture(t, config); await assert.rejects(runApifyPropertyCacheRefresh(f.options));
  const saved = await f.status(); assert.equal(saved.runId, 'sampleRun'); assert.equal(saved.attemptedAt, attemptedAt);
  assert.equal(saved.status, 'failed'); assert.equal(f.calls.some((c) => c.tool === 'call-actor'), false);
  if (config.failBatch) assert.equal(saved.batchProgress.pending.operationId, 'synthetic');
});

test('a synthetic refresh preserves one-Actor charge guard and all-provider validation', async (t) => {
  const f = await fixture(t, { mode: '--refresh' }); await runApifyPropertyCacheRefresh(f.options);
  assert.equal(f.calls.filter((c) => c.tool === 'call-actor').length, 1);
  const input = f.calls[0].input; assert.equal(input.callOptions.maxTotalChargeUsd, 1);
  assert.equal(input.callOptions.timeout, 180); assert.equal(input.input.location, '90210');
  assert.deepEqual(input.input.providers, ['realtor', 'zillow', 'redfin']);
});

test('same-dataset detail backfill stays outside the batch protocol and makes no requests', async (t) => {
  const f = await fixture(t, { mode: '--backfill-listing-details' });
  await assert.rejects(runApifyPropertyCacheRefresh(f.options), /backfill/i); assert.equal(f.connects(), 0);
});
