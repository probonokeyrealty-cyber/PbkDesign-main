import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import {
  bindAnalyzerScenario, createAnalyzerContextStore, resolveAgentContext, summarizeAnalyzerContext,
} from './agent-context-resolver.mjs';
import * as resolver from './agent-context-resolver.mjs';

const asOf = '2099-01-03T00:00:00.000Z';
const savedAt = '2099-01-02T00:00:00.000Z';
const saleDate = '2099-01-01';
const subject = { street: '123 Fictional Street Unit 2', city: 'Example', state: 'CA', zip: '90001' };
const comparable = { id: 'sale-fixture', address: '124 Fictional Street', price: 250000, soldDate: saleDate };
const scenarioId = 'd3c9a319-c769-471e-8865-b6b46ddf9011';
const scope = { workspaceId: 'pbk', canViewLeads: true };
const request = { staffScope: scope, leadId: 'lead-fixture', surface: 'analyzer', asOf };

test('shared hash helpers preserve the existing private snapshot identity and key order', async () => {
  assert.equal(typeof resolver.hashAnalyzerContext, 'function');
  assert.equal(typeof resolver.hashAnalyzerValue, 'function');
  const context = { contextId: '00000000-0000-4000-8000-000000000001', workspaceId: 'pbk', leadId: 'lead-fixture',
    surface: 'analyzer', schema: 'pbk.analyzer-review.v1', asOf, status: 'partial', artifacts: [], gaps: [{ kind: 'analysis', reason: 'missing' }] };
  const store = createAnalyzerContextStore(async (_sql, values) => ({ rows: [{ id: values[0] }] }));
  assert.equal(resolver.hashAnalyzerContext(context), 'f01ea1c1c1d783efe746e055b75f016fe28159067bbf812815cee01b8985ba86');
  assert.equal(resolver.hashAnalyzerContext(context), (await store.recordSnapshot(context)).contextHash);
  assert.equal(resolver.hashAnalyzerContext(Object.fromEntries(Object.entries(context).reverse())), resolver.hashAnalyzerContext(context));
  for (const patch of [{ contextId: 'other' }, { asOf: savedAt }, { gaps: [] }]) {
    assert.notEqual(resolver.hashAnalyzerContext({ ...context, ...patch }), resolver.hashAnalyzerContext(context));
  }
  assert.deepEqual(resolver.analyzerContextGapMessages(context), ['There is no saved Analyzer result with usable figures.']);
});

function profile() {
  return {
    id: request.leadId, workspaceId: scope.workspaceId, property: subject,
    comps: {
      provider: 'ATTOM', review: 'operator-selected', address: subject, retrievedAt: savedAt,
      selectedIds: [comparable.id], sales: [{ ...comparable }],
    },
    scenarios: [],
  };
}

function scenario(row) {
  return bindAnalyzerScenario({
    id: scenarioId, name: 'Fictional base case', savedAt, evidence: 'a'.repeat(16),
    inputs: { arv: 310000, rehab: 0, closing: 0, monthlyCarry: 100, months: 1,
      sellingPercent: 0, targetProfit: 0, resaleDrop: 0, extraRehab: 0, extraMonths: 0 },
    askingPrice: 240000,
    comps: [{ basis: 'arv', label: 'Fixture comp', source: 'ATTOM',
      amount: comparable.price, date: saleDate, saleId: comparable.id }],
    checks: [],
  }, row.property, row.comps);
}

test('resolver rejects unauthorized scope before reading and rejects a mismatched record', async () => {
  let reads = 0;
  const readers = { readProfile: async () => { reads++; return { ...profile(), workspaceId: 'elsewhere' }; } };
  for (const staffScope of [null, { ...scope, canViewLeads: false }, { ...scope, workspaceId: 'elsewhere' }]) {
    const result = await resolveAgentContext({ ...request, staffScope }, readers);
    assert.deepEqual(result.artifacts, []);
    assert.equal(result.gaps[0].reason, 'access_restricted');
  }
  assert.equal(reads, 0);
  const mismatch = await resolveAgentContext(request, readers);
  assert.equal(reads, 1);
  assert.equal(mismatch.gaps[0].reason, 'access_restricted');
  assert.deepEqual(mismatch.artifacts, []);
});

