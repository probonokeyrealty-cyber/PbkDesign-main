import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { test } from '@jest/globals';
import { requiredAgentRegistryIds } from './agent-registry.mjs';
import { buildPBKIntelligenceContext } from './pbk-intelligence-context.mjs';
import { ensureFreshPBKIntelligenceContext } from './pbk-intelligence-context-runtime.mjs';
import { isNonOperationalAgentEvidence } from './agent-fleet-measurement.mjs';

const agents = requiredAgentRegistryIds.map((id) => ({ id }));
const oldAt = '2026-07-14T12:00:00.000Z';
const source = readFileSync(new URL('./openclaw-local-server.mjs', import.meta.url), 'utf8');
const start = source.indexOf('function findRuntimeContextSourceEvidence(');
const contextStart = source.indexOf('function buildRuntimePBKIntelligenceContext(', start);
const end = source.indexOf('\n}', contextStart) + 2;
assert(start >= 0 && contextStart > start && end > contextStart);
const sandbox = vm.createContext({
  buildPBKIntelligenceContext,
  isNonOperationalAgentEvidence,
  ensureAgentFleetCollections() {},
  sortNewest: (items) => items,
  state: { agents, skillOutcomes: [] },
  buildDefaultAgentFleet: () => agents,
  isoNow: () => new Date().toISOString(),
});
vm.runInContext(source.slice(start, end), sandbox);

function bridgeContext(overrides = {}, storedAt = null) {
  sandbox.state.calls = [];
  sandbox.state.leads = storedAt ? [{ id: 'source-evidence-lead', updatedAt: storedAt }] : [];
  return sandbox.buildRuntimePBKIntelligenceContext({
    leadId: 'source-evidence-lead',
    scripts: { activeMemories: [{ id: 'lesson' }], selectedSkills: [{ id: 'skill' }] },
    turnContract: { ok: true, intent: 'qualification' },
    ...overrides,
  });
}

test('a supplied Redis success label is not authoritative source freshness', () => {
  const syncAt = Date.now() - 50;
  const context = bridgeContext({ session: { lastRedisSyncResult: 'redis_call_state_synced', lastRedisSyncAt: syncAt } });
  assert.equal(context.dataFreshness.lastSyncAt, null);
  assert.equal(context.dataFreshness.ready, false);
});

for (const result of ['redis_unavailable', 'redis_call_state_failed', 'redis_call_state_throttled']) {
  test(`${result} cannot turn a sync attempt into freshness evidence`, () => {
    const context = bridgeContext({
      session: { lastRedisSyncResult: result, lastRedisSyncAt: Date.now() },
      contextCall: { updatedAt: oldAt },
    });
    assert.equal(context.dataFreshness.lastSyncAt, null);
    assert.equal(context.dataFreshness.ready, false);
  });
}

test('unavailable Redis does not hide an authoritative stored source timestamp', () => {
  const updatedAt = new Date(Date.now() - 50).toISOString();
  const context = bridgeContext({ session: { lastRedisSyncResult: 'redis_unavailable' }, contextCall: { updatedAt } }, updatedAt);
  assert.equal(context.dataFreshness.lastSyncAt, updatedAt);
  assert.equal(context.dataFreshness.ready, true);
});

test('missing bridge source timestamps are not replaced with builder execution time', () => {
  assert.equal(bridgeContext().dataFreshness.lastSyncAt, null);
  assert.equal(bridgeContext().dataFreshness.ready, false);
});

test('cloning an expired packet twice retains the original source timestamp and blockers', async () => {
  const context = bridgeContext({ leadStale: true }, oldAt);
  const first = await ensureFreshPBKIntelligenceContext(context);
  const second = await ensureFreshPBKIntelligenceContext(first);
  assert.equal(second.dataFreshness.lastSyncAt, oldAt);
  assert.equal(second.dataFreshness.ready, false);
  assert.equal(second.dataFreshness.leadStale, true);
});

test('a missing timestamp cannot be manufactured by runtime refresh', async () => {
  const refreshed = await ensureFreshPBKIntelligenceContext(bridgeContext());
  assert.equal(refreshed.dataFreshness.lastSyncAt, null);
  assert.equal(refreshed.dataFreshness.ready, false);
});

test('runtime refresh consumes the timestamp and lead data of a newly supplied full packet', async () => {
  const old = bridgeContext({}, oldAt);
  const freshAt = new Date(Date.now() - 50).toISOString();
  const fresh = bridgeContext({ leadName: 'New Source Name' }, freshAt);
  const refreshed = await ensureFreshPBKIntelligenceContext(old, { input: fresh });
  assert.equal(refreshed.dataFreshness.lastSyncAt, freshAt);
  assert.equal(refreshed.identity.name, 'New Source Name');
  assert.equal(refreshed.dataFreshness.ready, true);
});

test('runtime refresh respects an explicitly missing timestamp in replacement data', async () => {
  const old = bridgeContext({ contextCall: { updatedAt: oldAt } });
  const fresh = bridgeContext();
  const refreshed = await ensureFreshPBKIntelligenceContext(old, { input: fresh });
  assert.equal(refreshed.dataFreshness.lastSyncAt, null);
  assert.equal(refreshed.dataFreshness.ready, false);
});

