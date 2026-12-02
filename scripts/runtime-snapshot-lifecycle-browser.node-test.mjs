import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { build } from 'esbuild';
import { chromium, webkit, expect } from '@playwright/test';

let server, origin;
const browsers = [];

before(async () => {
  const bundle = await build({
    stdin: {
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import { flushSync } from 'react-dom';
        import { useRuntimeSnapshot } from './src/app/hooks/useRuntimeSnapshot';
        window.fixture = { handshakes: [], sockets: [] };
        class SampleSocket {
          static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
          readyState = 1;
          constructor(url) { this.url = url; window.fixture.sockets.push(this); }
          close() { this.readyState = 3; }
          emit(snapshot) { this.onmessage?.({ data: JSON.stringify({ type: 'state', snapshot }) }); }
        }
        window.WebSocket = SampleSocket;
        const root = createRoot(document.getElementById('root'));
        function Consumer({ id }) {
          const { snapshot } = useRuntimeSnapshot(600000);
          return <output data-consumer={id}>{snapshot?.marker || 'initial'}</output>;
        }
        window.mountConsumers = count => flushSync(() => root.render(
          <>{Array.from({ length: count }, (_, id) => <Consumer key={id} id={id} />)}</>
        ));
      `,
      resolveDir: process.cwd(),
      loader: 'tsx',
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    jsx: 'automatic',
    plugins: [
      {
        name: 'sample-transport-only',
        setup(builder) {
          builder.onResolve({ filter: /\/utils\/runtimeBridge$/ }, () => ({
            path: 'runtime',
            namespace: 'sample',
          }));
          builder.onLoad({ filter: /.*/, namespace: 'sample' }, () => ({
            contents: `
        export const fetchRuntimeState = async () => ({ marker: 'initial' });
        export const fetchRuntimeQuotas = async () => ({});
        export const fetchRuntimeToolingStatus = async () => ({});
        export const buildRuntimeWebSocketUrl = path => 'ws://127.0.0.1:1' + path;
        export const createRuntimeStateStreamSessionRequest = () => new Promise((resolve, reject) => {
          window.fixture.handshakes.push({ resolve, reject });
        });
      `,
          }));
        },
      },
    ],
  });
  server = createServer((req, res) => {
    res.setHeader('Content-Type', req.url === '/fixture.js' ? 'text/javascript' : 'text/html');
    res.end(
      req.url === '/fixture.js'
        ? bundle.outputFiles[0].text
        : '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script src="/fixture.js"></script>'
    );
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  browsers.push(await chromium.launch());
  browsers.push(await webkit.launch());
});

after(async () => {
  for (const browser of browsers) await browser.close();
  if (server) await new Promise((resolve) => server.close(resolve));
});

const settle = (page) => page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 0)));
async function mount(page, count) {
  await page.evaluate((count) => window.mountConsumers(count), count);
  await settle(page);
}
async function resolveHandshake(page, index) {
  await page.evaluate(
    (index) =>
      window.fixture.handshakes[index].resolve({
        ok: true,
        session: { wsUrl: 'ws://127.0.0.1:1/sample-' + index },
      }),
    index
  );
  await settle(page);
}

for (const [engine, width] of [
  ['chromium', 1440],
  ['webkit', 390],
]) {
  async function sample(run) {
    const browser = browsers.find((browser) => browser.browserType().name() === engine);
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    try {
      await page.route('**/*', (route) =>
        new URL(route.request().url()).origin === origin ? route.continue() : route.abort()
      );
      await page.goto(origin);
      await page.evaluate(() => {
        localStorage.setItem('pbk:compose:draft', 'Unsent fictional draft');
        localStorage.setItem('pbk:test:cache', 'Existing sample cache');
      });
      await run(page);
      assert.deepEqual(
        await page.evaluate(() => ({
          draft: localStorage.getItem('pbk:compose:draft'),
          cache: localStorage.getItem('pbk:test:cache'),
        })),
        { draft: 'Unsent fictional draft', cache: 'Existing sample cache' }
      );
    } finally {
      await page.close();
    }
  }

  test(`${engine}: a late handshake cannot open a socket after the last consumer leaves`, () =>
    sample(async (page) => {
      await mount(page, 1);
      await mount(page, 0);
      await resolveHandshake(page, 0);
      assert.equal(await page.evaluate(() => window.fixture.sockets.length), 0);
    }));

  test(`${engine}: remount keeps one owned socket when the old handshake finishes last`, () =>
    sample(async (page) => {
      await mount(page, 1);
      await mount(page, 0);
      await mount(page, 1);
      await resolveHandshake(page, 1);
      await resolveHandshake(page, 0);
      assert.equal(
        await page.evaluate(() => window.fixture.sockets.filter((s) => s.readyState < 2).length),
        1
      );
      await mount(page, 0);
      assert.equal(
        await page.evaluate(() => window.fixture.sockets.filter((s) => s.readyState < 2).length),
        0
      );
    }));

  test(`${engine}: a retired socket cannot publish stale snapshots into the new consumer`, () =>
    sample(async (page) => {
      await mount(page, 1);
      await resolveHandshake(page, 0);
      await mount(page, 0);
      await mount(page, 1);
      await resolveHandshake(page, 1);
      await page.evaluate(() => window.fixture.sockets[1].emit({ marker: 'current sample' }));
      await expect(page.locator('output')).toHaveText('current sample');
      await page.evaluate(() => window.fixture.sockets[0].emit({ marker: 'stale foreign sample' }));
      await settle(page);
      await expect(page.locator('output')).toHaveText('current sample');
    }));

  test(`${engine}: subscribers share the current stream and the final cleanup closes it`, () =>
    sample(async (page) => {
      await mount(page, 2);
      assert.equal(await page.evaluate(() => window.fixture.handshakes.length), 1);
      await resolveHandshake(page, 0);
      await mount(page, 1);
      await page.evaluate(() => window.fixture.sockets[0].emit({ marker: 'shared sample' }));
      await expect(page.locator('output')).toHaveText('shared sample');
      assert.equal(
        await page.evaluate(() => window.fixture.sockets.filter((s) => s.readyState < 2).length),
        1
      );
      await mount(page, 0);
      assert.equal(
        await page.evaluate(() => window.fixture.sockets.filter((s) => s.readyState < 2).length),
        0
      );
    }));

  test(`${engine}: a retired handshake rejection cannot clear the current startup lock`, () =>
    sample(async (page) => {
      await mount(page, 1);
      await mount(page, 0);
      await mount(page, 1);
      await page.evaluate(() =>
        window.fixture.handshakes[0].reject(new Error('Sample retired handshake'))
      );
      await settle(page);
      await mount(page, 2);
      assert.equal(await page.evaluate(() => window.fixture.handshakes.length), 2);
      await resolveHandshake(page, 1);
      assert.equal(
        await page.evaluate(() => window.fixture.sockets.filter((s) => s.readyState < 2).length),
        1
      );
    }));

  test(`${engine}: a current socket close still reconnects and delivers fresh state`, () =>
    sample(async (page) => {
      await mount(page, 1);
      await resolveHandshake(page, 0);
      await page.evaluate(() => {
        const socket = window.fixture.sockets[0];
        socket.readyState = 3;
        socket.onclose();
      });
      await expect.poll(() => page.evaluate(() => window.fixture.handshakes.length)).toBe(2);
      await resolveHandshake(page, 1);
      await page.evaluate(() => window.fixture.sockets[1].emit({ marker: 'reconnected sample' }));
      await expect(page.locator('output')).toHaveText('reconnected sample');
      assert.equal(
        await page.evaluate(() => window.fixture.sockets.filter((s) => s.readyState < 2).length),
        1
      );
    }));
}
