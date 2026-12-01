import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { collectToolInventory, renderToolRegistrySeed } from './tool-registry-seed.mjs';

const root = new URL('../', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');
const migration = 'supabase/migrations/20261201150000_pbk_advisory_tool_registry.sql';
const seed = 'supabase/seeds/pbk_advisory_tool_registry.sql';

test('seed is deterministic and matches the current bridge and MCP registrations', async () => {
  const { rows, aliases } = await collectToolInventory(root);
  assert.equal((await read(seed)).replaceAll('\r\n', '\n'), renderToolRegistrySeed({ rows, aliases }));
  const bridge = rows.filter(row => row.surface === 'bridge');
  const mcp = rows.filter(row => row.surface === 'mcp');
  assert(bridge.length > 100 && mcp.length > 60);
  assert(mcp.every(row => row.schema?.format === 'zod_source' && /^[a-f0-9]{64}$/.test(row.schema.declaration_sha256)));
  assert(bridge.some(row => row.name === 'getToolRiskCatalog' && row.advertised === false));
  assert(bridge.some(row => row.name === 'analyzeDeal' && row.advertised));
  assert.deepEqual(bridge.filter(row => row.advertised && !row.implemented).map(row => row.name), []);
  assert(!bridge.some(row => row.name === 'routeInboundCall'));
  assert(aliases.some(row => row.name === 'analyze_deal' && row.canonical_name === 'analyzeDeal'));
  assert(mcp.some(row => row.name === 'pbk_get_quotas'));
  assert(bridge.some(row => row.tier === null && row.requires_approval === null));
});

test('migration and repeat seed preserve approval data and isolate registry permissions', async () => {
  const db = await PGlite.create();
  try {
    await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      CREATE TABLE public.approvals (id text PRIMARY KEY, status text);
      CREATE TABLE public.provider_action_dispatches (approval_id text PRIMARY KEY, status text);
      INSERT INTO public.approvals VALUES ('fixture', 'pending');
      INSERT INTO public.provider_action_dispatches VALUES ('fixture', 'reconciliation_required');`);
    const sql = await read(migration);
    const inserts = await read(seed);
    await db.exec(sql);
    await db.exec(inserts);
    const getRows = () => db.query('SELECT * FROM pbk_governance.tool_registry ORDER BY surface, name');
    const before = (await getRows()).rows;
    assert.equal(before.length, (await collectToolInventory(root)).rows.length);
    await db.exec(inserts);
    assert.deepEqual((await getRows()).rows, before);
    await db.exec("UPDATE pbk_governance.tool_registry SET owner = 'reviewed owner' WHERE surface = 'bridge' AND name = 'telnyx_sms'");
    await db.exec(inserts);
    assert.equal((await db.query("SELECT owner FROM pbk_governance.tool_registry WHERE surface = 'bridge' AND name = 'telnyx_sms'")).rows[0].owner, 'reviewed owner');
    assert.deepEqual((await db.query('SELECT * FROM public.approvals')).rows, [{ id: 'fixture', status: 'pending' }]);
    assert.deepEqual((await db.query('SELECT * FROM public.provider_action_dispatches')).rows,
      [{ approval_id: 'fixture', status: 'reconciliation_required' }]);
    for (const role of ['anon', 'authenticated', 'service_role']) {
      const [permissions] = (await db.query(`SELECT has_schema_privilege($1, 'pbk_governance', 'USAGE') AS access,
        has_table_privilege($1, 'pbk_governance.tool_registry', 'SELECT') AS registry,
        has_table_privilege($1, 'pbk_governance.tool_aliases', 'SELECT') AS aliases`, [role])).rows;
      assert.deepEqual(permissions, { access: false, registry: false, aliases: false });
    }
    await assert.rejects(db.exec("UPDATE pbk_governance.tool_registry SET requires_approval = false WHERE surface = 'bridge' AND name = 'telnyx_sms'"), /check constraint/i);
    await assert.rejects(db.exec("UPDATE pbk_governance.tool_aliases SET canonical_name = 'missing' WHERE surface = 'bridge' AND name = 'analyze_deal'"), /foreign key/i);
  } finally { await db.close(); }
});
