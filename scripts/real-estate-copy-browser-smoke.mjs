import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium, webkit, devices, expect as baseExpect } from '@playwright/test';
import { createServer, preview } from 'vite';

const artifacts = resolve('.pbk-local/real-estate-copy');
mkdirSync(artifacts, { recursive: true });
const expect = baseExpect.configure({ timeout: 20_000 });
const selectedEngine = process.argv.find(arg => arg.startsWith('--engine='))?.split('=')[1] || 'all';
assert(['all', 'chromium', 'webkit'].includes(selectedEngine), 'Unknown browser engine');
const buildArgument = process.argv.find(arg => arg.startsWith('--build='));
const built = process.argv.includes('--built') || Boolean(buildArgument);
const server = built ? await preview({
  envDir: artifacts,
  build: { outDir: resolve(buildArgument?.slice('--build='.length) || '.pbk-local/real-estate-copy-build') },
  preview: { host: '127.0.0.1', port: 0 },
}) : await createServer({
  envDir: artifacts,
  cacheDir: join(artifacts, 'vite-cache'),
  optimizeDeps: {
    noDiscovery: true,
    include: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', 'react-router', 'lucide-react'],
  },
  server: { host: '127.0.0.1', port: 0, watch: null },
});
if (!built) {
  await server.listen();
  // Complete the cold dependency scan before starting browser interaction deadlines.
  await server.transformRequest('/src/app/routes/LeadPortal.tsx');
}
const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
const lead = {
  id: 'wording-fixture', leadId: 'wording-fixture',
  seller: { name: 'Fixture Seller', email: 'seller@example.invalid' },
  property: { address: '123 Fixture Avenue', city: 'Example City', state: 'CA', zip: '90210' },
  participantRole: 'investor',
  assignment: { stage: 'new', assignedAgent: 'Ava' }, compliance: { dncStatus: 'blocked', tcpaConsent: 'unknown' },
  bant: { nextStep: 'Confirm the closing date.\nReview contact preferences.' },
};
const protectedValues = {
  local: { 'pbk:favorites:v1': JSON.stringify(['/fleet', '/memory', '/skills']) },
  session: { 'copy-qa-draft': 'Seller-authored bridge and API words must remain unchanged.' },
};

