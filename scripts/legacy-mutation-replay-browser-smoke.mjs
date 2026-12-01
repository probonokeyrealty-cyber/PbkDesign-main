import assert from 'node:assert/strict';
import { chromium, webkit } from '@playwright/test';
import { getLegacyTransportSource } from './fixtures/legacy-transport.mjs';

const origin = 'https://fixture.netlify.app';
const source = getLegacyTransportSource();
const results = [];
for (const [engine, viewport] of [[chromium, { width: 1366, height: 900 }], [webkit, { width: 390, height: 844 }]]) {
  const browser = await engine.launch();
  try {
    const context = await browser.newContext({ viewport, serviceWorkers: 'block',
      ...(engine === webkit ? { isMobile: true, hasTouch: true } : {}) });
    let mode = 'success';
    let calls = [];
    const blocked = [];
    await context.route('**/*', async route => {
      const request = route.request(); const target = new URL(request.url());
      if (![new URL(origin).hostname, 'bridge-fixture.invalid'].includes(target.hostname)) {
        blocked.push(target.hostname); return route.abort();
      }
      if (target.origin === origin && target.pathname === '/') {
        return route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width"><title>Isolated transport fixture</title><p>Sample transport fixture</p>' });
      }
      calls.push({ url: request.url(), method: request.method() });
      if (mode === 'lost') return route.abort('failed');
      if (mode === 'hold') return;
      if (mode === 'session-change') await page.evaluate(() => { window.fixtureAuthority.teamToken = 'replacement'; });
      const status = ['reject', 'session-change'].includes(mode) || mode === 'read' && target.origin === origin ? 503 : 200;
      const body = mode === 'malformed' ? '{' : JSON.stringify({ ok: true, sample: 'kept' });
      await route.fulfill({ status, contentType: 'application/json', body,
        headers: { 'Access-Control-Allow-Origin': origin } });
    });
    const page = await context.newPage();
    await page.goto(origin);
    await page.evaluate(() => {
      window.fixtureAuthority = { endpoint: location.origin, apiKey: 'fixture-only', teamToken: 'fixture-team' };
      window.fixtureEvents = [];
      window.HOSTED_OPENCLAW_ENDPOINT = 'https://bridge-fixture.invalid';
      window.getOpenClawConfig = () => ({ ...window.fixtureAuthority });
      window.getTeamSession = () => ({ token: window.fixtureAuthority.teamToken });
      window.normalizeOpenClawEndpoint = value => String(value || '').replace(/\/+$/, '');
      window.PBK = { events: { emit: (...args) => window.fixtureEvents.push(args) } };
      localStorage.setItem('fixture-draft', 'keep sample draft');
      localStorage.setItem('fixture-lead', '{"id":"sample","stage":"review"}');
    });
    await page.addScriptTag({ content: source });
    const invoke = () => page.evaluate(async () => {
      try { return { result: await invokeOpenClawTool('fixture_write', { sample: true }) }; }
      catch (error) { return { error: error.message }; }
    });
    assert.deepEqual(await invoke(), { result: { ok: true, sample: 'kept' } });
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], { url: `${origin}/invoke`, method: 'POST' });
    for (const scenario of ['reject', 'lost', 'malformed']) {
      mode = scenario; calls = [];
      assert.match((await invoke()).error, /check.*status.*before.*trying/i);
      assert.deepEqual(calls, [{ url: `${origin}/invoke`, method: 'POST' }]);
      assert.equal(await page.evaluate(() => window.fixtureEvents.length), 1);
    }
    mode = 'reject';
    for (const method of [null, false, 0]) {
      calls = [];
      assert.equal(await page.evaluate(async method =>
        (await fetchWithTimeout(`${location.origin}/invoke`, { method, body: 'sample' })).status, method), 503);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].url, `${origin}/invoke`);
      assert.equal(calls[0].method.toUpperCase(), String(method).toUpperCase());
    }
    mode = 'read'; calls = [];
    assert.equal(await page.evaluate(async () => (await fetchWithTimeout('/state')).status), 200);
    assert.equal(calls.length, 2);
    // Use an absolute PBK URL, as the actual adapter's dispatchers do.
    calls = [];
    assert.equal(await page.evaluate(async () => (await fetchWithTimeout(`${location.origin}/state`)).status), 200);
    assert.deepEqual(calls, [{ url: `${origin}/state`, method: 'GET' },
      { url: 'https://bridge-fixture.invalid/state', method: 'GET' }]);
    mode = 'session-change'; calls = [];
    assert.equal(await page.evaluate(async () => (await fetchWithTimeout(`${location.origin}/state`)).status), 503);
    assert.deepEqual(calls, [{ url: `${origin}/state`, method: 'GET' }]);
    await page.evaluate(() => { window.fixtureAuthority.teamToken = 'fixture-team'; });
    calls = [];
    assert.equal(await page.evaluate(async () => {
      const abort = new AbortController(); abort.abort();
      try { await fetchWithTimeout(`${location.origin}/invoke`, { method: 'POST', signal: abort.signal }); }
      catch (error) { return error.name; }
    }), 'AbortError');
    assert.equal(calls.length, 0);
    mode = 'hold'; calls = [];
    assert.equal(await page.evaluate(async () => {
      const abort = new AbortController();
      const pending = fetchWithTimeout(`${location.origin}/invoke`, { method: 'POST', signal: abort.signal });
      setTimeout(() => abort.abort(), 50);
      try { await pending; } catch (error) { return error.name; }
    }), 'AbortError');
    assert(calls.length <= 1 && calls.every(call => call.url === `${origin}/invoke`));
    const postEvent = () => page.evaluate(async () => {
      try { return { result: await postOpenClawEvent('fixture_event', { sample: true }) }; }
      catch (error) { return { error: error.message }; }
    });
    mode = 'success'; calls = [];
    assert.deepEqual(await postEvent(), { result: { ok: true, sample: 'kept' } });
    assert.deepEqual(calls, [{ url: `${origin}/events`, method: 'POST' }]);
    for (const scenario of ['reject', 'lost', 'malformed']) {
      mode = scenario; calls = [];
      assert.match((await postEvent()).error, /check.*status.*before.*trying/i);
      assert.deepEqual(calls, [{ url: `${origin}/events`, method: 'POST' }]);
    }
    assert.equal(await page.evaluate(() => localStorage.getItem('fixture-draft')), 'keep sample draft');
    assert.equal(await page.evaluate(() => localStorage.getItem('fixture-lead')), '{"id":"sample","stage":"review"}');
    assert.equal(await page.evaluate(() => window.fixtureEvents.length), 1);
    assert.deepEqual(blocked, []);
    results.push({ engine: engine.name(), viewport, mutationReplay: false, sampleDraftPreserved: true });
    await context.close();
  } finally { await browser.close(); }
}
console.log(JSON.stringify({ ok: true, mode: 'isolated-function-fixture', hostedUiVerified: false, results }, null, 2));