test('Fleet rechecks the exact durable call with a SELECT and retains its modification time', async () => {
  const now = Date.now();
  const context = {
    identity: { leadId: 'saved-lead', callId: 'saved-call' },
    dataFreshness: {
      leadStale: false, memoryStale: false, skillsStale: false, ready: false,
      lastSyncAt: oldAt, maxAgeMs: 60_000,
      source: { kind: 'runtime_call_record', recordId: 'saved-call', at: oldAt },
    },
    readiness: { ready: false, required: {
      leadIdentity: true, memory: true, skills: true, turnContract: true,
      dataFreshness: false, agentCoverage: true,
    } },
  };
  const readStart = source.indexOf('async function refreshFleetSourceContext(');
  const readEnd = source.indexOf('function buildAgentOrchestrationSnapshot(', readStart);
  const matchStart = source.indexOf('function findRuntimeContextSourceEvidence(');
  const matchEnd = source.indexOf('function buildRuntimePBKIntelligenceContext(', matchStart);
  const record = { id: 'saved-call', leadId: 'saved-lead', updatedAt: oldAt };
  let results = { ok: true, rows: [{ record }] };
  let duringRead = () => {};
  const fleet = vm.createContext({
    USE_SPLIT_SNAPSHOT: false,
    state: { status: { pbkIntelligenceContext: context } },
    Date: class extends Date { static now() { return now; } },
    getPgPool: () => ({}),
    getCachedReadResponse: async (_name, ttl, read) => { assert(ttl <= 20_000); return read(); },
    queryPgRows: async (sql, params) => {
      assert.match(sql.trim(), /^SELECT /);
      assert.match(sql, /FROM public\.bridge_state/);
      assert.equal(JSON.stringify(params), '[["calls"],"saved-lead","saved-call"]');
      duringRead();
      return results;
    },
    isNonOperationalAgentEvidence,
  });
  vm.runInContext(source.slice(matchStart, matchEnd) + source.slice(readStart, readEnd), fleet);
  const refreshed = await fleet.refreshFleetSourceContext();
  assert.equal(refreshed.dataFreshness.ready, true);
  assert.equal(refreshed.dataFreshness.source.kind, 'postgres_call_read');
  assert.equal(refreshed.dataFreshness.source.recordUpdatedAt, oldAt);
  assert.equal(refreshed.dataFreshness.lastSyncAt, new Date(now).toISOString());
  assert.equal(refreshed.readiness.ready, true);
  assert.equal(context.dataFreshness.lastSyncAt, oldAt);
  assert.equal(fleet.state.status.pbkIntelligenceContext, context);
  const staleMemory = { ...context, readiness: { required: { ...context.readiness.required, memory: false } } };
  fleet.state.status.pbkIntelligenceContext = staleMemory;
  assert.equal((await fleet.refreshFleetSourceContext()).readiness.ready, false);
  fleet.state.status.pbkIntelligenceContext = context;
  for (const result of [
    { ok: false, rows: [{ record }] },
    { ok: true, rows: [] },
    { ok: true, rows: [{ record: { ...record, updatedAt: new Date(now - 100).toISOString() } }] },
    { ok: true, rows: [{ record: { ...record, diagnostic: true } }] },
    { ok: true, rows: [{ record: { ...record, leadId: 'other-lead' } }] },
  ]) {
    results = result;
    assert.equal(await fleet.refreshFleetSourceContext(), context);
  }
  results = { ok: true, rows: [{ record }] };
  duringRead = () => { fleet.state.status.pbkIntelligenceContext = staleMemory; };
  assert.equal(await fleet.refreshFleetSourceContext(), staleMemory);
});

test('split Fleet checks the current revision after a formerly fresh record is removed', async () => {
  const now = Date.now();
  const context = {
    identity: { leadId: 'saved-lead', callId: 'saved-call' },
    dataFreshness: { leadStale: false, memoryStale: false, skillsStale: false, ready: false,
      maxAgeMs: 60_000, source: { kind: 'runtime_call_record', recordId: 'saved-call', at: oldAt } },
    readiness: { ready: false, required: { leadIdentity: true, memory: true, skills: true,
      turnContract: true, dataFreshness: false, agentCoverage: true } },
  };
  const start = source.indexOf('async function refreshFleetSourceContext(');
  const end = source.indexOf('function buildAgentOrchestrationSnapshot(', start);
  const pool = {};
  const healthy = [];
  let reads = 0;
  const fleet = vm.createContext({
    USE_SPLIT_SNAPSHOT: true,
    controlledExecution: { getStore: () => undefined },
    state: { status: { pbkIntelligenceContext: context } },
    Date: class extends Date { static now() { return now; } },
    getPgPool: () => pool,
    getCachedReadResponse: () => assert.fail('split evidence must recheck the committed revision'),
    queryPgRows: () => assert.fail('split evidence must use the indexed lookup'),
    markPostgresHealth: ok => healthy.push(ok),
    readSplitFleetSourceEvidence: async (db, query) => {
      assert.equal(db, pool);
      assert.equal(JSON.stringify(query), JSON.stringify({ leadId: 'saved-lead', callId: 'saved-call', asOf: new Date(now).toISOString() }));
      return reads++ === 0 ? { kind: 'runtime_call_record', recordId: 'saved-call', at: oldAt } : null;
    },
  });
  vm.runInContext(source.slice(start, end), fleet);
  assert.equal((await fleet.refreshFleetSourceContext()).readiness.ready, true);
  assert.equal(await fleet.refreshFleetSourceContext(), context);
  assert.deepEqual(healthy, [true, true]);
});
