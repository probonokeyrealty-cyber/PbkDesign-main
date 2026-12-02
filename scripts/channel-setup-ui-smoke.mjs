// Isolated local fixture: no production bridge, credentials, provider calls or database.
import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createServer } from 'node:http';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { createChannelSetupService } from './lib/channel-setup.mjs';
import { handleChannelSetupHttp } from './lib/channel-setup-http.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = path.join(root, 'output/playwright/channel-setup');
await mkdir(output, { recursive: true });
const entry = path.join(root, '.pbk-local/channel-setup-20261202/ui-entry.tsx');
await mkdir(path.dirname(entry), { recursive: true });
await writeFile(
  entry,
  `import React from 'react';import{createRoot}from'react-dom/client';import{ChannelSetupPanel}from'../../src/app/components/settings/ChannelSetupPanel';createRoot(document.getElementById('root')!).render(<ChannelSetupPanel/>);`
);
await build({
  entryPoints: [entry],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  jsx: 'automatic',
  outfile: path.join(output, 'fixture.js'),
  define: { 'import.meta.env.DEV': 'true', 'import.meta.env': '{}' },
  logLevel: 'silent',
});
const jobs = new Map();
const store = {
  durable: true,
  async list() {
    return [...jobs.values()].map((j) => structuredClone(j));
  },
  async get(w, id) {
    return jobs.has(id) ? structuredClone(jobs.get(id)) : null;
  },
  async create(j) {
    jobs.set(j.id, structuredClone(j));
    return j;
  },
  async update(j, v) {
    if (jobs.get(j.id)?.version !== v) throw Error('version_conflict');
    jobs.set(j.id, structuredClone(j));
    return j;
  },
};
const service = createChannelSetupService({
  store,
  inspect: async () => ({
    email: {
      state: 'inspected',
      inventoryComplete: true,
      senders: [
        {
          target: 'qa@example.invalid',
          state: 'blocked',
          issue: 'microsoft_user_disabled',
          nextStep: 'Ask your administrator to review this user.',
        },
      ],
    },
    phone: { state: 'inspected', numbers: [] },
    registrar: {
      state: 'handoff_required',
      reason: 'Registrar purchase capabilities need verification.',
    },
    website: {
      state: 'verification_required',
      reason: 'Signed consent mapping is not qualified. Native CRM writes stay blocked.',
    },
  }),
});
const principal = { workspaceId: 'pbk', actor: 'Local fixture admin', role: 'admin' };
let storageAvailable = true,
  routeAvailable = true;
const server = createServer(async (req, res) => {
  try {
    if (req.url?.startsWith('/api/channel-setup/')) {
      let body = '';
      for await (const chunk of req) body += chunk;
      const result = routeAvailable
        ? await handleChannelSetupHttp({
            method: req.method,
            path: req.url.split('?')[0],
            body: body ? JSON.parse(body) : {},
            principal,
            service,
            storageAvailable,
          })
        : { status: 404, body: { ok: false } };
      res.statusCode = result.status;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(result.body));
      return;
    }
    if (req.url?.startsWith('/__channel-setup-preview')) {
      const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"></head><body style="margin:0;padding:16px;background:#0b0f16;color:#e2e8f0;font:14px Arial,sans-serif;box-sizing:border-box"><main id="root" style="max-width:1200px;margin:auto"></main><script type="module" src="/fixture.js"></script></body></html>`;
      res.setHeader('Content-Type', 'text/html');
      res.end(html);
      return;
    }
    if (['/fixture.js', '/fixture.css'].includes(req.url)) {
      res.setHeader('Content-Type', req.url.endsWith('.css') ? 'text/css' : 'text/javascript');
      res.end(await readFile(path.join(output, req.url.slice(1))));
      return;
    }
    res.statusCode = 404;
    res.end('Not found');
  } catch {
    res.statusCode = 500;
    res.end('Fixture unavailable');
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const checks = [];
try {
  const context = await browser.newContext();
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort()
  );
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  for (const width of [320, 390, 951, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto(origin + '/__channel-setup-preview', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Review setup', exact: true }).click();
    await page.getByText('qa@example.invalid', { exact: true }).waitFor();
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
      false
    );
    await page.getByRole('button', { name: 'Review this sender' }).click();
    assert.equal(await page.getByLabel('Sender email address').inputValue(), 'qa@example.invalid');
    assert.equal(
      await page.getByLabel('Sender email address').evaluate((el) => el === document.activeElement),
      true
    );
    await page.screenshot({ path: path.join(output, `setup-${width}.png`), fullPage: true });
    checks.push({ width, overflow: false, repairPrefill: true, focus: true });
  }
  await page.getByRole('button', { name: 'Save setup draft' }).click();
  await page.getByText('Draft saved.', { exact: false }).waitFor();
  assert.equal(jobs.size, 1);
  await page.getByRole('button', { name: 'Save setup draft' }).click();
  assert.equal(jobs.size, 1);
  assert.equal(
    await page.getByRole('button', { name: 'Request current quote' }).isDisabled(),
    true
  );
  await page.getByRole('button', { name: 'Set up something new', exact: true }).click();
  assert.equal(
    await page.getByLabel('What do you want to set up?').inputValue(),
    'domain_purchase'
  );
  assert.equal(
    await page.getByRole('link', { name: 'Open godaddy securely' }).getAttribute('href'),
    'https://www.godaddy.com/domains'
  );
  storageAvailable = false;
  await page.getByRole('button', { name: 'Refresh evidence', exact: true }).click();
  await page.getByText('Saved setup is blocked', { exact: false }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Save setup draft' }).isDisabled(), true);
  routeAvailable = false;
  await page.getByRole('button', { name: 'Refresh evidence', exact: true }).click();
  await page
    .getByText('Guided setup is not available on this bridge yet.', { exact: false })
    .waitFor();
  assert.deepEqual(errors, []);
  checks.push({
    draftSaved: true,
    duplicateReused: true,
    unsupportedQuoteBlocked: true,
    newPath: true,
    storageFailureBlocked: true,
    undeployedBridgeExplained: true,
    pageErrors: errors,
  });
  await writeFile(
    path.join(output, 'checks.json'),
    JSON.stringify(
      {
        checkedAt: new Date().toISOString(),
        isolatedFixture: true,
        noExternalRequests: true,
        checks,
      },
      null,
      2
    )
  );
  console.log(JSON.stringify({ ok: true, checks }));
} finally {
  await browser.close();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}
