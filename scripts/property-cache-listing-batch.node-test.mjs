import assert from 'node:assert/strict';
import test from 'node:test';
let batch = {};
try { batch = await import('./property-cache-listing-batch.mjs'); }
catch (error) { if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error; }
const normalizeAddressKey = (address) => String(address).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const now = '2026-11-30T23:00:00.000Z';
function record(n = 1, extra = {}) {
  return { address: `${n} Sample St, Beverly Hills, CA 90210`, zip: '90210', propertyType: 'house',
    askingPriceUsd: 1000000, priceBasis: 'asking_price', datasetId: 'syntheticDataset',
    capturedAt: '2026-11-30T22:00:00.000Z', sourceLinks: ['https://www.realtor.com/realestateandhomes-detail/sample'],
    listingFacts: { beds: 3 }, photoUrls: [], ...extra };
}
function entry(data = record(), extra = {}) {
  return { key: normalizeAddressKey(data.address), id: `property-cache-${normalizeAddressKey(data.address)}`,
    address: data.address, source: 'apify-for-sale', provider: 'apify', status: 'listing-only', data: structuredClone(data),
    createdAt: '2026-11-01T00:00:00.000Z', updatedAt: now, expiresAt: '2026-12-30T23:00:00.000Z',
    values: { arv: 0, mao: 0, repairsMid: 0, targetOffer: 0, comps: [] }, ...extra };
}
function request(records = [record()], cache = []) {
  assert.equal(typeof batch.fingerprintCacheEntry, 'function');
  return { zip: '90210', datasetId: 'syntheticDataset', capturedAt: '2026-11-30T22:00:00.000Z', records,
    baseEntryHashes: Object.fromEntries(records.map((r) => { const key = normalizeAddressKey(r.address);
      return [key, batch.fingerprintCacheEntry(cache.find((x) => x.key === key))]; })) };
}
function plan(input, cache = [], options = {}) {
  assert.equal(typeof batch.planApifyListingBatch, 'function');
  return batch.planApifyListingBatch({ request: input, cache, now, capacity: 320, normalizeAddressKey,
    buildEntry: (params) => entry(params.data, { createdAt: params.createdAt || now }), ...options });
}

test('a fresh batch plans listing-only entries without mutating input or claiming durability', () => {
  const input = request(); const original = structuredClone(input);
  const result = plan(input);
  assert.equal(result.cacheDelta.length, 1);
  assert.equal(result.nextCache[0].status, 'listing-only');
  assert.equal(result.nextCache[0].values.arv, 0);
  assert.deepEqual(result.nextCache[0].values.comps, []);
  assert.equal(result.counts.unresolved, 1);
  assert.deepEqual(input, original);
});

for (const [name, mutate] of [
  ['empty batch', (r) => { r.records = []; r.baseEntryHashes = {}; }],
  ['26 records', (r) => { r.records = Array.from({ length: 26 }, (_, i) => record(i + 1)); }],
  ['wrong ZIP', (r) => { r.zip = '90211'; }],
  ['mislabeled address ZIP', (r) => { r.records[0].address = '1 Sample St, Beverly Hills, CA 90211'; }],
  ['invalid capture time', (r) => { r.capturedAt = 'not a date'; }],
  ['different record dataset', (r) => { r.records[0].datasetId = 'otherDataset'; }],
  ['duplicate normalized address', (r) => { r.records.push(structuredClone(r.records[0])); }],
  ['conflicting duplicate price', (r) => { r.records.push({ ...r.records[0], askingPriceUsd: 2 }); }],
  ['provider URL deception', (r) => { r.records[0].sourceLinks = ['https://realtor.com.evil.invalid/listing']; }],
  ['URL credentials', (r) => { r.records[0].sourceLinks = ['https://user@www.realtor.com/listing']; }],
  ['unsupported photos', (r) => { r.records[0].photoUrls = ['https://example.invalid/image.jpg']; }],
  ['injected ARV', (r) => { r.records[0].arv = 123; }],
  ['injected lead data', (r) => { r.leads = [{ id: 'must-not-be-touched' }]; }],
  ['nonpositive price', (r) => { r.records[0].askingPriceUsd = 0; }],
  ['nonfinite facts', (r) => { r.records[0].listingFacts = { beds: Infinity }; }],
  ['missing precondition', (r) => { r.baseEntryHashes = {}; }],
]) test(`rejects ${name} before mutation`, () => {
  const r = request(); mutate(r); const before = structuredClone(r);
  assert.throws(() => plan(r)); assert.deepEqual(r, before);
});

test('encoded requests larger than 256 KiB are rejected', () => {
  const r = request(); r.requestedBy = 'x'.repeat(262144);
  assert.throws(() => plan(r), { code: 'PBK_PROPERTY_BATCH_TOO_LARGE' });
});

