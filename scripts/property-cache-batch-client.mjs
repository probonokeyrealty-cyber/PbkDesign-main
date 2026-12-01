import { randomUUID } from 'node:crypto';
import { LISTING_BATCH_PROTOCOL, LISTING_BATCH_MAX_RECORDS, LISTING_BATCH_MAX_BYTES,
  normalizeListingBatchRequest, normalizeListingAddressKey, fingerprintCacheEntry,
  hashListingBatchRequest } from './property-cache-listing-batch.mjs';

const proofMode = 'apify-listing-batch-proof-v1';
const resumeMode = 'apify-listing-batch-resume-v1';
const emptyCounts = () => ({ confirmedPresent: 0, skippedExisting: 0, skippedCapacity: 0, unresolved: 0 });
const fail = (message) => { throw new Error(`Listing cache unconfirmed: ${message}`); };
async function json(fetch, url, options = {}) {
  const response = await fetch(url, options);
  if (!response.ok) fail(`HTTP ${response.status}; no automatic retry.`);
  const text = await response.text();
  if (Buffer.byteLength(text) > LISTING_BATCH_MAX_BYTES) fail('Receipt exceeded its compact response bound.');
  let body; try { body = JSON.parse(text); } catch { fail('Malformed JSON receipt.'); }
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.hasOwn(body, 'state')) fail('Unexpected receipt shape.');
  return body;
}
export async function checkListingBatchCapability({ fetch, allowRecovery = false }) {
  const health = await json(fetch, '/health');
  const feature = health.features?.propertyCacheListingBatch;
  if (health.features?.stateBackend !== 'postgres' || health.features?.postgresHealth?.ready !== true ||
      health.features?.postgresHealth?.status !== 'up' || feature?.protocol !== LISTING_BATCH_PROTOCOL ||
      feature?.maxRecords !== LISTING_BATCH_MAX_RECORDS || feature?.maxBytes !== LISTING_BATCH_MAX_BYTES ||
      typeof feature.ready !== 'boolean' || (!feature.ready && !allowRecovery)) {
    fail('Bridge batch capability or canonical writer is not ready. No Actor run may start.');
  }
  return feature;
}
function verifyReceipt(request, receipt, apply = false) {
  if (receipt.ok !== true || receipt.protocol !== LISTING_BATCH_PROTOCOL || receipt.zip !== request.zip ||
      receipt.datasetId !== request.datasetId || receipt.durability !== 'confirmed' || !Array.isArray(receipt.results) ||
      receipt.results.length !== request.records.length || !receipt.counts || !receipt.observedEntryHashes ||
      !/^[0-9a-f]{64}$/.test(receipt.cacheFingerprint || '')) fail('Invalid durable receipt identity.');
  const expected = new Map(request.records.map((r) => [normalizeListingAddressKey(r.address), fingerprintCacheEntry(r)]));
  const observed = receipt.observedEntryHashes;
  const counted = emptyCounts(); const seen = new Set();
  for (const item of receipt.results) {
    if (!expected.has(item.key) || seen.has(item.key) || item.listingHash !== expected.get(item.key) ||
        !Object.hasOwn(counted, item.outcome) || !Object.hasOwn(observed, item.key) ||
        !(observed[item.key] === null || /^[0-9a-f]{64}$/.test(observed[item.key]))) fail('Invalid per-listing proof.');
    seen.add(item.key); counted[item.outcome]++;
    const present = observed[item.key] !== null;
    const validOutcome = item.outcome === 'confirmedPresent' ? present && item.reason === 'identical'
      : item.outcome === 'skippedExisting' ? present && ['protected', 'newer'].includes(item.reason)
        : item.outcome === 'skippedCapacity' ? !present && item.reason === 'capacity'
          : item.reason === (present ? 'different' : 'missing');
    if (!validOutcome) fail('Contradictory outcome and observed-entry proof.');
  }
  if (Object.keys(observed).length !== expected.size || Object.keys(receipt.counts).length !== 4 ||
      Object.keys(counted).some((name) => receipt.counts[name] !== counted[name])) fail('Inconsistent proof counts.');
  if (!apply && counted.skippedCapacity) fail('Read-only proof cannot attribute capacity skips.');
  if (!apply && receipt.saveRequests !== 0) fail('Read-only proof must declare zero saves.');
  const expectedHash = apply ? request.requestHash : hashListingBatchRequest({ ...request, baseEntryHashes: observed });
  if (receipt.requestHash !== expectedHash || (apply && (receipt.operationId !== request.operationId ||
      ![0, 1].includes(receipt.saveRequests)))) fail('Invalid receipt hash or operation identity.');
  return counted;
}

