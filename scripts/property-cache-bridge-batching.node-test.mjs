import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { createStatePersistenceCoordinator } from './state-persistence-coordinator.mjs';
import { writePostgresStateSnapshot, readPostgresSnapshotProof } from './postgres-state-snapshot.mjs';
import { PGlite } from '@electric-sql/pglite';
import { createListingBatchRuntime } from './property-cache-listing-batch-runtime.mjs';
import { runListingBatchClient } from './property-cache-batch-client.mjs';
import { normalizeListingAddressKey } from './property-cache-listing-batch.mjs';

// Extract production seams without evaluating the bridge's startup or environment loader.
const source = readFileSync(new URL('./openclaw-local-server.mjs', import.meta.url), 'utf8');
const ast = ts.createSourceFile('bridge.mjs', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const functions = new Map(ast.statements.filter(ts.isFunctionDeclaration).map((node) => [node.name.text, node.getText(ast)]));
function context(extra, names) {
  const ctx = vm.createContext({ Buffer, Date, console: { warn() {} }, ...extra });
  for (const name of names) { assert.ok(functions.has(name), name); vm.runInContext(functions.get(name), ctx); }
  return ctx;
}
const key = (value) => value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

test('bootstrap binds the loaded JSON and xmin from the same database row', async () => {
  const data = { leads: [{ id: 'sample' }], draft: 'preserve' }; let initialized;
  const ctx = context({ getPgPool: () => ({ query: async (sql) => {
    assert.match(sql, /SELECT data, xmin::text AS version/); return { rows: [{ data, version: '42' }] };
  } }), initializeStatePersistenceBaseline: (...args) => { initialized = args; }, markPostgresHealth() {},
  isoNow: () => 'synthetic', lastStateDbLoad: {}, runtimeStateProvenance: {}, stateDbLoadWarned: false }, ['loadStateFromDb']);
  assert.equal(await ctx.loadStateFromDb(), data);
  assert.deepEqual(initialized, [data, '42']); assert.equal(ctx.lastStateDbLoad.ok, true);
});

test('single-record construction still delegates analysis and preserves createdAt', () => {
  const values = { arv: 25, comps: ['existing-analysis'] };
  const live = { propertyCache: [] };
  const ctx = context({ state: live, normalizeAddressKey: key, isoNow: () => '2026-11-30T00:00:00Z',
    getPropertyAnalysisValues: () => values, PROPERTY_CACHE_TTL_MS: 86400000,
    controlledExecution: { getStore: () => undefined }, stateDbWriteQueue: null,
    sortNewest: (x) => x, LIMITS: { propertyCache: 320 } }, ['buildPropertyCacheEntry', 'upsertPropertyCacheEntry']);
  const entry = ctx.upsertPropertyCacheEntry({ address: 'Sample', data: { arv: 25 }, createdAt: 'original' });
  assert.equal(entry.values, values); assert.equal(entry.createdAt, 'original');
  assert.equal(entry.expiresAt, '2026-12-01T00:00:00.000Z'); assert.equal(live.propertyCache.length, 1);
});

test('single-record admission rejects a distinct key before any eviction while a slot is reserved', () => {
  const live = { propertyCache: Array.from({ length: 319 }, (_, i) => ({ key: `old-${i}`, address: `old-${i}` })) };
  const original = JSON.stringify(live);
  const ctx = context({ state: live, normalizeAddressKey: key, isoNow: () => '2026-11-30T00:00:00Z',
    getPropertyAnalysisValues: () => ({ arv: 0, comps: [] }), PROPERTY_CACHE_TTL_MS: 86400000,
    controlledExecution: { getStore: () => undefined }, stateDbWriteQueue: {
      inspect: () => ({ batchAdmitted: true }), withCacheInsertSlot: () => {
        throw Object.assign(Error('reserved'), { code: 'PBK_PROPERTY_CACHE_CAPACITY_RESERVED' });
      },
    }, sortNewest: (x) => x, LIMITS: { propertyCache: 320 } }, ['buildPropertyCacheEntry', 'upsertPropertyCacheEntry']);
  assert.throws(() => ctx.upsertPropertyCacheEntry({ address: 'manual B' }), { code: 'PBK_PROPERTY_CACHE_CAPACITY_RESERVED' });
  assert.equal(JSON.stringify(live), original);
});

test('controlled persistence uses only its isolated baseline and cannot fall through to hosted state', async () => {
  let scope; let writes = 0;
  const ctx = context({ createStatePersistenceCoordinator, writePostgresStateSnapshot, readPostgresSnapshotProof,
    controlledExecution: { getStore: () => scope }, stateDbWriteQueue: null, postgresJsonStringify: JSON.stringify,
    LIMITS: { propertyCache: 320 }, getPostgresOperationTimeoutMs: () => 15000, sleep: async () => {},
    writeStateToDb: () => assert.fail('hosted writer used'), getPgPool: () => assert.fail('hosted pool used'),
    getPropertyCacheListingRuntime: () => assert.fail('agent gained batching') },
  ['createBridgeStatePersistenceCoordinator', 'getStatePersistenceCoordinator']);
  scope = { state: { draft: 'isolated' } };
  assert.throws(() => ctx.getStatePersistenceCoordinator(), { code: 'PBK_STATE_WRITE_BLOCKED' });
  const pool = { query: async (sql, params) => { writes++; assert.equal(params[1], '8');
    assert.equal(JSON.parse(params[0]).draft, 'isolated'); return { rowCount: 1, rows: [{ version: '9' }] }; } };
  scope.persistenceCoordinator = ctx.createBridgeStatePersistenceCoordinator(() => scope.state, pool);
  scope.persistenceCoordinator.initialize({ serialized: '{}', version: '8' });
  await scope.persistenceCoordinator.saveLive(); assert.equal(writes, 1);
  assert.equal(ctx.stateDbWriteQueue, null);
});

test('controlled persistState retains the caller state locator without touching the hosted locator', async () => {
  const scope = { state: { draft: 'old fixture' } }; const next = { draft: 'new fixture' };
  const hosted = { draft: 'hosted preserve' };
  const ctx = context({ IS_HOSTED: true, DATABASE_URL: 'isolated', statePersistenceLive: hosted,
    controlledExecution: { getStore: () => scope }, getStatePersistenceCoordinator: () => ({ saveLive: async () => {
      assert.equal(scope.persistenceLive, next);
    } }) }, ['persistState']);
  await ctx.persistState(next); assert.equal(ctx.statePersistenceLive, hosted);
});

test('the batch HTTP branch requires the exact direct operator bearer and stays outside agent tools', async () => {
  const start = source.indexOf("      if (typeof body.mode === 'string' && body.mode.startsWith('apify-listing-batch'))");
  const end = source.indexOf('      const result = await toolHandlers.cachePropertyData', start);
  assert.ok(start > 0 && end > start);
  let admitted = 0;
  const ctx = context({ BRIDGE_API_KEY: 'synthetic-operator', getPropertyCacheListingRuntime: () => ({ handle: async (_, options) => {
    if (options.operatorAuthenticated) admitted++;
    return { status: options.operatorAuthenticated ? 200 : 403, body: {} };
  } }), json: (_, status) => status }, []);
  const handle = vm.runInContext(`(async function(request, response, body) { ${source.slice(start, end)} })`, ctx);
  for (const authorization of ['', 'Bearer team-session', 'Bearer synthetic-operator']) {
    await handle({ headers: { authorization } }, { setHeader() {} }, { mode: 'apify-listing-batch-v1' });
  }
  assert.equal(admitted, 1);
  assert.doesNotMatch(source.slice(source.indexOf('const toolHandlers ='), source.indexOf('const toolHandlers =') + 250000), /apify-listing-batch/);
});

test('Docker packaging includes every new bridge persistence import without building an image', () => {
  const docker = readFileSync(new URL('../Dockerfile.openclaw', import.meta.url), 'utf8');
  for (const name of ['state-persistence-coordinator.mjs', 'property-cache-listing-batch.mjs', 'property-cache-listing-batch-runtime.mjs']) {
    assert.ok(docker.split(/\r?\n/).some((line) => line.startsWith('COPY ') && line.includes(`scripts/${name}`)), name);
  }
});

test('actual bridge entry construction and PostgreSQL snapshot writer confirm one detached 25-record batch', async (t) => {
  const db = new PGlite(); t.after(() => db.close());
  await db.exec('CREATE TABLE bridge_state(id text PRIMARY KEY,data jsonb NOT NULL,updated_at timestamptz NOT NULL)');
  const live = { propertyCache: [], leads: [{ id: 'sample', stage: 'preserve' }], draft: 'preserve', approvalGate: true,
    rexLeadImportEvents: [{ id: 'do-not-replay' }] };
  const pool = { query: async (sql, values) => { const result = await db.query(sql, values); return { ...result, rowCount: result.affectedRows }; } };
  const initial = await writePostgresStateSnapshot(pool, { serialized: JSON.stringify(live), expectedVersion: null }, { maxAttempts: 1 });
  let saves = 0; let coordinator;
  const ctx = context({ normalizeListingAddressKey, PROPERTY_CACHE_TTL_MS: 86400000,
    toMoneyNumber: (x, fallback) => Number(x) || fallback, toNumber: (x, fallback) => Number(x) || fallback },
  ['normalizeAddressKey', 'firstMoneyValue', 'normalizeComparablePrices', 'getPropertyAnalysisValues', 'buildPropertyCacheEntry']);
  const runtime = createListingBatchRuntime({ getCoordinator: () => coordinator, getLiveCache: () => live.propertyCache,
    setLiveCache: (cache) => { live.propertyCache = cache; }, normalizeAddressKey: ctx.normalizeAddressKey,
    buildEntry: ctx.buildPropertyCacheEntry, postgresReady: () => true, now: () => '2026-11-30T01:00:00.000Z',
    readDurableCache: async () => (await pool.query("SELECT data->'propertyCache' AS cache,xmin::text AS version FROM bridge_state")).rows[0] });
  coordinator = createStatePersistenceCoordinator({ captureLive: () => ({ serialized: JSON.stringify(live) }),
    stageBatch: runtime.stageBatch, publishBatch: runtime.publishBatch,
    writeSnapshot: async (candidate) => { saves++; assert.deepEqual(candidate.rexLeadImports, []);
      return writePostgresStateSnapshot(pool, candidate, { maxAttempts: 1 }); },
    readSnapshotProof: (candidate) => readPostgresSnapshotProof(pool, candidate) });
  coordinator.initialize({ serialized: JSON.stringify(live), version: initial.version });
  const plan = { zip: '90210', datasetId: 'sampleDataset', capturedAt: '2026-11-30T00:00:00.000Z',
    records: Array.from({ length: 25 }, (_, i) => ({ address: `${i + 1} Sample St, Beverly Hills, CA 90210`, zip: '90210',
      datasetId: 'sampleDataset', capturedAt: '2026-11-30T00:00:00.000Z', propertyType: 'house', askingPriceUsd: 1000000,
      priceBasis: 'asking_price', sourceLinks: ['https://www.realtor.com/sample'], listingFacts: {}, photoUrls: [] })) };
  await runListingBatchClient({ plan, loadProgress: async () => null, saveProgress: async () => {}, fetch: async (url, options) => {
    if (url === '/health') return Response.json({ features: { stateBackend: 'postgres', postgresHealth: { ready: true, status: 'up' },
      propertyCacheListingBatch: runtime.capability() } });
    const result = await runtime.handle(JSON.parse(options.body), { operatorAuthenticated: true });
    return Response.json(result.body, { status: result.status });
  } });
  assert.equal(saves, 1);
  const stored = (await pool.query('SELECT data FROM bridge_state')).rows[0].data;
  assert.deepEqual(stored.leads, live.leads); assert.equal(stored.draft, 'preserve'); assert.equal(stored.approvalGate, true);
  assert.deepEqual(stored.rexLeadImportEvents, [{ id: 'do-not-replay' }]); assert.equal(stored.propertyCache.length, 25);
  assert.ok(stored.propertyCache.every((x) => x.values.arv === 0 && x.values.comps.length === 0 && x.status === 'listing-only'));
});
