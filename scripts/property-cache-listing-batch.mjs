import { createHash } from 'node:crypto';
import { canonicalJson } from './skill-governance-store.mjs';

export const LISTING_BATCH_PROTOCOL = 'apify-listing-batch-v1';
export const LISTING_BATCH_MAX_RECORDS = 25;
export const LISTING_BATCH_MAX_BYTES = 262144;
const fields = ['address', 'zip', 'propertyType', 'askingPriceUsd', 'priceBasis', 'datasetId', 'capturedAt', 'sourceLinks', 'listingFacts', 'photoUrls'];
const factFields = ['beds', 'baths', 'sqft', 'lotSqft', 'year', 'dom'];
const fail = (code, message, statusCode = 400) => { throw Object.assign(new Error(message), { code, statusCode }); };
const digest = (value) => createHash('sha256').update(canonicalJson(value)).digest('hex');
const counts = () => ({ confirmedPresent: 0, skippedExisting: 0, skippedCapacity: 0, unresolved: 0 });
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
export function normalizeListingAddressKey(address = '') {
  return String(address || '').replace(/\b(usa|united states)\b/gi, '').trim().toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
}
function object(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function instant(value) {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) fail('PBK_PROPERTY_BATCH_INVALID', 'A finite capture timestamp is required.');
  return new Date(value).toISOString();
}
function dataset(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9]{1,64}$/.test(value)) fail('PBK_PROPERTY_BATCH_INVALID', 'Invalid listing dataset identity.');
  return value;
}
function record(input, context) {
  if (!object(input) || Object.keys(input).some((key) => !fields.includes(key))) fail('PBK_PROPERTY_BATCH_INVALID', 'Only listing fields are accepted.');
  if (input.zip !== '90210' || typeof input.address !== 'string' || input.address.length > 512 ||
      !/,\s*CA\s+90210\s*$/i.test(input.address)) fail('PBK_PROPERTY_BATCH_INVALID', 'Listing address must be in CA 90210.');
  if (!Number.isFinite(input.askingPriceUsd) || input.askingPriceUsd <= 0 || input.askingPriceUsd > Number.MAX_SAFE_INTEGER ||
      input.priceBasis !== 'asking_price') fail('PBK_PROPERTY_BATCH_INVALID', 'A positive USD asking price is required.');
  if (typeof input.propertyType !== 'string' || !input.propertyType.trim() || input.propertyType.length > 100) fail('PBK_PROPERTY_BATCH_INVALID', 'A property type is required.');
  if (dataset(input.datasetId) !== context.datasetId || instant(input.capturedAt) !== context.capturedAt) fail('PBK_PROPERTY_BATCH_INVALID', 'Listing capture identity differs from the batch.');
  if (!Array.isArray(input.sourceLinks) || !input.sourceLinks.length || input.sourceLinks.length > 10) fail('PBK_PROPERTY_BATCH_INVALID', 'Listing provider links are required.');
  const sourceLinks = input.sourceLinks.map((value) => {
    let url; try { url = new URL(value); } catch { fail('PBK_PROPERTY_BATCH_INVALID', 'Invalid listing provider link.'); }
    if (url.protocol !== 'https:' || url.username || url.password || url.port ||
        !['realtor.com', 'zillow.com', 'redfin.com'].includes(url.hostname.replace(/^www\./, ''))) fail('PBK_PROPERTY_BATCH_INVALID', 'Unexpected listing provider link.');
    return url.href;
  });
  if (!object(input.listingFacts) || Object.entries(input.listingFacts).some(([key, value]) =>
    !factFields.includes(key) || !Number.isFinite(value) || value <= 0)) fail('PBK_PROPERTY_BATCH_INVALID', 'Invalid listing facts.');
  if (!Array.isArray(input.photoUrls) || input.photoUrls.length > 6 || input.photoUrls.some((url) =>
    typeof url !== 'string' || !/^https:\/\/ap\.rdcpix\.com\/[a-z0-9_-]+\.(?:jpe?g|png|webp)$/i.test(url))) fail('PBK_PROPERTY_BATCH_INVALID', 'Invalid listing photo URL.');
  return { address: input.address.trim(), zip: '90210', propertyType: input.propertyType.trim(),
    askingPriceUsd: input.askingPriceUsd, priceBasis: 'asking_price', datasetId: context.datasetId,
    capturedAt: context.capturedAt, sourceLinks: [...new Set(sourceLinks)].sort(),
    listingFacts: structuredClone(input.listingFacts), photoUrls: [...new Set(input.photoUrls)] };
}

