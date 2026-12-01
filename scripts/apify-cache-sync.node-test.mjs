import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const exec = promisify(execFile);
const script = fileURLToPath(new URL('./sync-apify-property-cache.ps1', import.meta.url));

async function runSync(snapshot, verify, options = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'pbk-apify-sync-test-'));
  const requests = [];
  const server = createServer(async (request, response) => {
    requests.push(`${request.method} ${request.url}`);
    response.setHeader('Content-Type', 'application/json');
    if (request.method === 'GET' && request.url === '/health') {
      response.end(JSON.stringify({ features: {
        stateBackend: 'postgres', postgresHealth: { ready: options.databaseReady !== false, status: options.databaseReady === false ? 'down' : 'up' },
      } }));
    } else if (request.method === 'GET' && request.url === '/state') {
      response.end(JSON.stringify(snapshot));
    } else if (request.method === 'POST' && request.url === '/api/property-data') {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString());
      if (options.writeStatus) {
        response.statusCode = options.writeStatus;
        response.end('{}');
        return;
      }
      response.end(JSON.stringify({
        ok: true, propertyData: { data: body.data, values: { arv: 0, comps: [] } },
        state: { calculators: { maoRBP: 1, maoRbp: 2 } },
      }));
    } else {
      response.statusCode = 500;
      response.end('{}');
    }
  });
  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const dataset = path.join(dir, 'listings.json');
    await writeFile(dataset, JSON.stringify(['1 Sample St', '2 Sample St'].map((street) => ({
      'address.street': street, 'address.city': 'Beverly Hills', 'address.state': 'CA',
      'address.zip': '90210', 'price.value': 1000000, 'price.currency': 'USD',
      offerType: 'sale', propertyType: 'house',
      'source.url': 'https://www.realtor.com/realestateandhomes-detail/sample',
    }))));
    const normalized = path.join(dir, 'normalized.json');
    const result = await exec('pwsh', [
      '-NoProfile', '-File', script, '-Zip', '90210', '-DatasetId', 'syntheticDataset',
      '-CapturedAt', '2026-11-30T12:00:00Z', '-DatasetJsonPath', dataset,
      '-BridgeUrl', `http://127.0.0.1:${server.address().port}`, '-KeepExistingAtCapacity',
      ...(options.export ? ['-NormalizedPlanPath', normalized, ...(options.mixed ? ['-Apply'] : [])] : ['-Apply']),
    ], { env: { ...process.env, PBK_BRIDGE_API_KEY: 'synthetic-only' }, timeout: 30000, windowsHide: true })
      .then((value) => ({ ...value, code: 0 }), (error) => error);
    const exported = options.export && result.code === 0 ? JSON.parse(await readFile(normalized, 'utf8')) : null;
    await verify(result, requests, exported);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
}

test('case-distinct state keys do not prevent cache preservation at capacity', async () => {
  const records = Array.from({ length: 320 }, (_, i) => ({
    address: `${i + 100} Existing St, Beverly Hills, CA 90210`, source: 'manual', data: {},
  }));
  records[0].address = '1 Sample St, Beverly Hills, CA 90210';
  await runSync({
    status: { propertyCacheCount: 320 }, propertyCache: records,
    calculators: { maoRBP: 1, maoRbp: 2 },
  }, (result, requests) => {
    assert.equal(result.code, 0, result.stderr);
    const summary = JSON.parse(result.stdout);
    assert.equal(summary.candidates, 2);
    assert.equal(summary.applied, 0);
    assert.equal(summary.skippedExisting, 1);
    assert.equal(summary.skippedCapacity, 1);
    assert.deepEqual(requests, ['GET /health', 'GET /state']);
  });
});

test('missing cache count still fails closed without cache or lead writes', async () => {
  await runSync({ status: {}, propertyCache: [] }, (result, requests) => {
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /Bridge did not report its property-cache count/);
    assert.deepEqual(requests, ['GET /health', 'GET /state']);
  });
});

test('case-distinct keys in write response do not hide listing-only verification', async () => {
  await runSync({ status: { propertyCacheCount: 0 }, propertyCache: [] }, (result, requests) => {
    assert.equal(result.code, 0, result.stderr);
    const summary = JSON.parse(result.stdout);
    assert.equal(summary.applied, 2);
    assert.deepEqual(requests, ['GET /health', 'GET /state', 'POST /api/property-data', 'POST /api/property-data']);
  });
});

test('resuming a dataset skips an already verified identical cache record', async () => {
  await runSync({
    status: { propertyCacheCount: 1 },
    propertyCache: [{
      address: '1 Sample St, Beverly Hills, CA 90210', source: 'apify-for-sale',
      data: {
        datasetId: 'syntheticDataset', capturedAt: '2026-11-30T12:00:00Z',
        askingPriceUsd: 1000000, propertyType: 'house', listingFacts: {}, photoUrls: [],
        sourceLinks: ['https://www.realtor.com/realestateandhomes-detail/sample'],
      },
    }],
  }, (result, requests) => {
    assert.equal(result.code, 0, result.stderr);
    const summary = JSON.parse(result.stdout);
    assert.equal(summary.unchanged, 1);
    assert.equal(summary.applied, 1);
    assert.deepEqual(requests, ['GET /health', 'GET /state', 'POST /api/property-data']);
  });
});

test('unavailable Postgres blocks a sync even when cached state would look healthy', async () => {
  await runSync({ status: { propertyCacheCount: 0 }, propertyCache: [] }, (result, requests) => {
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /Postgres is not ready; cached state is not sufficient to authorize a sync/);
    assert.deepEqual(requests, ['GET /health']);
  }, { databaseReady: false });
});

test('HTTP write failure reports the real status and never retries the POST', async () => {
  await runSync({ status: { propertyCacheCount: 0 }, propertyCache: [] }, (result, requests) => {
    assert.notEqual(result.code, 0);
    assert.equal(result.stderr.split(/\r?\n/)[0], 'PBK sync write failed (HTTP 500) after 0 verified writes.');
    assert.deepEqual(requests, ['GET /health', 'GET /state', 'POST /api/property-data']);
  }, { writeStatus: 500 });
});

test('normalized plan export is a local adapter and never calls the bridge or Apify', async () => {
  await runSync({}, (result, requests, exported) => {
    assert.equal(result.code, 0, result.stderr); assert.deepEqual(requests, []);
    assert.equal(exported.zip, '90210'); assert.equal(exported.datasetId, 'syntheticDataset');
    assert.equal(exported.records.length, 2); assert.equal(exported.records[0].askingPriceUsd, 1000000);
    assert.equal(exported.records[0].priceBasis, 'asking_price');
    assert.equal(Object.hasOwn(exported.records[0], 'arv'), false);
  }, { export: true });
});

test('normalized export and Apply are mutually exclusive before network access', async () => {
  await runSync({}, (result, requests) => {
    assert.notEqual(result.code, 0); assert.match(result.stderr, /NormalizedPlanPath cannot be combined with Apply/);
    assert.deepEqual(requests, []);
  }, { export: true, mixed: true });
});
