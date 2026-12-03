import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium, webkit, devices, expect as baseExpect } from '@playwright/test';
import { preview } from 'vite';

const artifacts = resolve('.pbk-local/real-estate-notification-copy');
mkdirSync(artifacts, { recursive: true });
const expect = baseExpect.configure({ timeout: 20_000 });
const selected = process.argv.find(arg => arg.startsWith('--engine='))?.split('=')[1] || 'all';
assert(['all', 'chromium', 'webkit'].includes(selected));
const server = await preview({ envDir: artifacts,
  build: { outDir: resolve('.pbk-local/real-estate-notification-copy-build') },
  preview: { host: '127.0.0.1', port: 0 },
});
const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
const messages = [
  { id: 'pending-proof', body: 'Fixture delivery without confirmation', direction: 'outbound', channel: 'sms', leadName: 'Fixture Seller' },
  { id: 'sent-proof', body: 'Fixture delivery with send confirmation', status: 'sent', direction: 'outbound', channel: 'sms', leadName: 'Fixture Seller' },
];
const calendarItems = [
  { id: 'confirmed', title: 'Fixture walkthrough', status: 'confirmed', start: '2026-12-03T18:00:00Z', end: '2026-12-03T18:30:00Z' },
  { id: 'proposed', title: 'Fixture appointment proposal', status: 'proposed', start: '2026-12-03T19:00:00Z', end: '2026-12-03T19:30:00Z' },
].map(item => ({ ...item, kind: 'appointment', source: 'pbk', owner: 'Fixture closer', audiences: ['homeowners'], busy: false, conflicts: [], href: '/leads/fixture' }));
const sender = { id: 'fixture-sender', provider: 'instantly', channel: 'email', address: 'sender@example.invalid', label: 'Fixture account', healthStatus: 'healthy', lifecycleStatus: 'active', eligibility: { eligible: true } };

