import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';
import { startIsolatedBridge } from './bridge-smoke-isolation.mjs';
import { getRegistryPostgresLease, withRegistryPostgres } from './fixtures/recording-retention-postgres.mjs';
import { hashRegistryContract, hashRegistryEvidence, publicExclusions } from './tool-registry-contract.mjs';
import { collectToolInventory } from './tool-registry-seed.mjs';

test('actual bridge matches the seeded registry through a read-only Postgres login', { timeout: 180_000 }, async () => {
  const expected = JSON.parse(await readFile(new URL('../supabase/seeds/tool_registry.seed.json', import.meta.url), 'utf8'));
  const source = await collectToolInventory();
  const contractHash = hashRegistryContract(expected);
  const sourceHash = hashRegistryContract(source);
  assert.equal(sourceHash, contractHash, 'The checked-in registry contract differs from source declarations');
  assert.deepEqual(publicExclusions(source), expected.excluded);

  const event = (eventType, evidence, previousHash = null) => {
    const entry = {
      event_type: eventType, actor: 'tool-registry-verifier', timestamp: new Date().toISOString(),
      revision: process.env.GITHUB_SHA || null, previous_hash: previousHash, evidence,
    };
    return { ...entry, event_hash: hashRegistryEvidence(entry) };
  };
  const start = event('registry.verification_started', { contract_hash: contractHash });
  const checked = await withRegistryPostgres(async ({ pool, binding, role }) => {
    const seeded = {};
    for (const [key, table] of [['rows', 'tool_registry'], ['aliases', 'tool_aliases']]) {
      seeded[key] = (await pool.query(`SELECT * FROM pbk_governance.${table}`)).rows;
    }
    const registryHash = hashRegistryContract(seeded);
    assert.equal(registryHash, sourceHash, 'Persisted metadata or schema descriptors differ from source declarations');
    assert.deepEqual(publicExclusions(seeded), expected.excluded, 'Excluded tools or alias targets changed');

    const reader = new pg.Client({ connectionString: getRegistryPostgresLease(binding), ssl: false, connectionTimeoutMillis: 10_000 });
    let tools;
    try {
      await reader.connect();
      assert.deepEqual((await reader.query("SELECT current_user AS role, current_setting('transaction_read_only') AS read_only")).rows,
        [{ role, read_only: 'on' }]);
      tools = (await reader.query('SELECT name FROM pbk_governance.tool_registry')).rows.map(row => row.name).sort();
      assert.deepEqual(tools, seeded.rows.filter(row => row.surface === 'bridge' && row.advertised).map(row => row.name).sort());
      await assert.rejects(reader.query('SELECT owner FROM pbk_governance.tool_registry'), { code: '42501' });
      await assert.rejects(reader.query('SELECT name FROM pbk_governance.tool_aliases'), { code: '42501' });
      const update = "UPDATE pbk_governance.tool_registry SET advertised = false WHERE name = 'analyzeDeal'";
      await assert.rejects(reader.query(update), { code: '25006' });
      await reader.query('BEGIN READ WRITE');
      try { await assert.rejects(reader.query(update), { code: '42501' }); } finally { await reader.query('ROLLBACK'); }
    } finally { await reader.end(); }

    const bridge = await startIsolatedBridge({ registryPostgres: binding, startupMs: 55_000 });
    try {
      const headers = { Authorization: `Bearer ${bridge.apiKey}` };
      const endpoint = `${bridge.origin}/api/tools/registry-parity`;
      assert.equal((await bridge.fetch(endpoint)).status, 401);
      const response = await bridge.fetch(endpoint, { headers });
      assert.equal(response.status, 200);
      const parity = await response.json();
      assert.deepEqual(parity, {
        mode: 'advisory', status: 'match', runtimeCount: tools.length, registryCount: tools.length,
        onlyInRuntime: [], onlyInRegistry: [], unimplementedInRegistry: [],
      });
      const catalog = await bridge.fetch(`${bridge.origin}/api/tools`, { headers });
      assert.equal(catalog.status, 200);
      assert.deepEqual((await catalog.json()).tools.sort(), tools);
      assert(!tools.includes('routeInboundCall'));
      assert.deepEqual((await pool.query(`SELECT DISTINCT usename FROM pg_stat_activity
        WHERE datname = current_database() AND application_name = 'pbk-openclaw-local'`)).rows, [{ usename: role }]);
      assert.deepEqual((await pool.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")).rows, []);
      return event('registry.parity_checked', {
        status: parity.status, advertised_count: tools.length, excluded: expected.excluded,
        source_hash: sourceHash, registry_hash: registryHash,
      }, start.event_hash);
    } finally { await bridge.stop(); }
  });
  if (process.env.PBK_REGISTRY_CI_EVIDENCE) {
    await writeFile(process.env.PBK_REGISTRY_CI_EVIDENCE, [start, checked].map(row => JSON.stringify(row)).join('\n') + '\n',
      { flag: 'wx' });
  }
  console.log('Registry parity:', JSON.stringify({
    status: checked.evidence.status, advertised: checked.evidence.advertised_count,
    excluded: checked.evidence.excluded.length, contractHash, auditEventHash: checked.event_hash,
  }));
});
