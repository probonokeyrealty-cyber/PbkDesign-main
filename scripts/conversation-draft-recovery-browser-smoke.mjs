import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { chromium, webkit, devices, expect as baseExpect } from '@playwright/test';
import { preview } from 'vite';
import { lead, thread, inboxFixture } from './fixtures/real-estate-inbox-copy.mjs';

const artifacts = resolve('.pbk-local/conversation-draft-recovery');
mkdirSync(artifacts, { recursive: true });
const expect = baseExpect.configure({ timeout: 20_000 });
const buildDir = process.argv.find(arg => arg.startsWith('--build='))?.slice('--build='.length) || '.pbk-local/conversation-draft-recovery-build';
let proof = { changedRecipient: false, writes: [] };
const server = await preview({ envDir: artifacts,
  build: { outDir: resolve(buildDir) },
  preview: { host: '127.0.0.1', port: 0 },
  plugins: [{ name: 'synthetic-draft-proof-api', configurePreviewServer(server) {
    server.middlewares.use((req, res, next) => {
      const path = new URL(req.url, 'http://127.0.0.1').pathname;
      if (!/^\/(api\/|state(?:\/|$)|health$|events$|invoke$)/.test(path)) return next();
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      const recommendation = path === `/api/conversations/${thread.id}/sender-recommendation` && req.method === 'POST';
      if (!['GET', 'HEAD'].includes(req.method) && !recommendation) {
        if (path !== '/api/state/stream/session' && !path.startsWith('/api/auth/')) proof.writes.push([req.method, path]);
        res.statusCode = 403;
        return res.end(JSON.stringify({ ok: false, error: 'Read-only fixture' }));
      }
      let data = inboxFixture(path);
      if (proof.changedRecipient && path === `/api/conversations/${thread.id}`) data = { ...data, recipientSummary: { phone: '+12025550199', email: lead.email } };
      res.end(JSON.stringify(data));
    });
  } }],
});
const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
const selected = process.argv.find(arg => arg.startsWith('--engine='))?.split('=')[1] || 'all';
assert.ok(['all', 'chromium', 'webkit'].includes(selected));

async function assertInboxLayout(page) {
  const layout = await page.evaluate(() => {
    const box = selector => {
      const element = document.querySelector(selector);
      if (!element || !element.getClientRects().length) return null;
      const rect = element.getBoundingClientRect();
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height };
    };
    return {
      title: box('.pbk-conversation-timeline-head h2'),
      actions: box('.pbk-conversation-quick-actions'),
      navigation: box('.pbk-conversation-main-actions'),
      source: box('.pbk-sender-source-details > summary'),
      railTitle: box('.pbk-conversation-thread-heading h1'),
    };
  });
  const overlaps = (a, b) => a && b && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  assert(layout.source?.width >= 90 && layout.source.height < 32, 'Sender Source details must remain a readable single-line control');
  assert(layout.title && layout.actions && layout.navigation, 'Conversation header controls must render');
  assert(!overlaps(layout.title, layout.actions), 'Conversation name must not overlap quick actions');
  assert(!overlaps(layout.title, layout.navigation), 'Conversation name must not overlap navigation');
  if (layout.railTitle) assert(layout.railTitle.height < 55, 'Thread rail heading must not split across lines');
}