export function normalizeListingBatchRequest(input) {
  if (!object(input)) fail('PBK_PROPERTY_BATCH_INVALID', 'A listing batch is required.');
  if (Buffer.byteLength(JSON.stringify(input), 'utf8') > LISTING_BATCH_MAX_BYTES) fail('PBK_PROPERTY_BATCH_TOO_LARGE', 'Listing batch exceeds 256 KiB.', 413);
  const allowed = ['mode', 'zip', 'datasetId', 'capturedAt', 'records', 'baseEntryHashes', 'operationId', 'requestHash', 'requestedBy'];
  if (Object.keys(input).some((key) => !allowed.includes(key)) || input.zip !== '90210' ||
      !Array.isArray(input.records) || input.records.length < 1 || input.records.length > LISTING_BATCH_MAX_RECORDS) fail('PBK_PROPERTY_BATCH_INVALID', 'Batch must contain 1-25 90210 listings.');
  const context = { zip: '90210', datasetId: dataset(input.datasetId), capturedAt: instant(input.capturedAt) };
  return { ...context, records: input.records.map((value) => record(value, context)),
    baseEntryHashes: input.baseEntryHashes === undefined ? {} : input.baseEntryHashes };
}

export function fingerprintCacheEntry(entry) {
  return entry == null ? null : digest(JSON.parse(JSON.stringify(entry)));
}
export function hashListingBatchRequest(request) {
  return digest(normalizeListingBatchRequest(request));
}
function safeListing(entry) {
  if (entry?.source !== 'apify-for-sale' || !['apify', 'apify-for-sale'].includes(entry.provider) ||
      entry.status !== 'listing-only' || entry.values?.arv !== 0 || !Array.isArray(entry.values?.comps) || entry.values.comps.length ||
      ['mao', 'targetOffer', 'repairsMid'].some((key) => entry.values[key] != null && entry.values[key] !== 0)) return null;
  try { return record(entry.data, { datasetId: dataset(entry.data.datasetId), capturedAt: instant(entry.data.capturedAt) }); }
  catch { return null; }
}
function indexCache(cache, normalizeAddressKey) {
  if (!Array.isArray(cache)) fail('PBK_PROPERTY_BATCH_CACHE_INVALID', 'Canonical cache is unavailable.', 409);
  const index = new Map();
  for (const entry of cache) {
    const key = normalizeAddressKey(entry.address || entry.key || '');
    if (!key || index.has(key)) fail('PBK_PROPERTY_BATCH_CACHE_INVALID', 'Canonical cache has ambiguous identities.', 409);
    index.set(key, entry);
  }
  return index;
}
export function fingerprintListingCache(cache, normalizeAddressKey = normalizeListingAddressKey) {
  const pairs = [...indexCache(cache, normalizeAddressKey)].map(([key, entry]) => [key, fingerprintCacheEntry(entry)]);
  pairs.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  return digest(pairs);
}
function normalizedRows(request, normalizeAddressKey) {
  const normalized = normalizeListingBatchRequest(request);
  const keys = new Set();
  const rows = normalized.records.map((data) => {
    const key = normalizeAddressKey(data.address);
    if (!key || keys.has(key)) fail('PBK_PROPERTY_BATCH_INVALID', 'Duplicate normalized listing address.');
    keys.add(key); return { key, data };
  });
  return { normalized, rows };
}

