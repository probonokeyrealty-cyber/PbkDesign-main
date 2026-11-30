import assert from 'node:assert/strict';
import { before, after, test } from 'node:test';
import { readFile, mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { chromium, webkit, expect } from '@playwright/test';
import { compile } from '@tailwindcss/node';
import { Scanner } from '@tailwindcss/oxide';
import { build } from 'esbuild';
import { reviewSavedAnalyzer } from './saved-analyzer-review.mjs';
import { hashAnalyzerContext } from './agent-context-resolver.mjs';
import { scope, asOf, profile } from './fixtures/analyzer-claims.mjs';
let server, origin, responses;
const shots = 'output/playwright/analyzer-claims';
before(async () => {
  await mkdir(shots, { recursive: true });
  responses = {};
  for (const kind of ['ready', 'partial', 'snapshot']) {
    const row = profile(); row.scenarios[0].name = '<img src=x onerror=alert(1)> $999999';
    if (kind === 'partial') { row.comps = null; row.scenarios = []; row.analysis = null; }
    const result = await reviewSavedAnalyzer({ staffScope: scope, enabled: true, leadId: row.id, asOf }, { now: () => 0,
      store: { readProfile: async () => row, recordSnapshot: async c => {
        if (kind === 'snapshot') throw Error('Synthetic snapshot error');
        return { contextId: c.contextId, contextHash: hashAnalyzerContext(c) };
      } } });
    responses[kind] = { ok: true, answer: result.answer, suggestions: [], usedIntent: 'saved_analyzer_review', toolPlan: null,
      toolResult: { ok: Boolean(result.snapshot), result: 'ava_analyzer_review', status: result.status,
        writeMode: 'read_only', providerWrite: false, verification: result.verification, artifactRefs: result.artifactRefs, gaps: result.gaps } };
  }
  const failed = await reviewSavedAnalyzer({ staffScope: scope, enabled: true, leadId: 'lead-fixture', asOf }, {
    store: { readProfile: async () => profile() }, now: (() => { let n = -100; return () => (n += 100); })(),
  });
  responses.verification = { ok: true, answer: failed.answer, suggestions: [], toolPlan: null, toolResult: { status: failed.status, providerWrite: false } };
  const bundle = await build({ stdin: { contents: `import React from 'react';import {createRoot} from 'react-dom/client';
    import {MemoryRouter} from 'react-router';import {AvaChat} from './src/app/routes/AvaChat';
    createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={['/ava-chat?leadId=lead-fixture']}><main className="h-dvh"><AvaChat/></main></MemoryRouter>);`,
    resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false, format: 'iife', jsx: 'automatic', platform: 'browser',
    plugins: [{ name: 'isolated-claims-ui', setup(b) {
      b.onResolve({ filter: /(?:runtimeBridge|useRuntimeSnapshot)$/ }, ({ path }) => ({ path: path.split('/').at(-1), namespace: 'claims-fixture' }));
      b.onLoad({ filter: /./, namespace: 'claims-fixture' }, ({ path }) => ({ resolveDir: process.cwd(), contents: path === 'useRuntimeSnapshot'
        ? 'const refresh=async()=>{};export const useRuntimeSnapshot=()=>({snapshot:null,refresh});'
        : `import {readAvaChatResponse} from './src/app/utils/avaChatStream';
          export class RuntimeBridgeError extends Error {}
          export const fetchDesktopSidecarStatusRequest=async()=>({ok:true,connected:true});
          export const fetchLocalCommandsRequest=async()=>({ok:true,commands:[]});
          export const streamAvaAssistantChatRequest=(payload,{signal,onAnswer})=>{
            const body=new ReadableStream({start(controller){window.fixture.streams.push({payload,signal,
              resolve(value){try {controller.enqueue(new TextEncoder().encode('event: done\\ndata: '+JSON.stringify(value)+'\\n\\n'));controller.close();}catch{}}
            });}});
            return readAvaChatResponse(new Response(body,{headers:{'Content-Type':'text/event-stream'}}),{signal,onAnswer});
          };
          export const queueLocalCommandRequest=()=>window.fixture.blocked('queue');
          export const updateApprovalDecision=()=>window.fixture.blocked('approval');
          export const bridgeBlobRequest=()=>window.fixture.blocked('voice');` }));
    } }] });
  const stylesheet = await compile(`@import './src/styles/tailwind.css';@import './src/styles/theme.css';
    @import './src/styles/pbk-tokens.css';@import './src/styles/pbk-components.css';`, { base: process.cwd(), onDependency() {} });
  const scanner = new Scanner({});
  const files = ['src/app/routes/AvaChat.tsx', 'src/components/pbk/index.tsx'];
  const contents = [];
  for (const path of files) contents.push({ content: await readFile(path, 'utf8'), extension: 'tsx' });
  const css = stylesheet.build(scanner.scanFiles([...contents, { content: '<main className="h-dvh">', extension: 'tsx' }]));
  server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/fixture.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(bundle.outputFiles[0].text); }
    else if (url.pathname === '/fixture.css') { res.setHeader('Content-Type', 'text/css'); res.end(css); }
    else if (url.pathname === '/ava-chat') { res.setHeader('Content-Type', 'text/html'); res.end('<!doctype html><html class="dark"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><body style="margin:0"><div id="root"></div><script src="/fixture.js"></script></body></html>'); }
    else res.writeHead(404).end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = 'http://127.0.0.1:' + server.address().port;
});
after(async () => { if (server) await new Promise(resolve => server.close(resolve)); });

for (const [engineName, engine, widths] of [['chromium', chromium, [1440, 390, 320]], ['webkit', webkit, [390, 320]]]) {
  for (const width of widths) test(`${engineName} ${width}px renders verified and gap answers without changing drafts or permitting actions`, async () => {
    const browser = await engine.launch();
    try {
      const page = await browser.newPage({ viewport: { width, height: width > 500 ? 960 : 844 } });
      const errors = [], forbidden = [], actions = [];
      await page.exposeFunction('recordFixtureAction', action => { actions.push(action); });
      page.on('pageerror', e => errors.push(e.message));
      await page.routeWebSocket('**/*', ws => ws.close());
      await page.route('**/*', route => {
        const req = route.request(), url = new URL(req.url());
        if (url.origin !== origin || req.method() !== 'GET' || !['/ava-chat', '/fixture.js', '/fixture.css'].includes(url.pathname)) {
          forbidden.push([req.method(), url.pathname]); return route.abort();
        }
        return route.continue();
      });
      await page.addInitScript(() => {
        if (!sessionStorage.getItem('qa-claims-fixture-seeded')) {
          localStorage.setItem('pbk:fixture:lead-sentinel', 'unchanged lead');
          sessionStorage.setItem('pbk:local:analyzer:current-deal:session', '{"draft":"unchanged"}');
          sessionStorage.setItem('qa-claims-fixture-seeded', '1');
        }
        window.fixture = { streams: [], actions: [], blocked(action) {
          this.actions.push(action); void window.recordFixtureAction(action); throw Error('Forbidden action');
        } };
        window.SpeechRecognition = class { start() { window.fixture.blocked('microphone'); } };
      });
      await page.goto(origin + '/ava-chat?leadId=lead-fixture');
      const composer = page.getByRole('textbox', { name: 'Ask Ava anything' });
      const ask = async kind => {
        await composer.fill('Review saved Analyzer evidence for this lead.');
        await page.getByRole('button', { name: 'Send to Ava', exact: true }).click();
        await expect(page.getByRole('button', { name: 'Stop Ava response' })).toBeVisible();
        await page.evaluate(response => window.fixture.streams.at(-1).resolve(response), responses[kind]);
        await expect(page.getByRole('button', { name: 'Stop Ava response' })).toHaveCount(0);
      };
      await ask('ready');
      await expect(page.getByText(/ATTOM recorded sale/)).toContainText('$250,000');
      await expect(page.getByText(/ATTOM recorded sale/)).toContainText('$309,900');
      assert.equal(await page.locator('img[src="x"]').count(), 0);
      assert.doesNotMatch(await page.locator('main').innerText(), /999999|pbk\.analyzer-claims\.v1|"contextHash"/);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.screenshot({ path: `${shots}/${engineName}-${width}-ready.png`, fullPage: true });
      for (const kind of ['partial', 'snapshot', 'verification']) {
        await ask(kind);
        await expect(page.getByText(responses[kind].answer, { exact: true })).toBeVisible();
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      }
      await composer.fill('Review saved Analyzer evidence for this lead.');
      await page.getByRole('button', { name: 'Send to Ava', exact: true }).click();
      await page.getByRole('button', { name: 'Stop Ava response' }).click();
      await page.evaluate(response => window.fixture.streams.at(-1).resolve({ ...response, answer: 'LATE FIXTURE ANSWER $999999' }), responses.ready);
      await expect(page.getByText('LATE FIXTURE ANSWER $999999', { exact: true })).toHaveCount(0);
      assert.deepEqual(await page.evaluate(() => [localStorage.getItem('pbk:fixture:lead-sentinel'),
        sessionStorage.getItem('pbk:local:analyzer:current-deal:session'), window.fixture.actions]), ['unchanged lead', '{"draft":"unchanged"}', []]);
      assert.deepEqual(actions, []);
      await page.reload();
      await expect(composer).toBeVisible();
      assert.deepEqual(await page.evaluate(() => [localStorage.getItem('pbk:fixture:lead-sentinel'),
        sessionStorage.getItem('pbk:local:analyzer:current-deal:session'), window.fixture.actions]), ['unchanged lead', '{"draft":"unchanged"}', []]);
      assert.deepEqual(errors, []); assert.deepEqual(forbidden, []);
      await page.screenshot({ path: `${shots}/${engineName}-${width}-recovery.png`, fullPage: true });
      await page.evaluate(() => sessionStorage.setItem('pbk:local:analyzer:current-deal:session', '{"draft":"fixture mutation probe"}'));
      await page.reload();
      await expect(composer).toBeVisible();
      assert.equal(await page.evaluate(() => sessionStorage.getItem('pbk:local:analyzer:current-deal:session')),
        '{"draft":"fixture mutation probe"}', 'The fixture must not repair mutated storage during reload');
      assert.deepEqual(actions, []);
    } finally { await browser.close(); }
  });
}