// No Actor/provider adapter belongs here. The caller supplies a bounded authenticated
// transport and persists metadata before a POST can leave this process.
export async function runListingBatchClient({ plan, fetch, saveProgress, loadProgress, resumeHeld = false }) {
  if (!plan || !Array.isArray(plan.records) || !plan.records.length || plan.records.length > 1000) fail('Invalid normalized plan.');
  const batches = []; const seen = new Set();
  for (let offset = 0; offset < plan.records.length; offset += LISTING_BATCH_MAX_RECORDS) {
    const batch = normalizeListingBatchRequest({ zip: plan.zip, datasetId: plan.datasetId, capturedAt: plan.capturedAt,
      records: plan.records.slice(offset, offset + LISTING_BATCH_MAX_RECORDS) });
    for (const row of batch.records) {
      const key = normalizeListingAddressKey(row.address);
      if (seen.has(key)) fail('Duplicate normalized address across batches.');
      seen.add(key);
    }
    batches.push(batch);
  }
  const saved = await loadProgress();
  if (saved && (saved.protocol !== LISTING_BATCH_PROTOCOL || saved.zip !== plan.zip || saved.datasetId !== plan.datasetId ||
      saved.capturedAt !== batches[0].capturedAt)) fail('Saved progress belongs to a different listing capture.');
  let progress = saved || { protocol: LISTING_BATCH_PROTOCOL, zip: plan.zip, datasetId: plan.datasetId,
    capturedAt: batches[0].capturedAt, pending: null };
  let capability = await checkListingBatchCapability({ fetch, allowRecovery: resumeHeld && Boolean(progress.pending) });
  const post = (request) => json(fetch, '/api/property-data', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request) });
  const result = { candidates: plan.records.length, counts: { ...emptyCounts(), unresolved: plan.records.length }, saveRequests: 0 };
  const capacityDecisions = new Set();
  try {
    if (!capability.ready) {
      const identity = progress.pending;
      if (!resumeHeld || !identity) fail('Explicit recovery of the matching saved operation is required.');
      for (const mode of [proofMode, resumeMode]) {
        const receipt = await post({ mode, operationId: identity.operationId, requestHash: identity.requestHash });
        if (receipt.ok !== true || receipt.protocol !== LISTING_BATCH_PROTOCOL || receipt.operationId !== identity.operationId ||
            receipt.requestHash !== identity.requestHash || !['committed', 'not_committed'].includes(receipt.outcome)) fail('Held operation requires operator reconciliation.');
      }
      capability = await checkListingBatchCapability({ fetch });
    }
    for (let index = 0; index < batches.length; index++) {
      const batch = batches[index];
      const request = { ...batch, mode: proofMode };
      let receipt = await post(request);
      let counted = verifyReceipt(batch, receipt);
      if (counted.unresolved) {
        const apply = { ...batch, mode: LISTING_BATCH_PROTOCOL, baseEntryHashes: receipt.observedEntryHashes };
        apply.requestHash = hashListingBatchRequest(apply);
        apply.operationId = `${apply.requestHash}.${randomUUID()}`;
        // The hash binds the entire normalized request; no listing payload enters progress.
        progress = { ...progress, status: 'pending', pending: { index, operationId: apply.operationId, requestHash: apply.requestHash },
          counts: { ...result.counts } };
        await saveProgress(progress);
        receipt = await post(apply);
        counted = verifyReceipt(apply, receipt, true);
        if (counted.unresolved) fail('Requested listings remain unresolved after apply.');
        for (const item of receipt.results) if (item.outcome === 'skippedCapacity') capacityDecisions.add(item.key);
        result.saveRequests += receipt.saveRequests;
      }
      result.counts.unresolved -= batch.records.length;
      for (const name of Object.keys(result.counts)) result.counts[name] += counted[name];
      progress = { ...progress, status: 'verified', pending: null, counts: { ...result.counts } };
      await saveProgress(progress);
    }
    // Reconcile every key again without applying anything. Matching whole-cache
    // fingerprints make the final pages one coherent cache observation, even
    // when unrelated lead/draft saves advance the database row revision.
    result.counts = { ...emptyCounts(), unresolved: plan.records.length };
    let finalFingerprint;
    for (const batch of batches) {
      const receipt = await post({ ...batch, mode: proofMode });
      const counted = verifyReceipt(batch, receipt);
      if (finalFingerprint && receipt.cacheFingerprint !== finalFingerprint) {
        result.counts = { ...emptyCounts(), unresolved: plan.records.length };
        fail('Cache changed during final reconciliation. Explicit resume is required.');
      }
      finalFingerprint = receipt.cacheFingerprint;
      for (const item of receipt.results) {
        if (item.outcome === 'unresolved' && item.reason === 'missing' && capacityDecisions.has(item.key)) {
          counted.unresolved--; counted.skippedCapacity++;
        }
      }
      result.counts.unresolved -= batch.records.length;
      for (const name of Object.keys(result.counts)) result.counts[name] += counted[name];
    }
    if (result.counts.unresolved) fail('Final reconciliation found unresolved listings; concurrent changes were not overwritten.');
    progress = { ...progress, status: 'complete', pending: null, counts: { ...result.counts } };
    await saveProgress(progress);
    return result;
  } catch (error) {
    progress = { ...progress, status: 'unconfirmed', counts: { ...result.counts } };
    await saveProgress(progress);
    throw error;
  }
}