export function planApifyListingBatch({ request, cache, capacity, now, normalizeAddressKey, buildEntry }) {
  const { normalized, rows } = normalizedRows(request, normalizeAddressKey);
  const index = indexCache(cache, normalizeAddressKey);
  if (!Number.isInteger(capacity) || capacity < cache.length) fail('PBK_PROPERTY_BATCH_CACHE_INVALID', 'Preserved cache already exceeds capacity.', 409);
  if (!object(normalized.baseEntryHashes) || Object.keys(normalized.baseEntryHashes).length !== rows.length) fail('PBK_PROPERTY_BATCH_PRECONDITION', 'All observed entry fingerprints are required.', 409);
  const nextCache = structuredClone(cache);
  const cacheDelta = [];
  const results = [];
  const totals = counts();
  for (const { key, data } of rows) {
    const existing = index.get(key);
    const baseHash = fingerprintCacheEntry(existing);
    if (!own(normalized.baseEntryHashes, key) || normalized.baseEntryHashes[key] !== baseHash) fail('PBK_PROPERTY_BATCH_PRECONDITION', 'A cache entry changed after preflight.', 409);
    const old = safeListing(existing);
    let outcome; let reason;
    if (existing && (!old || Date.parse(old.capturedAt) > Date.parse(data.capturedAt))) {
      outcome = 'skippedExisting'; reason = old ? 'newer' : 'protected';
    } else if (old && canonicalJson(old) === canonicalJson(data)) {
      outcome = 'confirmedPresent'; reason = 'identical';
    } else {
      if (old && old.capturedAt === data.capturedAt) fail('PBK_PROPERTY_BATCH_CAPTURE_CONFLICT', 'Equal capture time contains differing listing data.', 409);
      if (!existing && nextCache.length >= capacity) { outcome = 'skippedCapacity'; reason = 'capacity'; }
      else {
        const entry = buildEntry({ address: data.address, data, source: 'apify-for-sale', provider: 'apify',
          status: 'listing-only', createdAt: existing?.createdAt }, now);
        if (!entry || entry.key !== key || entry.values?.arv !== 0 || !Array.isArray(entry.values?.comps) || entry.values.comps.length ||
            ['mao', 'targetOffer', 'repairsMid'].some((field) => entry.values[field] != null && entry.values[field] !== 0)) fail('PBK_PROPERTY_BATCH_ANALYSIS_INVALID', 'Entry normalization produced non-listing analysis values.', 409);
        const replacement = { ...existing, ...entry, id: existing?.id || entry.id, createdAt: existing?.createdAt || entry.createdAt };
        const at = nextCache.findIndex((value) => normalizeAddressKey(value.address || value.key) === key);
        if (at < 0) nextCache.push(replacement); else nextCache[at] = replacement;
        cacheDelta.push({ key, baseHash, entry: replacement });
        outcome = 'unresolved'; reason = existing ? 'update_planned' : 'insert_planned';
      }
    }
    totals[outcome]++;
    results.push({ key, outcome, reason, listingHash: digest(data) });
  }
  return { nextCache, cacheDelta, results, counts: totals, changed: cacheDelta.length > 0,
    requestHash: hashListingBatchRequest(normalized), baseEntryHashes: structuredClone(normalized.baseEntryHashes) };
}

export function compareDurableListingBatch({ request, cache, normalizeAddressKey }) {
  const { rows } = normalizedRows(request, normalizeAddressKey);
  const index = indexCache(cache, normalizeAddressKey);
  const totals = counts(); const results = []; const observedEntryHashes = {};
  for (const { key, data } of rows) {
    const existing = index.get(key); const old = safeListing(existing);
    let outcome = 'unresolved'; let reason = existing ? 'different' : 'missing';
    if (existing && (!old || Date.parse(old.capturedAt) > Date.parse(data.capturedAt))) {
      outcome = 'skippedExisting'; reason = old ? 'newer' : 'protected';
    } else if (old && canonicalJson(old) === canonicalJson(data)) {
      outcome = 'confirmedPresent'; reason = 'identical';
    }
    totals[outcome]++; observedEntryHashes[key] = fingerprintCacheEntry(existing);
    results.push({ key, outcome, reason, listingHash: digest(data) });
  }
  return { counts: totals, results, observedEntryHashes };
}
