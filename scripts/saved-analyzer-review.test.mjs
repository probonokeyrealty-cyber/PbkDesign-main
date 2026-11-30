import { beforeAll, expect, test } from '@jest/globals';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { asOf, scope, profile } from './fixtures/analyzer-claims.mjs';
import { createAnalyzerContextStore, hashAnalyzerContext } from './agent-context-resolver.mjs';
let reviewSavedAnalyzer;
beforeAll(async () => { ({ reviewSavedAnalyzer } = await import('./saved-analyzer-review.mjs')); });
const request = extra => ({ staffScope: scope, enabled: true, leadId: 'lead-fixture', asOf, ...extra });
function storeFor(row = profile()) {
  const calls = [];
  return { calls, readProfile: async args => { calls.push(['read', args]); return row; },
    recordSnapshot: async context => { calls.push(['snapshot', context]); return { contextId: context.contextId, contextHash: hashAnalyzerContext(context) }; } };
}
test.each([{ staffScope: null }, { staffScope: { ...scope, canViewLeads: false } },
  { staffScope: { ...scope, workspaceId: 'other' } }, { enabled: false }, { leadId: '' }])('denied request does not access a store %j', async patch => {
  const store = storeFor(); const result = await reviewSavedAnalyzer(request(patch), { store, now: () => 0 });
  expect(store.calls).toEqual([]); expect(result.snapshot).toBeNull(); expect(result.artifactRefs).toEqual([]);
  expect(result.answer).not.toContain('$');
});
test('successful review waits for exact context acknowledgement, returning bounded proof not write authority', async () => {
  const store = storeFor(); const result = await reviewSavedAnalyzer(request(), { store, now: () => 0 });
  expect(result.status).toBe('ready'); expect(result.answer).toContain('$309,900');
  expect(result.verification).toMatchObject({ schema: 'pbk.analyzer-claims.v1', uncertainty: 'not_measured', status: 'supported' });
  expect(store.calls.map(c => c[0])).toEqual(['read', 'snapshot']);
  expect(result.verification.contextHash).toBe(result.snapshot.contextHash);
});
test.each(['throw', 'wrongId', 'wrongHash', 'lostAck'])('snapshot failure %s releases no figures or source refs and never retries', async fault => {
  const store = storeFor(); let calls = 0;
  store.recordSnapshot = async context => { calls++; if (['throw', 'lostAck'].includes(fault)) throw Error('private-value 999999');
    return { contextId: fault === 'wrongId' ? 'other' : context.contextId, contextHash: fault === 'wrongHash' ? 'f'.repeat(64) : hashAnalyzerContext(context) }; };
  const result = await reviewSavedAnalyzer(request(), { store, now: () => 0 });
  expect(result.status).toBe('snapshot_unavailable'); expect(result.answer).not.toMatch(/\$|999999|private-value/);
  expect(result.artifactRefs).toEqual([]); expect(result.verification).toBeNull(); expect(calls).toBe(1);
});
test('missing, unavailable and empty partial evidence stay distinct and do not invent zero', async () => {
  const missing = await reviewSavedAnalyzer(request(), { store: storeFor(null), now: () => 0 });
  const store = storeFor(); store.readProfile = async () => { throw Error('private timeout'); };
  const unavailable = await reviewSavedAnalyzer(request(), { store, now: () => 0 });
  expect(missing.gaps).toContainEqual({ kind: 'lead', reason: 'missing' });
  expect(unavailable.gaps).toContainEqual({ kind: 'lead', reason: 'unavailable' });
  const row = profile(); row.comps = null; row.scenarios = []; row.analysis = null;
  const partial = await reviewSavedAnalyzer(request(), { store: storeFor(row), now: () => 0 });
  expect(partial.status).toBe('partial'); expect(partial.verification.status).toBe('partial');
  expect(partial.verification.claims).toEqual([]); expect(partial.answer).not.toContain('$0');
});
test.each(['before', 'read', 'snapshot', 'afterSnapshot'])('Stop at %s schedules no later work and cannot become a fallback answer', async stage => {
  const controller = new AbortController(), store = storeFor(); let snapshots = 0;
  if (stage === 'before') controller.abort();
  store.readProfile = async () => { if (stage === 'read') controller.abort(); return profile(); };
  store.recordSnapshot = async context => { snapshots++; controller.abort();
    if (stage === 'snapshot') await Promise.resolve();
    return { contextId: context.contextId, contextHash: hashAnalyzerContext(context) }; };
  await expect(reviewSavedAnalyzer(request({ signal: controller.signal }), { store, now: () => 0 })).rejects.toMatchObject({ name: 'AbortError' });
  expect(snapshots).toBe(['before', 'read'].includes(stage) ? 0 : 1);
});
test('database waiting does not consume or restart the 100ms synchronous claim budget', async () => {
  let elapsed = 0; const store = storeFor();
  store.recordSnapshot = async context => { elapsed = 10000;
    return { contextId: context.contextId, contextHash: hashAnalyzerContext(context) }; };
  const result = await reviewSavedAnalyzer(request(), { store, now: () => elapsed });
  expect(result.status).toBe('ready'); expect(result.answer).toContain('$250,000');
});
test('source changes after read do not mix into the acknowledged as-of answer', async () => {
  const row = profile(), store = storeFor(row);
  store.recordSnapshot = async context => { row.comps.sales[0].price = 999999;
    return { contextId: context.contextId, contextHash: hashAnalyzerContext(context) }; };
  const result = await reviewSavedAnalyzer(request(), { store, now: () => 0 });
  expect(result.answer).toContain('$250,000'); expect(result.answer).not.toContain('999,999');
});
test('an exhausted claim stage returns no snapshot or numeric result', async () => {
  const store = storeFor(); let time = -100;
  const result = await reviewSavedAnalyzer(request(), { store, now: () => (time += 100) });
  expect(result.status).toBe('verification_unavailable'); expect(result.answer).not.toContain('$');
  expect(store.calls.map(c => c[0])).toEqual(['read']);
});
test('real private snapshot store persists only source manifest after successful review', async () => {
  const db = new PGlite();
  try {
    await db.exec(await readFile(new URL('../supabase/migrations/20261129230100_pbk_agent_context_snapshots.sql', import.meta.url), 'utf8'));
    await db.exec('CREATE TABLE lead_profiles (id text, workspace_id text, address text, city text, state text, postal_code text, raw jsonb)');
    const row = profile();
    await db.query('INSERT INTO lead_profiles VALUES ($1,$2,$3,$4,$5,$6,$7)', [row.id, 'pbk', row.property.street, row.property.city,
      'CA', '90001', { property: { ...row.property, address: row.property.street }, analyzer: { recordedSales: row.comps, ...row.analysis }, deal: { investorDecisionScenarios: row.scenarios } }]);
    const store = createAnalyzerContextStore((sql, params) => db.query(sql, params));
    const result = await reviewSavedAnalyzer(request(), { store, now: () => 0 });
    expect(result.snapshot).not.toBeNull();
    const saved = (await db.query('SELECT * FROM pbk_agent_context_snapshots')).rows;
    expect(saved).toHaveLength(1);
    expect(JSON.stringify(saved[0].manifest)).not.toMatch(/250000|310000|Fictional|fields|claimRefs/);
    await db.exec('CREATE ROLE claims_fixture_reader; SET ROLE claims_fixture_reader');
    await expect(db.query('SELECT * FROM pbk_agent_context_snapshots')).rejects.toThrow(/permission denied/);
  } finally { await db.close(); }
});
