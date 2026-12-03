import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { before, after, test } from 'node:test';
import { build } from 'esbuild';
import { chromium, webkit, expect } from '@playwright/test';

let server, origin, bundle;
const browsers = new Map();
const connections = new Set();
const discardedResponses = new Map();
before(async () => {
  const result = await build({
    stdin: { contents: `import * as api from './src/app/utils/deployVersion'; window.fixture = { api };`,
      resolveDir: process.cwd(), loader: 'ts' },
    bundle: true, write: false, format: 'iife', platform: 'browser',
    define: { 'import.meta.env.PROD': 'true', __PBK_BUILD_ID__: JSON.stringify('sample-old-build') },
  });
  bundle = result.outputFiles[0].text;
  server = createServer((req, res) => {
    if (req.method !== 'GET') { res.writeHead(403); res.end(); return; }
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/sample-probe-status') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ closed: discardedResponses.get(url.searchParams.get('probe')) === true }));
      return;
    }
    if (req.url === '/fixture.js') {
      res.setHeader('Content-Type', 'text/javascript'); res.end(bundle); return;
    }
    if (req.url?.startsWith('/pbk-build-manifest.json')) {
      const mode = url.searchParams.get('sample-stall');
      if (mode === 'headers') return;
      if (mode === 'rejected' || mode === 'html') {
        const probe = url.searchParams.get('probe');
        discardedResponses.set(probe, false);
        res.on('close', () => discardedResponses.set(probe, true));
        res.statusCode = mode === 'rejected' ? 503 : 200;
        res.setHeader('Content-Type', mode === 'rejected' ? 'application/json' : 'text/html');
        res.write(mode === 'rejected' ? '{"error":' : '<html>');
        return;
      }
      res.setHeader('Content-Type', 'application/json');
      if (mode === 'body') { res.write('{"buildId":'); return; }
      res.end(JSON.stringify({ buildId: 'sample-old-build' })); return;
    }
    res.setHeader('Content-Type', 'text/html');
    res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
      <title>PBK synthetic reload safety</title><main><h1>Sample workspace</h1><div id="work"></div>
      <output role="status"></output></main><script>
      window.addEventListener('pbk:ui-toast', e => document.querySelector('output').textContent = e.detail.title + '. ' + e.detail.desc);
      </script><script src="/fixture.js"></script>`);
  });
  server.on('connection', socket => {
    connections.add(socket);
    socket.on('close', () => connections.delete(socket));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  browsers.set('chromium', await chromium.launch());
  browsers.set('webkit', await webkit.launch());
});
after(async () => {
  for (const browser of browsers.values()) await browser.close();
  for (const socket of connections) socket.destroy();
  if (server) await new Promise(resolve => server.close(resolve));
});

for (const [engine, width] of [['chromium', 1440], ['webkit', 390], ['webkit', 320]]) {
  async function sample(run) {
    const context = await browsers.get(engine).newContext({ viewport: { width, height: 844 } });
    const page = await context.newPage();
    const writes = [], unexpected = [];
    try {
      await page.route('**/*', route => {
        const request = route.request();
        if (new URL(request.url()).origin !== origin) { unexpected.push(request.method()); return route.abort(); }
        if (request.method() !== 'GET') { writes.push(request.method()); return route.abort(); }
        return route.continue();
      });
      await page.goto(origin, { timeout: 20000 });
      await page.waitForFunction(() => Boolean(window.fixture), undefined, { timeout: 20000 });
      await run(page);
      assert.deepEqual(writes, []);
      assert.deepEqual(unexpected, []);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    } finally { await context.close(); }
  }

  test(`${engine} ${width}: published update leaves an open form and its exact text untouched`, { timeout: 20000 }, () => sample(async page => {
    await page.evaluate(() => {
      document.getElementById('work').innerHTML = '<form role="dialog" aria-label="Create lead"><label>Seller notes<textarea></textarea></label></form>';
    });
    await page.getByRole('textbox', { name: 'Seller notes' }).fill('  Synthetic unsaved notes\nKeep the exact spacing.  ');
    await page.evaluate(async () => {
      window.fixture.api.installPbkDeployGuard();
      await window.fixture.api.checkForNewDeploy('startup');
    });
    await page.route('**/pbk-build-manifest.json*', route => route.fulfill({ json: { buildId: 'sample-new-build' } }));
    assert.equal(await page.evaluate(() => window.fixture.api.checkForNewDeploy('sample-update')), false);
    await expect(page.getByRole('status')).toContainText('Finish your open work before refreshing');
    await expect(page.getByRole('textbox')).toHaveValue('  Synthetic unsaved notes\nKeep the exact spacing.  ');
    assert.equal(await page.evaluate(() => Object.keys(sessionStorage).filter(key => key.startsWith('pbk:deploy-refresh:')).length), 0);
    assert.equal(await page.evaluate(() => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event); return event.defaultPrevented;
    }), true);
    await page.evaluate(() => { document.getElementById('work').textContent = ''; });
  }));

  test(`${engine} ${width}: a late-opened draft cancels the scheduled reload`, { timeout: 20000 }, () => sample(async page => {
    const navigations = [];
    page.on('framenavigated', frame => { if (frame === page.mainFrame()) navigations.push(frame.url()); });
    const scheduled = await page.evaluate(() => {
      const started = window.fixture.api.reloadForCurrentDeploy('sample-race');
      document.getElementById('work').innerHTML = '<textarea aria-label="Unsent message">Synthetic unsent message</textarea>';
      return started;
    });
    assert.equal(scheduled, true);
    await expect(page.getByRole('status')).toContainText('Refresh paused');
    assert.deepEqual(navigations, []);
    await expect(page.getByRole('textbox')).toHaveValue('Synthetic unsent message');
    assert.equal(await page.evaluate(() => Object.keys(sessionStorage).filter(key => key.startsWith('pbk:deploy-refresh:')).length), 0);
  }));

  test(`${engine} ${width}: an idle page retains one-time stale-file recovery`, { timeout: 20000 }, () => sample(async page => {
    await Promise.all([
      page.waitForEvent('framenavigated', { predicate: frame => frame === page.mainFrame(), timeout: 20000 }),
      page.evaluate(() => window.fixture.api.reloadForCurrentDeploy('sample-idle')),
    ]);
    await page.waitForFunction(() => Boolean(window.fixture), undefined, { timeout: 20000 });
    assert.equal(await page.evaluate(() => window.fixture.api.reloadForCurrentDeploy('sample-idle')), false);
  }));

  test(`${engine} ${width}: closed React drafts remain protected without mounted fields`, { timeout: 20000 }, () => sample(async page => {
    assert.equal(await page.evaluate(() => {
      document.getElementById('work').setAttribute('data-pbk-unsaved-work', 'true');
      return window.fixture.api.reloadForCurrentDeploy('sample-closed-draft');
    }), false);
    await expect(page.getByRole('status')).toContainText('Refresh paused');
    assert.equal(await page.evaluate(() => Object.keys(sessionStorage).filter(key => key.startsWith('pbk:deploy-refresh:')).length), 0);
  }));

  test(`${engine} ${width}: preload failures stay visible and cannot release a draft hold`, { timeout: 20000 }, () => sample(async page => {
    await page.evaluate(async () => {
      window.fixture.api.installPbkDeployGuard();
      await window.fixture.api.checkForNewDeploy('startup');
    });
    assert.equal(await page.evaluate(() => {
      const event = new Event('vite:preloadError', { cancelable: true });
      window.dispatchEvent(event);
      document.getElementById('work').innerHTML = '<textarea>Unsent sample draft</textarea>';
      return event.defaultPrevented;
    }), false);
    await expect(page.getByRole('status')).toContainText('Refresh paused');
    await page.evaluate(() => { document.getElementById('work').textContent = ''; });
    assert.equal(await page.evaluate(() => window.fixture.api.reloadForCurrentDeploy('react-boundary-chunk-error')), false);
    assert.equal(await page.evaluate(() => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event); return event.defaultPrevented;
    }), true);
  }));

  for (const mode of ['headers', 'body']) {
    test(`${engine} ${width}: stalled version ${mode} cannot hold route loading`, { timeout: 20000 }, () => sample(async page => {
      const probes = [];
      page.on('request', request => {
        if (new URL(request.url()).pathname === '/pbk-build-manifest.json') probes.push(request.method());
      });
      await page.route('**/pbk-build-manifest.json*', route =>
        route.continue({ url: `${origin}/pbk-build-manifest.json?sample-stall=${mode}` }));
      const outcome = await page.evaluate(async () => {
        const start = performance.now();
        const loaded = await window.fixture.api.loadCurrentRoute(async () => 'sample route remained available');
        return { loaded, elapsed: performance.now() - start };
      });
      assert.equal(outcome.loaded, 'sample route remained available');
      assert(outcome.elapsed >= 1800 && outcome.elapsed < 5000, 'Optional version reads must settle near their two-second cap');
      assert.deepEqual(probes, ['GET'], 'The optional probe must not retry or write');
      assert.equal(await page.evaluate(() => Object.keys(sessionStorage).filter(key => key.startsWith('pbk:deploy-refresh:')).length), 0);
    }));
  }

  for (const mode of ['rejected', 'html']) {
    test(`${engine} ${width}: discarded ${mode} response connections are closed`, { timeout: 20000 }, () => sample(async page => {
      const probe = `${engine}-${width}-${mode}`;
      await page.route('**/pbk-build-manifest.json*', route => route.continue({
        url: `${origin}/pbk-build-manifest.json?sample-stall=${mode}&probe=${probe}`,
      }));
      assert.equal(await page.evaluate(() => window.fixture.api.loadCurrentRoute(async () => 'sample route stayed open')),
        'sample route stayed open');
      await expect.poll(() => page.evaluate(async probe => {
        const response = await fetch(`/sample-probe-status?probe=${encodeURIComponent(probe)}`);
        return (await response.json()).closed;
      }, probe)).toBe(true);
    }));
  }
}