test('open-unit evidence resolves only valid selected sales and distinguishes zero from missing', async () => {
  const row = profile();
  row.scenarios = [scenario(row)];
  const result = await resolveAgentContext(request, { readProfile: async () => row });
  const comp = result.artifacts.find(a => a.kind === 'comparable_sale');
  const saved = result.artifacts.find(a => a.kind === 'scenario');
  assert.equal(comp.fields.amount, 250000);
  assert.equal(comp.provenance, 'SOURCE');
  assert.match(comp.revision, /^[a-f0-9]{64}$/);
  assert.equal(saved.fields.inputs.rehab, 0);
  assert.equal(saved.fields.inputs.rent, null);
  const { answer } = summarizeAnalyzerContext(result);
  assert.match(answer, /\$250,000/);
  assert.match(answer, /rehab \$0/);
  assert.match(answer, new RegExp(comp.revision.slice(0, 12)));
  assert.match(answer, /\$309,900/);

  row.comps.address = { ...subject, street: '123 Fictional Street Unit 3' };
  const wrongUnit = await resolveAgentContext(request, { readProfile: async () => row });
  assert.equal(wrongUnit.gaps.find(g => g.kind === 'comparables').reason, 'conflicting');
  assert.doesNotMatch(summarizeAnalyzerContext(wrongUnit).answer, /\$250,000|\$309,900/);
});

test('changed comp price invalidates the prior scenario and legacy scenarios keep their review gap', async () => {
  const row = profile();
  row.scenarios = [scenario(row)];
  const original = await resolveAgentContext(request, { readProfile: async () => row });
  row.comps.sales[0].price = 255000;
  const corrected = await resolveAgentContext(request, { readProfile: async () => row });
  assert.notEqual(original.artifacts[0].revision, corrected.artifacts[0].revision);
  assert.equal(corrected.artifacts.find(a => a.kind === 'scenario').evidenceStatus, 'stale');
  const { answer } = summarizeAnalyzerContext(corrected);
  assert.match(answer, /\$255,000/);
  assert.doesNotMatch(answer, /\$250,000|\$309,900/);
  delete row.scenarios[0].analyzerEvidenceBinding;
  const legacy = await resolveAgentContext(request, { readProfile: async () => row });
  assert.match(summarizeAnalyzerContext(legacy).answer, /confirm the property/i);
  assert.doesNotMatch(summarizeAnalyzerContext(legacy).answer, /\$309,900/);
});

test('unavailable data is distinct from empty data and never falls back to session history', async () => {
  const missing = await resolveAgentContext(request, { readProfile: async () => null });
  const timeout = await resolveAgentContext({ ...request, history: [{ amount: 999999 }] },
    { readProfile: async () => { throw new Error('database timeout fixture'); } });
  assert.equal(missing.gaps[0].reason, 'missing');
  assert.equal(timeout.gaps[0].reason, 'unavailable');
  assert.deepEqual(timeout.artifacts, []);
  assert.doesNotMatch(summarizeAnalyzerContext(timeout).answer, /999999|timeout fixture/);
});

const snapshotMigration = new URL('../supabase/migrations/20261129230100_pbk_agent_context_snapshots.sql', import.meta.url);

test('the private snapshot migration works on Postgres without Supabase roles', async () => {
  const db = new PGlite();
  try {
    await db.exec(await readFile(snapshotMigration, 'utf8'));
    await db.exec('CREATE ROLE fixture_reader; SET ROLE fixture_reader');
    await assert.rejects(db.query('SELECT * FROM pbk_agent_context_snapshots'), /permission denied/);
  } finally {
    await db.close();
  }
});

test('Postgres readers enforce scope and the manifest retains references without values', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE ROLE service_role;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO anon, authenticated, service_role;
      CREATE TABLE lead_profiles (id text, workspace_id text, address text, city text, state text, postal_code text, raw jsonb);
      CREATE INDEX lead_profiles_pk ON lead_profiles (id);
    `);
    await db.exec(await readFile(snapshotMigration, 'utf8'));
    const store = createAnalyzerContextStore((sql, params) => db.query(sql, params));
    await db.query(`INSERT INTO lead_profiles VALUES
      ($1, 'other', $2, $3, $4, $5, '{}'),
      ($1, 'pbk', $2, $3, $4, $5, $6)`, [request.leadId, subject.street, subject.city, subject.state, subject.zip,
      JSON.stringify({ property: { address: subject.street }, analyzer: { recordedSales: profile().comps } })]);
    const result = await resolveAgentContext(request, store);
    assert.equal(result.artifacts[0].fields.amount, 250000);
    const snapshot = await store.recordSnapshot(result);
    assert.match(snapshot.contextHash, /^[a-f0-9]{64}$/);
    const { rows } = await db.query('SELECT * FROM pbk_agent_context_snapshots');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].workspace_id, 'pbk');
    assert.equal(rows[0].context_hash, snapshot.contextHash);
    assert.equal(rows[0].manifest[0].revision, result.artifacts[0].revision);
    assert.doesNotMatch(JSON.stringify(rows), /250000|Fictional Street/);
    for (const role of ['anon', 'authenticated', 'service_role']) {
      await db.exec(`SET ROLE ${role}`);
      await assert.rejects(db.query('SELECT * FROM pbk_agent_context_snapshots'), /permission denied/);
      await db.exec('RESET ROLE');
    }
  } finally {
    await db.close();
  }
});
