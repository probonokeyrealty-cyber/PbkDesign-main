import assert from 'node:assert/strict';
import { test } from 'node:test';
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