async function verify(engine, viewport, device = {}) {
  console.log(`Checking draft recovery: ${engine.name()} ${viewport.width}px`);
  const browser = await engine.launch();
  try {
    const context = await browser.newContext({ ...device, viewport, serviceWorkers: 'block' });
    const page = await context.newPage();
    const writes = [], errors = [];
    proof = { changedRecipient: false, writes };
    page.on('pageerror', error => errors.push(error.message));
    await context.routeWebSocket('**/*', socket => socket.close());
    await context.addInitScript(() => {
      window.PBK = { openclaw: { getConfig: () => ({ endpoint: location.origin, apiKey: sessionStorage.getItem('fixture-auth-context') || 'fixture-only' }) } };
      if (!sessionStorage.getItem('draft-proof-marker')) sessionStorage.setItem('draft-proof-marker', 'Keep unrelated draft marker.');
      if (!localStorage.getItem('pbk:compose:draft')) localStorage.setItem('pbk:compose:draft', 'Keep legacy draft marker.');
    });
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      return route.continue();
    });
    const href = `${origin}/inbox/conversations?lead=${lead.id}`;
    const settle = target => target.waitForLoadState('networkidle', { timeout: 20_000 });
    const navigate = async (target, url) => {
      await settle(target);
      await target.goto(url, { waitUntil: 'networkidle', timeout: 20_000 });
    };
    const reload = async () => {
      await settle(page);
      await page.reload({ waitUntil: 'networkidle', timeout: 20_000 });
    };
    await navigate(page, href);
    const composer = page.getByRole('region', { name: 'Message composer' });
    const body = composer.locator('textarea');
    const sms = 'Synthetic SMS draft retained after reload.';
    await expect(body).toBeEditable();
    await body.fill(sms);
    if (viewport.width < 721) await composer.getByRole('button', { name: 'Open message tools', exact: true }).click();
    await assertInboxLayout(page);
    await composer.getByRole('checkbox', { name: 'Send later', exact: true }).check();
    await composer.getByLabel('Scheduled send time', { exact: true }).fill('2027-01-10T10:30');
    await reload();
    await expect(body).toHaveValue(sms);
    if (viewport.width < 721) await composer.getByRole('button', { name: 'Open message tools', exact: true }).click();
    await expect(composer.getByRole('checkbox', { name: 'Send later', exact: true })).toBeChecked();
    await expect(composer.getByLabel('Scheduled send time', { exact: true })).toHaveValue('2027-01-10T10:30');
    await composer.getByRole('checkbox', { name: 'Send later', exact: true }).uncheck();
    await expect(composer.getByRole('button', { name: 'Confirm recipient', exact: true })).toBeVisible();
    await composer.getByRole('button', { name: 'Confirm recipient', exact: true }).click();
    await expect(composer.getByText('This seller is marked do not contact.', { exact: true })).toBeVisible();
    await expect(composer.getByRole('button', { name: 'Send message', exact: true })).toBeDisabled();
    await composer.getByRole('button', { name: 'Email', exact: true }).click();
    await expect(body).toHaveValue('');
    const subject = composer.getByRole('textbox', { name: 'Subject', exact: true });
    await subject.fill('Synthetic email subject');
    await body.fill('Synthetic email-only draft.');
    await composer.getByRole('button', { name: 'SMS', exact: true }).click();
    await expect(body).toHaveValue(sms);
    await composer.getByRole('button', { name: 'Email', exact: true }).click();
    await expect(subject).toHaveValue('Synthetic email subject');
    await expect(body).toHaveValue('Synthetic email-only draft.');
    await navigate(page, `${origin}/inbox`);
    await navigate(page, href);
    await expect(body).toHaveValue(sms);
    await page.evaluate(() => sessionStorage.setItem('fixture-auth-context', 'fixture-other-auth'));
    await reload();
    await expect(body).toHaveValue('');
    await body.fill('Separate signed-in connection draft.');
    await page.evaluate(() => sessionStorage.removeItem('fixture-auth-context'));
    await reload();
    await expect(body).toHaveValue(sms);
    proof.changedRecipient = true;
    await reload();
    await expect(body).toHaveValue('');
    proof.changedRecipient = false;
    await reload();
    await expect(body).toHaveValue(sms);
    const other = await context.newPage();
    other.on('pageerror', error => errors.push(error.message));
    await navigate(other, href);
    await expect(other.getByRole('region', { name: 'Message composer' }).locator('textarea')).toHaveValue('');
    await settle(other);
    await other.close();
    const limited = await context.newPage();
    limited.on('pageerror', error => errors.push(error.message));
    await limited.addInitScript(() => {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (this === sessionStorage && key.startsWith('pbk:conversation-draft:v1:')) throw new DOMException('Synthetic quota limit', 'QuotaExceededError');
        return original.call(this, key, value);
      };
    });
    await navigate(limited, href);
    const limitedComposer = limited.getByRole('region', { name: 'Message composer' });
    await limitedComposer.locator('textarea').fill('Keep this synthetic draft in memory.');
    await expect(limitedComposer.getByText('Draft recovery is unavailable. Keep this conversation open to protect your work.', { exact: true })).toBeVisible();
    await limitedComposer.getByRole('button', { name: 'Email', exact: true }).click();
    await limitedComposer.getByRole('button', { name: 'SMS', exact: true }).click();
    await expect(limitedComposer.locator('textarea')).toHaveValue('Keep this synthetic draft in memory.');
    await settle(limited);
    await limited.close();
    assert.equal(await page.evaluate(() => sessionStorage.getItem('draft-proof-marker')), 'Keep unrelated draft marker.');
    assert.equal(await page.evaluate(() => localStorage.getItem('pbk:compose:draft')), 'Keep legacy draft marker.');
    assert.equal(await page.evaluate(() => Object.entries(sessionStorage).some(([key, value]) => key.startsWith('pbk:conversation-draft:v1:') && value.includes('fixture-only'))), false, 'No credentials in draft storage');
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No page overflow');
    await composer.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(artifacts, `recovered-${engine.name()}-${viewport.width}.png`) });
    assert.deepEqual(writes, [], 'No business writes');
    assert.deepEqual(errors, [], 'No renderer errors');
    console.log(`${engine.name()} ${viewport.width}px: reload, schedule, channels, navigation, connection/recipient isolation, separate tab, storage warning, review and DNC checks pass.`);
  } finally { await browser.close(); }
}
try {
  if (selected !== 'webkit') await verify(chromium, { width: 1440, height: 900 });
  if (selected !== 'chromium') {
    await verify(webkit, { width: 390, height: 844 }, devices['iPhone 13']);
    await verify(webkit, { width: 320, height: 740 }, devices['iPhone SE']);
  }
} finally { await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve())); }