async function verify(engine, viewport, device = {}) {
  console.log(`Checking notification copy: ${engine.name()} ${viewport.width}px`);
  const browser = await engine.launch();
  try {
    const page = await browser.newPage({ ...device, viewport });
    const writes = [], errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.routeWebSocket('**/*', socket => socket.close());
    await page.addInitScript(() => {
      window.PBK = { openclaw: { getConfig: () => ({ endpoint: location.origin, apiKey: 'fixture-only' }) } };
      if (!sessionStorage.getItem('copy-preserved-draft')) sessionStorage.setItem('copy-preserved-draft', 'Fixture draft remains unchanged.');
    });
    await page.route('**/*', route => {
      const request = route.request(), url = new URL(request.url()), path = url.pathname;
      if (url.origin !== origin) return route.abort();
      if (!/^\/(api\/|state(?:\/|$)|health$|events$|invoke$)/.test(path)) return route.continue();
      if (!['GET', 'HEAD'].includes(request.method())) {
        if (path !== '/api/state/stream/session' && !path.startsWith('/api/auth/')) writes.push([request.method(), path]);
        return route.fulfill({ status: 403, json: { ok: false, error: 'Read-only fixture' } });
      }
      const data = {
        '/api/messages': { ok: true, messages, count: messages.length },
        '/api/campaigns': { ok: true, campaigns: [], source: 'fixture' },
        '/api/campaigns/lead-sources': { ok: true, sources: [{ id: 'all-imports', label: 'Fixture lead group', count: 2 }] },
        '/api/campaigns/templates/ranked': { ok: true, templates: {} },
        '/api/replies/templates': { ok: true, templates: {} },
        '/api/communication-identities': { ok: true, items: [sender] },
        '/api/calendar': { ok: true, items: calendarItems, ownershipIncomplete: true, zone: 'America/Los_Angeles', sources: [{ id: 'pbk', label: 'PBK workspace', status: 'available' }] },
      }[path] || { ok: true, items: [], leads: [], messages: [], approvals: [], settings: {} };
      return route.fulfill({ json: data });
    });
    const noOverflow = async () => assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No page overflow');

    await page.goto(`${origin}/inbox`, { waitUntil: 'domcontentloaded' });
    const messageList = page.locator('#inbox-messages');
    await expect(messageList.getByText('Delivery not confirmed', { exact: true })).toBeVisible();
    await expect(messageList.getByText('Sent', { exact: true })).toHaveCount(1);
    await noOverflow();

    await page.goto(`${origin}/campaigns`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'New campaign', exact: true }).click();
    const wizard = page.getByRole('dialog', { name: 'New campaign' });
    await expect(wizard.getByText('Choose how to reach your leads. Outreach still requires approval.', { exact: true })).toBeVisible();
    await expect(wizard.getByText('Choose your sending account or number', { exact: true })).toBeVisible();
    assert.doesNotMatch(await wizard.innerText(), /through the bridge|prototype samples/);
    const next = wizard.getByRole('button', { name: 'Next', exact: true });
    await next.click();
    await expect(wizard.getByText('Choose a saved lead group for this campaign.', { exact: true })).toBeVisible();
    await next.click();
    await expect(wizard.getByText('No message templates available', { exact: true })).toBeVisible();
    await wizard.getByRole('textbox', { name: /First touch copy/ }).fill('Synthetic draft only.');
    await next.click();
    await expect(wizard.getByText('Choose when outreach may begin after approval.', { exact: true })).toBeVisible();
    await noOverflow();
    assert(await wizard.evaluate(node => node.scrollWidth <= node.clientWidth + 1), 'No wizard overflow');
    await page.screenshot({ path: join(artifacts, `campaign-${engine.name()}-${viewport.width}.png`) });
    await wizard.getByRole('button', { name: 'Close wizard', exact: true }).click();

    await page.goto(`${origin}/calendar?date=2026-12-03&view=agenda`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByText('Some scheduling information is missing. Check Source details before relying on overlap checks.', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: /Fixture appointment proposal/ }).click();
    const details = page.getByRole('dialog');
    await expect(details).toContainText('Proposed');
    await expect(details).not.toContainText('Confirmed');
    await page.keyboard.press('Escape');
    await expect(details).toHaveCount(0);
    await noOverflow();
    await page.screenshot({ path: join(artifacts, `calendar-${engine.name()}-${viewport.width}.png`) });
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('pbk:ui-toast', { detail: {
      tone: 'success', title: 'Callback added to PBK',
      desc: 'Fixture Seller is on your PBK callback list. A calendar booking has not been confirmed.',
    } })));
    const notifications = page.getByRole('list', { name: 'Notifications', exact: true });
    await expect(notifications).toContainText('A calendar booking has not been confirmed.');
    assert(await notifications.evaluate(node => {
      const box = node.getBoundingClientRect();
      return box.left >= 0 && box.right <= innerWidth + 1 && node.scrollWidth <= node.clientWidth + 1;
    }), 'Notification fits the viewport');
    await page.screenshot({ path: join(artifacts, `notification-${engine.name()}-${viewport.width}.png`) });
    await notifications.getByRole('button', { name: 'Dismiss notification: Callback added to PBK', exact: true }).click();
    assert.equal(await page.evaluate(() => sessionStorage.getItem('copy-preserved-draft')), 'Fixture draft remains unchanged.');
    assert.deepEqual(writes, [], 'No business writes or sending while reviewing copy');
    assert.deepEqual(errors, [], 'No renderer errors');
    console.log(`${engine.name()} ${viewport.width}px: delivery evidence, campaign approval wording, proposed booking and overflow checks pass.`);
  } finally {
    await browser.close();
  }
}
try {
  if (selected !== 'webkit') await verify(chromium, { width: 1440, height: 900 });
  if (selected !== 'chromium') {
    await verify(webkit, { width: 390, height: 844 }, devices['iPhone 13']);
    await verify(webkit, { width: 320, height: 740 }, devices['iPhone SE']);
  }
} finally {
  await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()));
}