for (const [label, change] of [
  ['manual', { source: 'manual' }], ['enriched', { values: { arv: 1230000, comps: [] } }],
  ['missing capture metadata', { data: { ...record(), capturedAt: null } }],
  ['newer data', { data: { ...record(), capturedAt: '2026-11-30T22:30:00.000Z' } }],
  ['unknown legacy provider', { provider: 'unknown' }],
  ['unknown status', { status: 'analyzed' }],
  ['existing comparable evidence', { values: { arv: 0, comps: [{ price: 1000000 }] } }],
  ['existing offer evidence', { values: { arv: 0, comps: [], targetOffer: 500000 } }],
  ['existing MAO evidence', { values: { arv: 0, comps: [], mao: 500000 } }],
  ['existing repair evidence', { values: { arv: 0, comps: [], repairsMid: 50000 } }],
]) test(`preserves ${label} entries`, () => {
  const cache = [entry(record(), change)]; const before = structuredClone(cache);
  const result = plan(request([record()], cache), cache);
  assert.equal(result.counts.skippedExisting, 1);
  assert.deepEqual(result.nextCache, before); assert.deepEqual(cache, before);
  assert.equal(result.changed, false);
});

test('identical data preserves TTL and creation time without planning a save', () => {
  const cache = [entry()]; const result = plan(request([record()], cache), cache);
  assert.equal(result.counts.confirmedPresent, 1); assert.equal(result.changed, false);
  assert.deepEqual(result.nextCache, cache);
});

test('older eligible listing updates preserve the original createdAt', () => {
  const cache = [entry(record(1, { capturedAt: '2026-11-01T00:00:00Z', datasetId: 'oldDataset' }))];
  const result = plan(request([record()], cache), cache);
  assert.equal(result.changed, true);
  assert.equal(result.nextCache[0].createdAt, '2026-11-01T00:00:00.000Z');
  assert.equal(result.nextCache[0].data.datasetId, 'syntheticDataset');
});

test('equal capture time with different content conflicts instead of overwriting', () => {
  const cache = [entry(record(1, { askingPriceUsd: 999999 }))];
  assert.throws(() => plan(request([record()], cache), cache), { code: 'PBK_PROPERTY_BATCH_CAPTURE_CONFLICT' });
});

test('a changed observed entry fingerprint rejects stale preconditions', () => {
  const cache = [entry()]; const r = request([record()], cache);
  cache[0].updatedAt = '2026-11-30T23:01:00Z';
  assert.throws(() => plan(r, cache), { code: 'PBK_PROPERTY_BATCH_PRECONDITION' });
});

test('full capacity skips new records without removing any existing identity', () => {
  const cache = Array.from({ length: 320 }, (_, i) => entry(record(i + 100)));
  const result = plan(request([record()], cache), cache);
  assert.equal(result.counts.skippedCapacity, 1); assert.equal(result.changed, false);
  assert.deepEqual(result.nextCache, cache);
});

test('canonical hash ignores object key order but detects semantic record changes', () => {
  const r = request(); const reverse = (v) => Array.isArray(v) ? v.map(reverse)
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).reverse().map(([k, value]) => [k, reverse(value)])) : v;
  assert.equal(batch.hashListingBatchRequest(r), batch.hashListingBatchRequest(reverse(r)));
  const changed = structuredClone(r); changed.records[0].listingFacts.beds = 4;
  assert.notEqual(batch.hashListingBatchRequest(r), batch.hashListingBatchRequest(changed));
  const photos = structuredClone(r); photos.records[0].photoUrls = ['https://ap.rdcpix.com/synthetic.jpg'];
  assert.notEqual(batch.hashListingBatchRequest(r), batch.hashListingBatchRequest(photos));
  const sources = structuredClone(r); sources.records[0].sourceLinks = ['https://www.zillow.com/sample'];
  assert.notEqual(batch.hashListingBatchRequest(r), batch.hashListingBatchRequest(sources));
});

test('durable proof recognizes committed data despite the old entry precondition', () => {
  const r = request(); const cache = [entry()];
  const proof = batch.compareDurableListingBatch({ request: r, cache, normalizeAddressKey });
  assert.equal(proof.counts.confirmedPresent, 1);
  assert.equal(proof.counts.unresolved, 0);
  assert.equal(proof.observedEntryHashes[normalizeAddressKey(record().address)], batch.fingerprintCacheEntry(cache[0]));
});

test('durable proof partitions matches, protected entries and missing data', () => {
  const records = [record(), record(2), record(3)]; const cache = [entry(records[0]), entry(records[1], { source: 'manual' })];
  const result = batch.compareDurableListingBatch({ request: request(records), cache, normalizeAddressKey });
  assert.deepEqual(result.counts, { confirmedPresent: 1, skippedExisting: 1, skippedCapacity: 0, unresolved: 1 });
});
