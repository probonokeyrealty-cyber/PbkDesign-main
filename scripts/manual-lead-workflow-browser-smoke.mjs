import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { createServer, preview } from 'vite';

process.env.PBK_DEV_BRIDGE_URL = 'http://127.0.0.1:1';
const address = { host: '127.0.0.1', port: 0 };
const usePreview = process.argv.includes('--preview');
const server = usePreview ? await preview({ preview: address }) : await createServer({ server: address });
if (!usePreview) await server.listen();
const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
const browser = await chromium.launch();
try {
  for (const width of [390, 1440]) {
    const control = { id: 'qa-control', seller: { name: 'Untouched control' }, property: { address: '99 Control Street' } };
    const records = new Map([[control.id, structuredClone(control)]]);
    const writes = []; const errors = [];
    const missing = { status: 'missing' };
    const evidence = { leadId: 'qa-created', askingPrice: missing, authority: missing };
    const page = await browser.newPage({ viewport: { width, height: 960 } });
    page.setDefaultNavigationTimeout(90_000);
    await page.addInitScript((fixtureOrigin) => {
      if (location.origin !== fixtureOrigin) return;
      const config = { endpoint: fixtureOrigin, apiKey: 'sample-only' };
      window.PBK = { openclaw: { getConfig: () => config } };
      localStorage.setItem('pbk:local:openclaw-config', JSON.stringify(config));
    }, origin);
    page.on('pageerror', error => errors.push(error.message));
    await page.routeWebSocket('**/*', socket => socket.close());
    await page.route('**/*', async route => {
      const req = route.request(); const url = new URL(req.url()); const path = url.pathname;
      if (url.origin !== origin) return route.abort();
      if (!/^\/(api\/|state$|health$|events$|invoke$|status$|metrics$|\.netlify\/)/.test(path)) return route.continue();
      const send = json => route.fulfill({ json });
      if (path === '/api/auth/team/status') return send({ ok: true, configured: false, authRequired: false });
      if (path === '/api/state/stream/session') return send({ ok: false });
      if (path === '/api/property-data/address-suggestions' && req.method() === 'POST') {
        return send({ status: 'not_configured', suggestions: [] });
      }
      if (path === '/api/leads' && req.method() === 'POST') {
        const body = req.postDataJSON();
        assert.ok(!body.seller?.phone && !body.seller?.email, 'No contact details are required for a manual record');
        const lead = { ...body, id: 'qa-created', leadId: 'qa-created' };
        records.set(lead.id, lead); writes.push('create');
        return send({ ok: true, lead });
      }
      if (path === '/api/leads/qa-created' && req.method() === 'PATCH') {
        const body = req.postDataJSON(); const prior = records.get('qa-created');
        const lead = { ...prior, ...body, seller: { ...prior.seller, ...body.seller }, property: { ...prior.property, ...body.property } };
        records.set(lead.id, lead); writes.push('edit'); return send({ ok: true, lead });
      }
      if (path === '/api/leads/qa-created/review-evidence') {
        if (req.method() === 'POST') {
          const body = req.postDataJSON();
          assert.equal(body.expectedRevision, null);
          assert.ok(['askingPrice', 'authority'].includes(body.field));
          evidence[body.field] = {
            status: body.value === 'unresolved' ? 'unresolved' : 'confirmed', value: body.value,
            revision: { id: body.field, actor: 'QA Staff', recordedAt: '2026-11-25T20:00:00Z' },
          };
          writes.push(body.field);
        }
        return send({ ok: true, evidence });
      }
      if (req.method() !== 'GET') throw new Error(`Unexpected write: ${req.method()} ${path}`);
      if (path === '/api/leads') return send({ ok: true, complete: true, leads: [...records.values()] });
      if (path === '/state') return send({ leadImports: [...records.values()] });
      const id = path.match(/^\/api\/leads\/([^/]+)(?:\/full)?$/)?.[1];
      if (id) return send({ ok: true, lead: records.get(id) });
      return send({ ok: true, items: [] });
    });
    await page.goto(origin + '/leads', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Add seller', exact: true }).first().click();
    const form = page.getByRole('dialog', { name: 'Create lead' });
    await form.getByLabel('Seller name', { exact: true }).fill('[PBK QA] Manual seller');
    await form.getByLabel('Property address', { exact: true }).fill('24 Sample Oak Lane');
    await form.getByLabel('City', { exact: true }).fill('Example City');
    await form.getByLabel('State', { exact: true }).fill('CA');
    await form.getByLabel('ZIP', { exact: true }).fill('90210');
    await form.getByLabel('Beds', { exact: true }).fill('3');
    await form.getByLabel('Sq ft', { exact: true }).fill('1600');
    await form.getByRole('button', { name: 'Create lead', exact: true }).click();
    await expect(page).toHaveURL(/\/leads\/qa-created/, { timeout: 30_000 });
    await page.reload();
    await page.goto(origin + '/leads/qa-created', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    const edit = page.getByRole('dialog', { name: 'Edit complete seller profile' });
    await expect(edit.getByLabel('Seller name', { exact: true })).toHaveValue('[PBK QA] Manual seller');
    await expect(edit.getByLabel('Sq ft', { exact: true })).toHaveValue('1600');
    await edit.getByLabel('Seller name', { exact: true }).fill('[PBK QA] Edited seller');
    await edit.getByLabel('Beds', { exact: true }).fill('4');
    const confirmation = edit.getByRole('region', { name: 'Confirm evidence' });
    await edit.getByLabel('Asking price', { exact: true }).fill('165000');
    await confirmation.getByRole('button', { name: 'Confirm $165,000', exact: true }).click();
    await expect(confirmation.getByText(/\$165,000 · QA Staff/)).toBeVisible();
    await confirmation.getByLabel('Decision-making authority').selectOption('unresolved');
    await confirmation.getByRole('button', { name: 'Save authority evidence' }).click();
    await expect(confirmation.getByText(/Decision-maker still to confirm · QA Staff/)).toBeVisible();
    assert.equal(await page.evaluate(() => {
      const dialog = document.querySelector('[role="dialog"]');
      return dialog.scrollWidth <= dialog.clientWidth + 1;
    }), true, 'Lead edit dialog must not overflow horizontally');
    await edit.getByRole('button', { name: 'Save seller profile', exact: true }).click();
    await expect(edit).toBeHidden();
    await page.goto(origin + '/leads/qa-control');
    await expect(page.getByRole('heading', { name: 'Untouched control', exact: true })).toBeVisible();
    await page.goto(origin + '/leads/qa-created', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(edit.getByLabel('Seller name', { exact: true })).toHaveValue('[PBK QA] Edited seller');
    await expect(edit.getByLabel('Beds', { exact: true })).toHaveValue('4');
    await expect(edit.getByLabel('Sq ft', { exact: true })).toHaveValue('1600');
    assert.deepEqual(records.get(control.id), control);
    await expect(confirmation.getByText(/\$165,000 · QA Staff/)).toBeVisible();
    assert.deepEqual(writes, ['create', 'askingPrice', 'authority', 'edit']);
    assert.deepEqual(errors, []);
    await page.close();
    console.log(`${width}px: no-contact manual create, canonical edit, refresh and lead-switch persistence passed`);
  }
} finally { await browser.close(); await server.close(); }
