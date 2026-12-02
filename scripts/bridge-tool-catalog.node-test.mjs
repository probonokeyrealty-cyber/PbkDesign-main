import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { startIsolatedBridge } from './bridge-smoke-isolation.mjs';

test('inbound call routing is neither advertised nor callable as a bridge tool', { timeout: 100_000 }, async () => {
  const bridge = await startIsolatedBridge({ startupMs: 45_000 });
  try {
    const headers = { Authorization: `Bearer ${bridge.apiKey}` };
    const catalog = await bridge.fetch(`${bridge.origin}/api/tools`, { headers });
    assert.equal(catalog.status, 200);
    const { tools } = await catalog.json();
    assert(Array.isArray(tools));
    assert(tools.includes('analyzeDeal'), 'Expected a populated bridge tool catalog');
    assert(!tools.includes('routeInboundCall'));

    const invoke = await bridge.fetch(`${bridge.origin}/invoke`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ toolName: 'routeInboundCall' }),
    });
    assert.equal(invoke.status, 404);
    assert.equal((await invoke.json()).error, 'Unknown tool: routeInboundCall');
  } finally {
    await bridge.stop();
  }
});

test('registry parity is a protected read separate from the live catalog', { timeout: 100_000 }, async () => {
  const bridge = await startIsolatedBridge({ startupMs: 45_000 });
  try {
    const headers = { Authorization: `Bearer ${bridge.apiKey}` };
    const catalog = async () => {
      const response = await bridge.fetch(`${bridge.origin}/api/tools`, { headers });
      assert.equal(response.status, 200);
      const { tools, registryParity } = await response.json();
      assert(Array.isArray(tools));
      assert.equal(registryParity, undefined);
      return tools;
    };
    const tools = await catalog();
    const url = `${bridge.origin}/api/tools/registry-parity`;
    assert.equal((await bridge.fetch(url)).status, 401);
    assert.equal((await bridge.fetch(url, { headers: { ...headers, 'x-pbk-netlify-proxy': 'true' } })).status, 403);
    const unavailable = await bridge.fetch(url, { headers });
    assert.equal(unavailable.status, 503);
    assert.equal(unavailable.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await unavailable.json(), { mode: 'advisory', status: 'unavailable' });
    assert.deepEqual(await catalog(), tools);

    const { readToolRegistryParity } = await import('./bridge-tool-registry.mjs');
    const db = await PGlite.create();
    try {
      const sql = name => readFile(new URL(`../supabase/${name}`, import.meta.url), 'utf8');
      await db.exec(await sql('migrations/20261201150000_pbk_advisory_tool_registry.sql'));
      await db.exec(await sql('seeds/pbk_advisory_tool_registry.sql'));
      await db.exec(`CREATE ROLE fixture_registry_reader NOLOGIN;
        GRANT USAGE ON SCHEMA pbk_governance TO fixture_registry_reader;
        GRANT SELECT (surface, name, advertised, implemented) ON pbk_governance.tool_registry TO fixture_registry_reader;
        CREATE POLICY fixture_registry_read ON pbk_governance.tool_registry FOR SELECT TO fixture_registry_reader
          USING (surface = 'bridge' AND advertised);
        SET ROLE fixture_registry_reader;`);
      assert.deepEqual(await readToolRegistryParity(db, tools), {
        mode: 'advisory', status: 'match',
        runtimeCount: tools.length, registryCount: tools.length,
        onlyInRuntime: [], onlyInRegistry: [], unimplementedInRegistry: [],
      });
      await assert.rejects(db.exec("UPDATE pbk_governance.tool_registry SET advertised = false WHERE name = 'analyzeDeal'"),
        /permission denied/);
      await db.exec(`RESET ROLE;
        UPDATE pbk_governance.tool_registry SET advertised = false WHERE surface = 'bridge' AND name = 'analyzeDeal';
        UPDATE pbk_governance.tool_registry SET advertised = true, implemented = false,
          tier = NULL, side_effect_class = 'unknown', requires_approval = NULL, schema = NULL
          WHERE surface = 'bridge' AND name = 'getToolRiskCatalog';
        SET ROLE fixture_registry_reader;`);
      assert.deepEqual(await readToolRegistryParity(db, tools), {
        mode: 'advisory', status: 'drift',
        runtimeCount: tools.length, registryCount: tools.length,
        onlyInRuntime: ['analyzeDeal'], onlyInRegistry: ['getToolRiskCatalog'],
        unimplementedInRegistry: ['getToolRiskCatalog'],
      });
      await db.exec('RESET ROLE; DROP SCHEMA pbk_governance CASCADE;');
      assert.deepEqual(await readToolRegistryParity(db, tools), { mode: 'advisory', status: 'unavailable' });
    } finally {
      await db.close();
    }
    assert.deepEqual(await catalog(), tools);
  } finally {
    await bridge.stop();
  }
});
