import assert from 'node:assert/strict';
import test from 'node:test';
import { startIsolatedBridge } from './bridge-smoke-isolation.mjs';

test('Calendar requires an active team session and serves a private read-only projection', async () => {
  const bridge = await startIsolatedBridge({ skillManagerSessionFixture: true, startupMs: 30000 });
  try {
    const url = bridge.origin + '/api/calendar?from=2026-11-30&to=2026-12-07';
    const headers = { Authorization: 'Bearer ' + bridge.apiKey };
    const get = (token) => bridge.fetch(url, { headers: { ...headers, 'X-PBK-Team-Token': token } });
    assert.equal((await get('')).status, 401);
    assert.equal((await get(bridge.skillManagerSessions.expired)).status, 401);
    const authorized = { ...headers, 'X-PBK-Team-Token': bridge.skillManagerSessions.ordinary };
    const response = await bridge.fetch(url, { headers: authorized });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control'), /private, no-store/);
    const data = await response.json();
    assert.equal(data.zone, 'America/Los_Angeles');
    assert.equal(data.sources.find((source) => source.id === 'google').status, 'disconnected');
    assert.ok(!data.items.some((item) => item.id.includes('appt-diane-review')));
    assert.equal((await bridge.fetch(bridge.origin + '/api/calendar', { headers: authorized })).status, 400);
    const write = await bridge.fetch(url, { headers: authorized, method: 'POST' });
    assert.equal(write.status, 405);
    assert.equal(write.headers.get('allow'), 'GET');
  } finally {
    await bridge.stop();
  }
});
