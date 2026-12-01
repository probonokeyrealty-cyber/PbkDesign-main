import {
  LISTING_BATCH_PROTOCOL, LISTING_BATCH_MAX_BYTES, LISTING_BATCH_MAX_RECORDS,
  normalizeListingBatchRequest, planApifyListingBatch, compareDurableListingBatch,
  fingerprintCacheEntry, fingerprintListingCache, hashListingBatchRequest,
} from './property-cache-listing-batch.mjs';

const error = (code, message, statusCode = 409) => Object.assign(new Error(message), { code, statusCode });
const proofMode = 'apify-listing-batch-proof-v1';
const resumeMode = 'apify-listing-batch-resume-v1';

export function createListingBatchRuntime({
  getCoordinator, getLiveCache, setLiveCache, readDurableCache, normalizeAddressKey,
  buildEntry, postgresReady, now = () => new Date().toISOString(), capacity = 320,
}) {
  function capability() {
    const status = getCoordinator().inspect();
    const ready = postgresReady() && status.ready && status.phase === 'ready' && !status.batchAdmitted;
    return { protocol: LISTING_BATCH_PROTOCOL, maxRecords: LISTING_BATCH_MAX_RECORDS,
      maxBytes: LISTING_BATCH_MAX_BYTES, ready,
      blockedReason: ready ? '' : !postgresReady() ? 'postgres_unavailable' : status.phase === 'conflict' ? 'state_revision_conflict'
        : status.batchAdmitted ? 'cache_batch_pending' : 'state_writer_unconfirmed' };
  }
  async function durable() {
    if (!postgresReady()) throw error('PBK_STATE_WRITE_BLOCKED', 'Postgres is not ready.', 503);
    const row = await readDurableCache();
    if (!row || typeof row.version !== 'string' || !Array.isArray(row.cache)) {
      throw error('PBK_PROPERTY_BATCH_DURABILITY_UNAVAILABLE', 'Durable cache projection is unavailable.', 503);
    }
    return row;
  }
  function stageBatch(request, baseline) {
    const snapshot = JSON.parse(baseline.serialized);
    if (fingerprintListingCache(snapshot.propertyCache || [], normalizeAddressKey) !== fingerprintListingCache(getLiveCache(), normalizeAddressKey)) {
      throw error('PBK_PROPERTY_BATCH_PRECONDITION', 'Live cache contains an unconfirmed or concurrent change.');
    }
    const plan = planApifyListingBatch({ request, cache: snapshot.propertyCache || [], capacity,
      now: now(), normalizeAddressKey, buildEntry });
    snapshot.propertyCache = plan.nextCache;
    return { ...plan, serialized: JSON.stringify(snapshot), rexLeadImports: [] };
  }
  function publishBatch(candidate, { trackedCacheEntries }) {
    const current = getLiveCache();
    const next = structuredClone(current);
    const conflicts = [];
    for (const change of candidate.cacheDelta) {
      const at = next.findIndex((entry) => normalizeAddressKey(entry.address || entry.key) === change.key);
      if (fingerprintCacheEntry(next[at]) !== change.baseHash) { conflicts.push(change.key); continue; }
      if (at < 0) next.push(structuredClone(change.entry)); else next[at] = structuredClone(change.entry);
    }
    const originalKeys = current.map((entry) => normalizeAddressKey(entry.address || entry.key));
    const nextKeys = new Set(next.map((entry) => normalizeAddressKey(entry.address || entry.key)));
    if (next.length > capacity || originalKeys.some((key) => !nextKeys.has(key)) || conflicts.some((key) => {
      const entry = current.find((entry) => normalizeAddressKey(entry.address || entry.key) === key);
      return fingerprintCacheEntry(entry) !== trackedCacheEntries[key];
    })) {
      return { conflicts, untrackedConflict: true };
    }
    setLiveCache(next);
    return { conflicts, untrackedConflict: false };
  }
  function validateIdentity(request) {
    const normalized = normalizeListingBatchRequest(request);
    const hash = hashListingBatchRequest(normalized);
    if (request.requestHash !== hash || typeof request.operationId !== 'string' ||
        !new RegExp(`^${hash}\\.[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`, 'i').test(request.operationId)) {
      throw error('PBK_PROPERTY_BATCH_IDENTITY', 'Operation identity does not match its listing request.', 400);
    }
    return normalized;
  }
  async function handle(request, { operatorAuthenticated = false } = {}) {
    if (!operatorAuthenticated) return { status: 403, body: { ok: false, error: 'Direct operator authentication is required.' } };
    try {
      if (!request || ![LISTING_BATCH_PROTOCOL, proofMode, resumeMode].includes(request.mode)) {
        throw error('PBK_PROPERTY_BATCH_INVALID', 'Unsupported listing batch mode.', 400);
      }
      if (request.mode === resumeMode || (request.mode === proofMode && !request.records)) {
        const state = getCoordinator().inspect();
        if (state.operationId !== request.operationId || state.kind !== 'cache' || state.requestHash !== request.requestHash) {
          throw error('PBK_STATE_RECOVERY_SCOPE', 'No matching held cache operation exists.');
        }
        if (!postgresReady()) throw error('PBK_STATE_WRITE_BLOCKED', 'Postgres is not ready.', 503);
        const result = request.mode === resumeMode ? await getCoordinator().resumeCacheBatch(request)
          : await getCoordinator().proveHeld(request.operationId);
        return { status: 200, body: { ok: true, protocol: LISTING_BATCH_PROTOCOL,
          operationId: request.operationId, requestHash: request.requestHash, outcome: result.outcome } };
      }
      const normalized = request.mode === LISTING_BATCH_PROTOCOL ? validateIdentity(request) : normalizeListingBatchRequest(request);
      const beforeRead = getCoordinator().inspect();
      const row = await durable();
      if (request.mode === proofMode) {
        const result = compareDurableListingBatch({ request: normalized, cache: row.cache, normalizeAddressKey });
        return { status: 200, body: { ok: true, protocol: LISTING_BATCH_PROTOCOL, zip: normalized.zip,
          datasetId: normalized.datasetId, durability: 'confirmed', ...result,
          cacheFingerprint: fingerprintListingCache(row.cache, normalizeAddressKey),
          requestHash: hashListingBatchRequest({ ...normalized, baseEntryHashes: result.observedEntryHashes }), saveRequests: 0 } };
      }
      const state = getCoordinator().inspect();
      if (!capability().ready) throw error('PBK_STATE_WRITE_BLOCKED', 'Canonical cache writer is not ready.', 503);
      if (row.version !== state.version || fingerprintListingCache(row.cache, normalizeAddressKey) !== fingerprintListingCache(getLiveCache(), normalizeAddressKey)) {
        if (row.version !== state.version && beforeRead.version === state.version) getCoordinator().noteRevisionConflict(state.version);
        throw error('PBK_PROPERTY_BATCH_PRECONDITION', 'Durable and live cache revisions disagree.');
      }
      const applied = await getCoordinator().saveCacheBatch(request);
      const after = await durable();
      const result = compareDurableListingBatch({ request: normalized, cache: after.cache, normalizeAddressKey });
      for (const skipped of (applied.planResults || []).filter((item) => item.outcome === 'skippedCapacity')) {
        const item = result.results.find((value) => value.key === skipped.key);
        if (item?.outcome === 'unresolved') {
          item.outcome = 'skippedCapacity'; item.reason = 'capacity';
          result.counts.unresolved--; result.counts.skippedCapacity++;
        }
      }
      if (result.counts.unresolved) throw error('PBK_PROPERTY_BATCH_UNCONFIRMED', 'Durable cache does not confirm the requested listing batch.');
      return { status: 200, body: { ok: true, protocol: LISTING_BATCH_PROTOCOL,
        operationId: request.operationId, requestHash: request.requestHash, zip: normalized.zip,
        datasetId: normalized.datasetId, durability: 'confirmed', ...result,
        cacheFingerprint: fingerprintListingCache(after.cache, normalizeAddressKey), saveRequests: applied.noChange ? 0 : 1 } };
    } catch (caught) {
      const code = String(caught.code || 'PBK_PROPERTY_BATCH_UNCONFIRMED');
      return { status: caught.statusCode || (code === 'PBK_POSTGRES_SNAPSHOT_CONFLICT' ? 409 : 503),
        body: { ok: false, error: code, protocol: LISTING_BATCH_PROTOCOL, durability: 'unconfirmed',
          operationId: typeof request?.operationId === 'string' ? request.operationId.slice(0, 128) : undefined,
          requestHash: typeof request?.requestHash === 'string' ? request.requestHash.slice(0, 64) : undefined } };
    }
  }
  return { stageBatch, publishBatch, handle, capability };
}