async function verify(engine, viewport, device = {}) {
  console.log(`Checking ${engine.name()} ${viewport.width}px`);
  const browser = await engine.launch();
  try {
    const page = await browser.newPage({ ...device, viewport });
    const writes = [], errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.routeWebSocket('**/*', socket => socket.close());
    await page.addInitScript(values => {
      window.PBK = {
        openclaw: { getConfig: () => ({ endpoint: location.origin, apiKey: 'fixture-only' }) },
      };
      for (const [key, value] of Object.entries(values.local)) {
        if (!localStorage.getItem(key)) localStorage.setItem(key, value);
      }
      for (const [key, value] of Object.entries(values.session)) {
        if (!sessionStorage.getItem(key)) sessionStorage.setItem(key, value);
      }
    }, protectedValues);
    await page.route('**/*', route => {
      const request = route.request(), url = new URL(request.url()), path = url.pathname;
      if (url.origin !== origin) return route.abort();
      if (/^\/(api\/|state(?:\/|$)|health$|events$|invoke$)/.test(path)) {
        if (!['GET', 'HEAD'].includes(request.method()) && !/\/(auth\/|state\/stream\/session)/.test(path)) {
          writes.push([request.method(), path]);
          return route.fulfill({ status: 403, json: { ok: false, error: 'Read-only fixture' } });
        }
        if (path === '/api/leads') return route.fulfill({ json: { ok: true, leads: [lead] } });
        if (/^\/api\/leads\/wording-fixture(?:\/full)?$/.test(path)) return route.fulfill({ json: { ok: true, lead } });
        if (path === '/api/leads/wording-fixture/review-evidence') return route.fulfill({ json: {
          evidence: { leadId: lead.leadId, askingPrice: { status: 'missing' }, authority: { status: 'missing' } },
        } });
        if (path === '/api/search') return route.fulfill({ status: 503, json: { ok: false, error: 'fixture upstream stack trace' } });
        return route.fulfill({ json: { ok: true, settings: {}, skills: [], agents: [], events: [], experiments: [], items: [], leadImports: [lead] } });
      }
      return route.continue();
    });
    await page.goto(`${origin}/leads`, { waitUntil: 'domcontentloaded' });
    const roster = page.getByRole('region', { name: 'Seller roster', exact: true });
    const smartLists = roster.getByRole('group', { name: 'Smart Lists', exact: true });
    const seller = roster.getByRole('button', { name: /^Preview lead Fixture Seller/ });
    await expect(seller).toBeVisible();
    for (const [label, matches] of [['Realtors', false], ['Investors', true], ['Ava', true],
      ['JV Partners', false], ['Homeowners', false], ['All', true]]) {
      const toggle = smartLists.getByRole('button', { name: label, exact: true });
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-pressed', 'true');
      if (matches) await expect(seller).toBeVisible();
      else await expect(seller).toHaveCount(0);
    }
    await expect(page).not.toHaveURL(/smartList=/);
    await expect(roster.getByRole('group', { name: 'Lead readiness', exact: true })
      .getByRole('button', { name: 'Any status', exact: true })).toHaveAttribute('aria-pressed', 'true');
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No Smart List overflow');
    const quickTrigger = roster.getByRole('button', { name: 'Quick preview for Fixture Seller', exact: true });
    if (viewport.width < 768) await quickTrigger.tap();
    else await quickTrigger.press('Enter');
    const quickPreview = page.getByRole('dialog', { name: 'Quick preview for Fixture Seller', exact: true });
    await expect(quickPreview).toBeVisible();
    await expect(quickPreview).toBeInViewport();
    await expect.poll(async () => {
      const box = await quickPreview.boundingBox();
      return Boolean(box && box.x >= 0 && box.y >= 0
        && box.x + box.width <= viewport.width + 1 && box.y + box.height <= viewport.height);
    }).toBe(true);
    const nextStep = quickPreview.locator('.pbk-lead-workflow-next > span:last-child');
    assert.equal(await nextStep.textContent(), lead.bant.nextStep);
    assert.equal(await nextStep.evaluate(node => getComputedStyle(node).whiteSpace), 'pre-wrap');
    const openLead = quickPreview.getByRole('link', { name: /^Open lead Fixture Seller/ });
    await expect(openLead).toHaveAttribute('href', '/leads/wording-fixture');
    await page.screenshot({ path: join(artifacts, `roster-${engine.name()}-${viewport.width}.png`), animations: 'disabled' });
    await quickPreview.getByRole('button', { name: 'Close quick preview', exact: true }).click();
    await expect(quickPreview).toBeHidden();
    await page.goto(`${origin}/leads/wording-fixture`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Fixture Seller', exact: true })).toBeVisible();
    await expect(page.locator('.pbk-shell-release details > span')).toBeHidden();
    // The existing favorite rail is a labelled scrolling group, not a nav element.
    const rail = page.locator('[aria-label="Favorite pages"]');
    for (const [name, href] of [['AI agents', '/fleet'], ['Team knowledge', '/memory'], ['Playbooks', '/skills']]) {
      await expect(rail.getByRole('link', { name, exact: true })).toHaveAttribute('href', href);
    }
    const search = page.getByRole('combobox', { name: 'Search workspace' });
    await search.fill('Fixture');
    await expect(page.getByText('Full search is unavailable. These results may be incomplete.', { exact: false })).toBeVisible();
    await expect(page.getByText('fixture upstream stack trace')).toHaveCount(0);
    await search.clear();
    await search.press('Tab');
    const sources = page.locator('.pbk-portal-source-details');
    await expect(sources.locator('code').first()).toBeHidden();
    await sources.locator('summary').click();
    await expect(sources.locator('code').first()).toBeVisible();
    assert.equal(await sources.locator('details').count(), 0, 'Source evidence must not require a second disclosure');
    await sources.locator('summary').click();
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    const dialog = page.getByRole('dialog');
    if (viewport.width < 768) await expect(page.locator('.pbk-mobile-shell-nav')).toBeHidden();
    await expect(dialog).toContainText('Save seller details for your team and AI agents');
    await expect(dialog).not.toContainText('This PATCH');
    const field = dialog.getByLabel('Seller name', { exact: true });
    await expect(field).toHaveValue('Fixture Seller');
    const sourceDetail = dialog.locator('details.pbk-source-details');
    await expect(sourceDetail.locator('code')).toBeHidden();
    await sourceDetail.locator('summary').click();
    await expect(sourceDetail.locator('code')).toContainText('PATCH /api/leads/:id');
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No page overflow');
    assert(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1), 'No dialog overflow');
    await page.screenshot({ path: join(artifacts, `seller-${engine.name()}-${viewport.width}.png`) });
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    if (viewport.width < 768) await expect(page.locator('.pbk-mobile-shell-nav')).toBeVisible();
    assert.deepEqual(await page.evaluate(values => ({
      local: Object.fromEntries(Object.keys(values.local).map(key => [key, localStorage.getItem(key)])),
      session: Object.fromEntries(Object.keys(values.session).map(key => [key, sessionStorage.getItem(key)])),
    }), protectedValues), protectedValues);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Fixture Seller', exact: true })).toBeVisible();
    const preserved = await page.evaluate(values => ({
      local: Object.fromEntries(Object.keys(values.local).map(key => [key, localStorage.getItem(key)])),
      session: Object.fromEntries(Object.keys(values.session).map(key => [key, sessionStorage.getItem(key)])),
    }), protectedValues);
    assert.deepEqual(preserved, protectedValues);
    assert.deepEqual(writes, [], 'No business writes during read-only verification');
    assert.deepEqual(errors, [], 'No renderer errors');
    console.log(`${engine.name()} ${viewport.width}px: business labels, source disclosure, form copy, no overflow or business writes.`);
  } finally {
    await browser.close();
  }
}

try {
  if (selectedEngine !== 'webkit') await verify(chromium, { width: 1440, height: 900 });
  if (selectedEngine !== 'chromium') {
    await verify(webkit, { width: 390, height: 844 }, devices['iPhone 13']);
    await verify(webkit, { width: 320, height: 740 }, devices['iPhone SE']);
  }
} finally {
  if (built) await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()));
  else await server.close();
}
