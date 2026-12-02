import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { renderRegistryContract } from './tool-registry-contract.mjs';

const root = new URL('../', import.meta.url);
const bridgeFile = 'scripts/openclaw-local-server.mjs';
const mcpEntry = 'mcp-server/src/index.ts';
const seedFile = 'supabase/seeds/pbk_advisory_tool_registry.sql';
const contractFile = 'supabase/seeds/tool_registry.seed.json';

// These are proposed review tiers, not an assertion that every runtime path enforces them.
const proposedTiers = {
  A: ['getReplyTemplates', 'getToolRiskCatalog'],
  B: ['telnyx_call', 'telnyx_sms', 'sendColdEmail', 'sendDocuSign', 'updateCRM', 'startNurtureSequence'],
  C: ['admin_update_env_var', 'admin_restart_openclaw', 'admin_run_away_worker', 'pbk_kill_switch', 'executeLocalCommand'],
};
const sideEffects = { A: 'read_only', B: 'provider_write', C: 'operator_control' };
const byName = (a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0;

function visit(node, callback) {
  callback(node);
  ts.forEachChild(node, child => visit(child, callback));
}

async function parse(ref, base) {
  return ts.createSourceFile(ref, await readFile(new URL(ref, base), 'utf8'), ts.ScriptTarget.Latest, true);
}

function declaration(file, name) {
  let result;
  for (const stmt of file.statements) {
    if (!ts.isVariableStatement(stmt)) continue;
    for (const d of stmt.declarationList.declarations) {
      if (ts.isIdentifier(d.name) && d.name.text === name) {
        assert(!result, `Duplicate declaration ${name}`);
        result = d.initializer;
      }
    }
  }
  return result;
}

function property(object, key) {
  return object.properties.find(node => node.name?.text === key)?.initializer;
}

function readBridge(file) {
  const list = declaration(file, 'TOOL_NAMES');
  const handlers = declaration(file, 'toolHandlers');
  const risk = declaration(file, 'TOOL_RISK_METADATA');
  assert(list && ts.isArrayLiteralExpression(list));
  assert(handlers && ts.isObjectLiteralExpression(handlers));
  assert(risk && ts.isCallExpression(risk) && ts.isObjectLiteralExpression(risk.arguments[0]));
  const advertised = new Set(list.elements.map(node => {
    assert(ts.isStringLiteral(node), 'Nonliteral advertised bridge tool');
    return node.text;
  }));
  assert.equal(advertised.size, list.elements.length, 'Duplicate advertised bridge tool');
  const declaredRisk = new Map(risk.arguments[0].properties.map(node => {
    assert(ts.isPropertyAssignment(node) && ts.isObjectLiteralExpression(node.initializer));
    const value = property(node.initializer, 'risk');
    const approval = property(node.initializer, 'approvalRequired');
    assert(value && ts.isStringLiteral(value));
    assert(approval && [ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword].includes(approval.kind));
    return [node.name.text, [value.text, approval.kind === ts.SyntaxKind.TrueKeyword]];
  }));
  const rows = [];
  const forwards = new Map();
  for (const node of handlers.properties) {
    assert(ts.isMethodDeclaration(node) && node.name.text, 'Nonstatic bridge tool handler');
    const name = node.name.text;
    const statements = node.body?.statements ?? [];
    const [first, second] = statements;
    const telemetry = first && ts.isExpressionStatement(first) && first.expression;
    const logsOwnName = telemetry && ts.isCallExpression(telemetry) && ts.isIdentifier(telemetry.expression) &&
      telemetry.expression.text === 'recordToolUse' && telemetry.arguments.length === 1 &&
      ts.isStringLiteral(telemetry.arguments[0]) && telemetry.arguments[0].text === name;
    const stmt = statements.length === 1 ? first : statements.length === 2 && logsOwnName ? second : null;
    const expr = stmt && ts.isReturnStatement(stmt) && stmt.expression;
    if (expr && ts.isCallExpression(expr) && ts.isPropertyAccessExpression(expr.expression) &&
      expr.expression.expression.getText(file) === 'toolHandlers' && node.parameters.length === 1 &&
      expr.arguments.length === 1 && expr.arguments[0].getText(file) === node.parameters[0].name.getText(file)) {
      forwards.set(name, expr.expression.name.text);
    }
    const [declared_risk = null, declared_approval_required = null] = declaredRisk.get(name) || [];
    rows.push({ surface: 'bridge', name, advertised: advertised.has(name), implemented: true, owner: 'bridge',
      source_ref: `${bridgeFile}#toolHandlers.${name}`, declared_risk, declared_approval_required, schema: null });
  }
  const names = new Set(rows.map(row => row.name));
  assert.equal(rows.length, names.size, 'Duplicate bridge handler');
  for (const name of Object.values(proposedTiers).flat()) {
    assert(names.has(name), `Proposed tier names a missing handler: ${name}`);
  }
  function canonical(name, seen = new Set()) {
    assert(names.has(name), `Alias points to a missing handler: ${name}`);
    assert(!seen.has(name), `Alias cycle at ${name}`);
    seen.add(name);
    return forwards.has(name) ? canonical(forwards.get(name), seen) : name;
  }
  for (const row of rows) {
    const tier = Object.keys(proposedTiers).find(key => proposedTiers[key].includes(canonical(row.name))) ?? null;
    Object.assign(row, { tier, side_effect_class: sideEffects[tier] || 'unknown', requires_approval: tier === null ? null : tier !== 'A' });
  }
  for (const name of new Set([...advertised, ...declaredRisk.keys()])) {
    if (names.has(name)) continue;
    const [declared_risk = null, declared_approval_required = null] = declaredRisk.get(name) || [];
    rows.push({ surface: 'bridge', name, advertised: advertised.has(name), implemented: false, owner: 'bridge',
      source_ref: `${bridgeFile}#${advertised.has(name) ? 'TOOL_NAMES' : 'TOOL_RISK_METADATA'}`, tier: null,
      side_effect_class: 'unknown', requires_approval: null, declared_risk, declared_approval_required, schema: null });
  }
  return { rows: rows.sort(byName), aliases: [...forwards.keys()].map(name => ({ surface: 'bridge', name, canonical_name: canonical(name) })).sort(byName) };
}

async function readMcp(base) {
  const entry = await parse(mcpEntry, base);
  const modules = entry.statements.filter(ts.isImportDeclaration).map(node => node.moduleSpecifier.text)
    .filter(ref => /^\.\/tools\/[a-z]+\.js$/.test(ref));
  assert(modules.length, 'No MCP tool registration imports');
  const rows = [];
  for (const module of modules) {
    const ref = `mcp-server/src/${module.slice(2).replace(/\.js$/, '.ts')}`;
    const file = await parse(ref, base);
    const bucket = module.split('/').at(-1).replace(/\.js$/, '');
    let providerAdminSchema;
    function add(name, schema) {
      assert(ts.isStringLiteral(name), `Unrecognized dynamic MCP tool name in ${ref}`);
      assert(schema, `Missing MCP input schema for ${name.text}`);
      const expression = schema.getText(file).replaceAll('\r\n', '\n');
      const symbol = ts.isPropertyAccessExpression(schema) && ts.isIdentifier(schema.expression) && schema.expression.text;
      const definition = symbol ? declaration(file, symbol) : schema;
      assert(definition, `Missing MCP input schema declaration: ${symbol}`);
      const declaration_sha256 = createHash('sha256').update(definition.getText(file).replaceAll('\r\n', '\n')).digest('hex');
      rows.push({ surface: 'mcp', name: name.text, advertised: true, implemented: true, owner: `mcp:${bucket}`,
        source_ref: `${ref}#${name.text}`, tier: null, side_effect_class: 'unknown', requires_approval: null,
        declared_risk: null, declared_approval_required: null,
        schema: { format: 'zod_source', source: symbol ? `${ref}#${symbol}` : ref, expression, declaration_sha256 } });
    }
    const adminCalls = [];
    visit(file, node => {
      if (!ts.isCallExpression(node)) return;
      if (node.expression.getText(file) === 'server.registerTool') {
        const [name, config] = node.arguments;
        assert(config && ts.isObjectLiteralExpression(config), `Nonstatic MCP tool config in ${ref}`);
        const schema = property(config, 'inputSchema');
        if (bucket === 'admin' && ts.isIdentifier(name) && name.text === 'name') {
          assert(!providerAdminSchema, 'Duplicate dynamic admin registration');
          providerAdminSchema = schema;
        } else add(name, schema);
      }
      if (bucket === 'admin' && node.expression.getText(file) === 'registerProviderAdminTool') adminCalls.push(node.arguments[1]);
    });
    for (const name of adminCalls) add(name, providerAdminSchema);
  }
  assert.equal(new Set(rows.map(row => row.name)).size, rows.length, 'Duplicate MCP registration');
  return rows.sort(byName);
}

export async function collectToolInventory(base = root) {
  const bridge = readBridge(await parse(bridgeFile, base));
  return { rows: [...bridge.rows, ...await readMcp(base)], aliases: bridge.aliases };
}

const columns = ['surface', 'name', 'advertised', 'implemented', 'owner', 'source_ref', 'tier', 'side_effect_class', 'requires_approval', 'declared_risk', 'declared_approval_required', 'schema'];
function literal(value) {
  if (value === null) return 'NULL';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'object') return `${literal(JSON.stringify(value))}::jsonb`;
  assert(typeof value === 'string' && !value.includes('\0'));
  return `E'${value.replaceAll('\\', '\\\\').replaceAll("'", "''")}'`;
}

