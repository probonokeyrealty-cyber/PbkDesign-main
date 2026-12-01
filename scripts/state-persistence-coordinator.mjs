import { createCoalescedPersistence } from './background-persistence.mjs';
import { fingerprintCacheEntry } from './property-cache-listing-batch.mjs';

const failure = (code, message, statusCode = 503) => Object.assign(new Error(message), { code, statusCode });
const immutable = (value) => Object.freeze(structuredClone(value));

// One queue owns revision advancement. Cache candidates never become live-state
// inputs until the exact candidate has been confirmed by the snapshot writer.
export function createStatePersistenceCoordinator({
  captureLive, stageBatch, publishBatch, writeSnapshot, readSnapshotProof, capacity = 320, waiterTimeoutMs = 15000,
}) {
  let baseline = null;
  let phase = 'bootstrap';
  let active = null;
  let held = null;
  let batchAdmitted = false;
  let knownRevisionConflict = false;
  let liveGeneration = 0;
  let cacheMutationGeneration = 0;
  const trackedCacheEntries = new Map();
  const reserved = new Set();
  const blocked = () => !baseline || held !== null || knownRevisionConflict;
  function requireReady() {
    if (blocked()) throw failure('PBK_STATE_WRITE_BLOCKED', 'Canonical persistence requires confirmed initialization or operator reconciliation.');
  }
  function publish(candidate) {
    const tracked = Object.fromEntries([...trackedCacheEntries].filter(([, change]) => change.generation > candidate.cacheMutationGeneration)
      .map(([key, change]) => [key, change.hash]));
    const result = publishBatch(candidate, { trackedCacheEntries: tracked });
    if (!result || typeof result.then === 'function' || result.untrackedConflict) {
      throw failure('PBK_STATE_PUBLICATION_CONFLICT', 'Confirmed cache publication conflicts with current live cache.');
    }
    return result;
  }
  function acceptVersion(result) {
    if (!result || typeof result.version !== 'string' || !/^\d+$/.test(result.version)) {
      throw failure('PBK_STATE_CONFIRMATION_REQUIRED', 'Snapshot writer did not return a confirmed revision.');
    }
  }
  const queue = createCoalescedPersistence({ maxWaiters: 512, persist: async (operation) => {
    if (blocked()) {
      if (operation.kind === 'cache' && held?.operationId !== operation.request.operationId) batchAdmitted = false;
      requireReady();
    }
    let submitted = false;
    try {
      const prepared = operation.kind === 'cache' ? stageBatch(operation.request, baseline) : captureLive();
      if (!prepared || typeof prepared.then === 'function' || typeof prepared.serialized !== 'string') {
        throw failure('PBK_STATE_CANDIDATE_INVALID', 'Snapshot capture must synchronously prepare immutable JSON.');
      }
      // Validate JSON before a candidate can enter the writer or recovery barrier.
      JSON.parse(prepared.serialized);
      active = immutable({ ...prepared, kind: operation.kind,
        operationId: operation.request?.operationId || `live-${operation.generation}`,
        requestHash: operation.request?.requestHash,
        expectedVersion: baseline.version, liveGeneration, cacheMutationGeneration });
      if (operation.kind === 'cache' && prepared.changed === false) {
        const proof = await readSnapshotProof(active);
        if (proof.version !== baseline.version || !['committed', 'not_committed'].includes(proof.outcome)) {
          throw failure('PBK_POSTGRES_SNAPSHOT_CONFLICT', 'No-op batch no longer matches its confirmed baseline.', 409);
        }
        const planResults = active.results;
        active = null;
        return { noChange: true, version: baseline.version, planResults };
      }
      if (operation.kind === 'cache') {
        const changes = active.cacheDelta || [];
        for (const change of changes) if (change.baseHash === null) reserved.add(change.key);
        if (JSON.parse(active.serialized).propertyCache.length > capacity) {
          throw failure('PBK_PROPERTY_CACHE_CAPACITY_RESERVED', 'Cache batch exceeds preserved capacity.', 409);
        }
      }
      phase = 'writing';
      submitted = true;
      const result = await writeSnapshot(active);
      acceptVersion(result);
      baseline = Object.freeze({ serialized: active.serialized, version: result.version });
      const publication = active.kind === 'cache' ? publish(active) : undefined;
      const completed = { ...result, operationId: active.operationId, requestHash: active.requestHash,
        planResults: active.results, publication };
      active = null;
      reserved.clear();
      phase = 'ready';
      return completed;
    } catch (error) {
      if (submitted) {
        held = active;
        phase = error.code === 'PBK_POSTGRES_SNAPSHOT_CONFLICT' ? 'conflict' : 'unconfirmed';
      } else {
        active = null;
        reserved.clear();
        phase = 'ready';
      }
      throw error;
    } finally {
      if (operation.kind === 'cache' && held?.operationId !== operation.request.operationId) batchAdmitted = false;
    }
  } });

  return {
    noteRevisionConflict(expectedVersion) {
      // A stale preflight read must not poison a writer that advanced meanwhile.
      if (!baseline || baseline.version !== expectedVersion || active) return false;
      knownRevisionConflict = true;
      phase = 'conflict';
      return true;
    },
    initialize(initial) {
      if (baseline) throw failure('PBK_STATE_ALREADY_INITIALIZED', 'The confirmed baseline cannot be reset.', 409);
      if (!initial || typeof initial.serialized !== 'string' ||
          !(initial.version === null || (typeof initial.version === 'string' && /^\d+$/.test(initial.version)))) {
        throw failure('PBK_STATE_BASELINE_INVALID', 'Initialization requires JSON and its exact durable revision.');
      }
      JSON.parse(initial.serialized);
      baseline = immutable(initial);
      phase = 'ready';
    },
    async saveLive() {
      requireReady();
      return queue.schedule({ kind: 'live', generation: ++liveGeneration }, { deadlineAt: Date.now() + waiterTimeoutMs });
    },
    async saveCacheBatch(request) {
      requireReady();
      if (batchAdmitted) throw failure('PBK_STATE_CACHE_BATCH_BUSY', 'A cache operation is already active or pending.', 409);
      const frozen = immutable(request);
      if (!frozen?.operationId || !frozen.requestHash) throw failure('PBK_STATE_CANDIDATE_INVALID', 'Cache operation identity is required.', 400);
      batchAdmitted = true;
      try {
        return await queue.scheduleBarrier({ kind: 'cache', request: frozen }, {
          deadlineAt: Date.now() + waiterTimeoutMs,
          onDrop: () => { batchAdmitted = false; },
        });
      } catch (error) {
        if (error.code === 'PBK_STATE_QUEUE_FULL') batchAdmitted = false;
        throw error;
      }
    },
    async proveHeld(operationId) {
      if (!held || held.operationId !== operationId) throw failure('PBK_STATE_RECOVERY_SCOPE', 'No matching held operation exists.', 409);
      return readSnapshotProof(held);
    },
    async resumeCacheBatch({ operationId, requestHash }) {
      if (!held || held.kind !== 'cache' || held.operationId !== operationId || held.requestHash !== requestHash) {
        throw failure('PBK_STATE_RECOVERY_SCOPE', 'Cache recovery cannot resolve a different operation.', 409);
      }
      const candidate = held;
      const proof = await readSnapshotProof(candidate);
      if (held !== candidate) throw failure('PBK_STATE_RECOVERY_SCOPE', 'Recovery state changed during proof.', 409);
      if (proof.outcome === 'conflict') throw failure('PBK_POSTGRES_SNAPSHOT_CONFLICT', 'A different durable snapshot requires operator reconciliation.', 409);
      if (proof.outcome === 'committed') {
        acceptVersion(proof);
        baseline = Object.freeze({ serialized: candidate.serialized, version: proof.version });
        publish(candidate);
      } else if (proof.outcome !== 'not_committed' || proof.version !== candidate.expectedVersion) {
        throw failure('PBK_STATE_CONFIRMATION_REQUIRED', 'Recovery did not confirm the candidate or its original baseline.');
      }
      held = null;
      active = null;
      reserved.clear();
      batchAdmitted = false;
      phase = 'ready';
      return { outcome: proof.outcome, operationId, requestHash };
    },
    withCacheInsertSlot({ key, liveKeys, getEntry }, insert) {
      if (!batchAdmitted) return insert();
      const claimsOwnSlot = reserved.has(key);
      if (!liveKeys.includes(key) && liveKeys.length + reserved.size + (claimsOwnSlot ? 0 : 1) > capacity) {
        throw failure('PBK_PROPERTY_CACHE_CAPACITY_RESERVED', 'Cache capacity is reserved by a pending listing batch.', 409);
      }
      const result = insert();
      if (result && typeof result.then === 'function') throw failure('PBK_STATE_CANDIDATE_INVALID', 'Cache insertion must be synchronous.');
      if (getEntry) trackedCacheEntries.set(key, { generation: ++cacheMutationGeneration, hash: fingerprintCacheEntry(getEntry()) });
      if (claimsOwnSlot) reserved.delete(key);
      return result;
    },
    inspect() {
      return { phase, ready: !blocked(), reservedSlots: reserved.size, batchAdmitted,
        version: baseline?.version ?? null,
        operationId: held?.operationId || active?.operationId || null, kind: held?.kind || active?.kind || null,
        requestHash: held?.requestHash || active?.requestHash || null };
    },
  };
}
