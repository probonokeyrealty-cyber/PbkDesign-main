import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium, webkit, devices, expect as baseExpect } from '@playwright/test';
import { preview } from 'vite';
import { lead, notes, older, photo } from './fixtures/real-estate-deal-copy.mjs';

const artifacts = resolve('.pbk-local/real-estate-deal-copy');
mkdirSync(artifacts, { recursive: true });
const expect = baseExpect.configure({ timeout: 20_000 });
const selected = process.argv.find(arg => arg.startsWith('--engine='))?.split('=')[1] || 'all';
assert(['all', 'chromium', 'webkit'].includes(selected));
const server = await preview({ envDir: artifacts,
  build: { outDir: resolve('.pbk-local/real-estate-deal-copy-build') },
  preview: { host: '127.0.0.1', port: 0 },
});
const origin = `http://127.0.0.1:${server.httpServer.address().port}`;

async function verify(engine, viewport, device = {}) {
  console.log(`Checking deal copy: ${engine.name()} ${viewport.width}px`);
  const browser = await engine.launch();
  try {
    const page = await browser.newPage({ ...device, viewport, timezoneId: 'America/Los_Angeles' });
    const writes = [], errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.routeWebSocket('**/*', socket => socket.close());
    await page.addInitScript(() => {
      window.PBK = { openclaw: { getConfig: () => ({ endpoint: location.origin, apiKey: 'fixture-only' }) } };
      if (!sessionStorage.getItem('deal-copy-protected-draft')) sessionStorage.setItem('deal-copy-protected-draft', 'Synthetic draft remains unchanged.');
    });
    await page.route('**/*', route => {
      const request = route.request(), url = new URL(request.url()), path = url.pathname;
      if (url.href === photo) return route.fulfill({ contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aNksAAAAASUVORK5CYII=', 'base64') });
      if (url.origin !== origin) return route.abort();
      if (!/^\/(api\/|state(?:\/|$)|health$|events$|invoke$)/.test(path)) return route.continue();
      if (path === '/api/scripts/current' && request.method() === 'POST') {
        return route.fulfill({ json: { ok: true, selectedScript: { id: 'fixture-script', title: 'Fixture script', content: 'Ask about the seller’s property and timing.' } } });
      }
      if (!['GET', 'HEAD'].includes(request.method())) {
        if (path !== '/api/state/stream/session' && !path.startsWith('/api/auth/')) writes.push([request.method(), path]);
        return route.fulfill({ status: 403, json: { ok: false, error: 'Read-only fixture' } });
      }
      const data = path === '/api/leads' ? { ok: true, leads: [lead] }
        : path === '/api/leads/deal-copy-fixture/full' ? { ok: true, lead }
        : path === '/api/leads/deal-copy-fixture/review-evidence' ? { evidence: { leadId: lead.id, askingPrice: { status: 'missing' }, authority: { status: 'missing' } } }
        : { ok: true, items: [], messages: [], approvals: [], settings: {}, leadImports: [lead] };
      return route.fulfill({ json: data });
    });
    const noOverflow = async () => assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No page overflow');
    await page.goto(`${origin}/leads/${lead.id}`, { waitUntil: 'domcontentloaded' });
    const workspace = page.getByRole('region', { name: 'Property', exact: true });
    const brief = workspace.locator('.pbk-evidence-brief');
    await expect(brief.getByText('3 available record sections', { exact: true })).toBeVisible();
    await expect(brief.getByText('1 kept from an earlier lookup', { exact: true })).toBeVisible();
    await expect(brief.getByText('1 record section unavailable', { exact: true })).toBeVisible();
    await expect(brief.getByText('2 saved sales to compare', { exact: true })).toBeVisible();
    await expect(brief.getByText('0 reviewed comps', { exact: true })).toBeVisible();
    await expect(brief.locator(`time[datetime="${older}"]`)).toHaveCount(1);
    await expect(brief.getByText('Oldest kept section captured', { exact: false })).toBeVisible();
    await noOverflow();
    await brief.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(artifacts, `records-${engine.name()}-${viewport.width}.png`) });
    await workspace.getByRole('tab', { name: 'Photos', exact: true }).click();
    await expect(workspace.getByText('Saved listing photos', { exact: true })).toBeVisible();
    await expect(workspace.getByText('condition and availability may have changed.', { exact: false })).toBeVisible();
    await expect(workspace.getByText('Saved listing snapshot', { exact: true })).toHaveCount(0);
    await noOverflow();

    await page.goto(`${origin}/deal/${lead.id}`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: viewport.width < 721 ? 'Open Call Mode' : 'Switch analyzer tab to Call Mode', exact: true }).click();
    const callNotes = page.getByRole('textbox', { name: 'Call notes', exact: true });
    await expect(callNotes).toHaveValue(notes);
    await page.getByRole('tab', { name: 'Follow-up', exact: true }).click();
    for (const name of ['Schedule Follow-up Call', 'Send Offer Email', 'Add to CRM']) {
      await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
    }
    await noOverflow();
    await page.screenshot({ path: join(artifacts, `call-review-${engine.name()}-${viewport.width}.png`) });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: viewport.width < 721 ? 'Open Call Mode' : 'Switch analyzer tab to Call Mode', exact: true }).click();
    await expect(callNotes).toHaveValue(notes);
    assert.equal(await page.evaluate(() => sessionStorage.getItem('deal-copy-protected-draft')), 'Synthetic draft remains unchanged.');
    assert.deepEqual(writes, [], 'No refresh, lead/note save, call, email, or other business write');
    assert.deepEqual(errors, [], 'No renderer errors');
    console.log(`${engine.name()} ${viewport.width}px: dated saved records, unreviewed comps, photos, unchanged notes and no-write checks pass.`);
  } finally { await browser.close(); }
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