function append(table, fields, rows) {
  assert(rows.length, `No seed rows for ${table}`);
  const values = rows.map(row => `  (${fields.map(key => literal(row[key])).join(', ')})`);
  return `INSERT INTO pbk_governance.${table} (${fields.join(', ')}) VALUES\n${values.join(',\n')}\nON CONFLICT (surface, name) DO NOTHING;\n`;
}

export function renderToolRegistrySeed({ rows, aliases }) {
  return '-- Generated by node scripts/tool-registry-seed.mjs --write. Advisory metadata only.\n' +
    '-- No runtime authorization or dispatch behavior is changed by these rows.\n\nBEGIN;\n\n' +
    append('tool_registry', columns, rows) + '\n' +
    append('tool_aliases', ['surface', 'name', 'canonical_name'], aliases) + '\nCOMMIT;\n';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const inventory = await collectToolInventory();
  const sql = renderToolRegistrySeed(inventory);
  const target = new URL(seedFile, root);
  const contract = new URL(contractFile, root);
  if (process.argv[2] === '--write') {
    await mkdir(new URL('.', target), { recursive: true });
    await writeFile(target, sql);
    await writeFile(contract, renderRegistryContract(inventory));
  } else {
    assert.equal((await readFile(target, 'utf8')).replaceAll('\r\n', '\n'), sql,
      'Tool seed is stale; regenerate with --write after reviewing metadata.');
    assert.equal((await readFile(contract, 'utf8')).replaceAll('\r\n', '\n'), renderRegistryContract(inventory),
      'Tool registry contract is stale; regenerate with --write and review its metadata and exclusions.');
  }
  const counts = { bridge: 0, mcp: 0, aliases: inventory.aliases.length, unclassified: 0,
    advertisedWithoutHandler: inventory.rows.filter(row => row.advertised && !row.implemented).map(row => row.name) };
  for (const row of inventory.rows) { counts[row.surface]++; if (row.tier === null) counts.unclassified++; }
  console.log(JSON.stringify(counts));
}
