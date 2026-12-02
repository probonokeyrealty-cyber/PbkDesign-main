import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { chromium, webkit, devices, expect as baseExpect } from '@playwright/test';
import { preview } from 'vite';
import { lead, draft, inboxFixture } from './fixtures/real-estate-inbox-copy.mjs';

const artifacts = resolve('.pbk-local/real-estate-inbox-copy');
mkdirSync(artifacts, { recursive: true });
const expect = baseExpect.configure({ timeout: 20_000 });
const server = await preview({ envDir: artifacts,
  build: { outDir: resolve('.pbk-local/real-estate-inbox-copy-build') },
  preview: { host: '127.0.0.1', port: 0 },
});
const origin = `http://127.0.0.1:${server.httpServer.address().port}`;

async function verify(engine, viewport, device = {}) {
  console.log(`Checking Inbox wording: ${engine.name()} ${viewport.width}px`);
  const browser = await engine.launch();
  try {
    const context = await browser.newContext({ ...device, viewport, serviceWorkers: 'block' });
    const page = await context.newPage();
    const writes = [], errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await context.routeWebSocket('**/*', socket => socket.close());
    await context.addInitScript(() => {
      window.PBK = { openclaw: { getConfig: () => ({ endpoint: location.origin, apiKey: 'fixture-only' }) } };
      if (!sessionStorage.getItem('inbox-copy-protected-draft')) sessionStorage.setItem('inbox-copy-protected-draft', 'Unchanged synthetic draft marker.');
    });
    await context.route('**/*', route => {
      const req = route.request(), url = new URL(req.url()), path = url.pathname;
      if (url.origin !== origin) return route.abort();
      if (!/^\/(api\/|state(?:\/|$)|health$|events$|invoke$)/.test(path)) return route.continue();
      if (path === '/api/conversations/inbox-copy-thread/sender-recommendation' && req.method() === 'POST') {
        assert.ok(['sms', 'email'].includes(req.postDataJSON().channel));
        return route.fulfill({ json: inboxFixture(path) });
      }
      if (!['GET', 'HEAD'].includes(req.method())) {
        if (path !== '/api/state/stream/session' && !path.startsWith('/api/auth/')) writes.push([req.method(), path]);
        return route.fulfill({ status: 403, json: { ok: false, error: 'Read-only fixture' } });
      }
      return route.fulfill({ json: inboxFixture(path) });
    });
    const noOverflow = async () => assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No page overflow');
    await page.goto(`${origin}/inbox/conversations?lead=${lead.id}`, { waitUntil: 'domcontentloaded' });
    const composer = page.getByRole('region', { name: 'Message composer' });
    await expect(composer).toBeVisible();
    await expect(page.getByText('No activity has been received for this conversation yet.', { exact: true })).toBeVisible();
    await expect(composer.locator('.pbk-composer-send-assurance')).toContainText('Review the recipient');
    await expect(composer.locator('.pbk-composer-send-assurance')).toContainText('Required checks and approvals still apply.');
    await expect(composer.getByRole('button', { name: 'Send message', exact: true })).toBeDisabled();
    await composer.locator('textarea').fill(draft);
    await expect(composer.getByRole('button', { name: 'Send message', exact: true })).toBeDisabled();
    await noOverflow();
    await composer.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(artifacts, `composer-${engine.name()}-${viewport.width}.png`) });
    await composer.getByRole('button', { name: 'Email', exact: true }).click();
    await expect(composer.getByRole('textbox', { name: 'Subject', exact: true })).toBeVisible();
    await expect(composer.getByRole('button', { name: 'Send message', exact: true })).toBeDisabled();
    await noOverflow();
    await composer.getByRole('button', { name: 'SMS', exact: true }).click();
    await expect(composer.locator('textarea')).toHaveValue(draft);
    assert.equal(await page.evaluate(() => sessionStorage.getItem('inbox-copy-protected-draft')), 'Unchanged synthetic draft marker.');
    const dialogPage = viewport.width < 721 ? await context.newPage() : page;
    if (dialogPage !== page) {
      dialogPage.on('pageerror', error => errors.push(error.message));
      await dialogPage.goto(`${origin}/inbox/conversations`, { waitUntil: 'domcontentloaded' });
      const back = dialogPage.getByRole('button', { name: 'Back to conversations', exact: true });
      if (await back.isVisible()) await back.click();
    }
    await dialogPage.getByRole('button', { name: 'New message', exact: true }).click();
    const dialog = dialogPage.getByRole('dialog');
    await expect(dialog.getByText('Seller conversation', { exact: true })).toBeVisible();
    await expect(dialog.getByText('Opening a conversation does not send a message.', { exact: false })).toBeVisible();
    assert(await dialogPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No dialog page overflow');
    await dialogPage.screenshot({ path: join(artifacts, `new-message-${engine.name()}-${viewport.width}.png`) });
    await dialog.getByRole('button', { name: 'Close new message' }).click();
    await expect(composer.locator('textarea')).toHaveValue(draft);
    if (dialogPage !== page) await dialogPage.close();
    assert.deepEqual(writes, [], 'No message, lead, call, or other business writes');
    assert.deepEqual(errors, [], 'No renderer errors');
    console.log(`${engine.name()} ${viewport.width}px: composer, DNC hold, channel switching, dialog draft retention and no-write checks pass.`);
  } finally { await browser.close(); }
}
try {
  await verify(chromium, { width: 1440, height: 900 });
  await verify(webkit, { width: 390, height: 844 }, devices['iPhone 13']);
  await verify(webkit, { width: 320, height: 740 }, devices['iPhone SE']);
} finally { await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve())); }
