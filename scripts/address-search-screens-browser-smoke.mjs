import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium, webkit, expect as baseExpect } from '@playwright/test';
import { createCommandCenterPreview } from './fixtures/command-center-polish-preview.mjs';

const root = resolve(process.env.PBK_ADDRESS_SEARCH_BUILD_DIR || '.pbk-local/address-search-build');
const qa = resolve('.pbk-local/address-search-screens');
await mkdir(qa, { recursive: true });
const { server, origin } = await createCommandCenterPreview({ root, sampleAddressSearch: true });
const expect = baseExpect.configure({ timeout: 20000 });
const full = '123 Sample Avenue Unit 4, Example City, CA 90210';

if (process.argv.includes('--serve')) {
  console.log(`Local sample preview: ${origin}/leads`);
  console.log('Synthetic address suggestions only; all business writes and external connections are blocked.');
  await new Promise(resolve => process.once('SIGTERM', resolve));
  await server.close();
  process.exit(0);
}

async function verify(engine, width) {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage({ viewport: { width, height: 940 }, hasTouch: width < 720 });
    const unexpected = [], errors = [];
    const addressReads = [], network = [];
    page.on('request', req => network.push({ path: new URL(req.url()).pathname, state: 'started' }));
    page.on('requestfailed', req => network.push({ path: new URL(req.url()).pathname, state: req.failure()?.errorText }));
    page.on('pageerror', error => errors.push(error.message));
    await page.routeWebSocket('**/*', socket => socket.close());
    await page.addInitScript(() => {
      localStorage.setItem('pbk:prefs:v1', JSON.stringify({ theme: 'dark', tourCompleted: true }));
      window.addressFocusEvents = [];
      for (const type of ['focusin', 'focusout']) document.addEventListener(type, event => {
        window.addressFocusEvents.push({ type, tag: event.target.tagName, label: event.target.getAttribute('aria-label'), id: event.target.id });
        window.addressFocusEvents = window.addressFocusEvents.slice(-12);
      });
    });
    await page.route('**/*', route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/api/property-data/address-suggestions') addressReads.push(request.postDataJSON()?.placeId ? 'details' : 'suggestions');
      if (request.method() !== 'GET' && !['/api/state/stream/session', '/api/property-data/address-suggestions'].includes(url.pathname)) {
        unexpected.push(`${request.method()} ${url.pathname}`);
        return route.abort();
      }
      return route.continue();
    });
    async function choose(field, expected, screenshot) {
      await expect(field).toBeVisible();
      await field.click();
      await expect(field).toBeFocused();
      await field.press('ControlOrMeta+A');
      await field.pressSequentially('123 Sample', { delay: 45 });
      const list = page.getByRole('listbox', { name: 'Suggested addresses' });
      try { await expect(list).toBeVisible(); }
      catch (error) {
        console.error(JSON.stringify({ screen: screenshot, engine: engine.name(), width, addressReads, network: network.slice(-18),
          field: await field.evaluate(node => ({focused: document.activeElement === node, busy: node.getAttribute('aria-busy'), disabled: node.matches(':disabled')})),
          focusEvents: await page.evaluate(() => window.addressFocusEvents) }));
        await page.screenshot({ path: resolve(qa, `${engine.name()}-${width}-${screenshot}-failure.png`) });
        throw error;
      }
      const rect = await list.boundingBox();
      assert(rect && rect.x >= -1 && rect.x + rect.width <= width + 1);
      assert(rect.y >= -1 && rect.y + rect.height <= 941);
      await page.screenshot({ path: resolve(qa, `${engine.name()}-${width}-${screenshot}.png`) });
      const option = list.getByRole('button', { name: full });
      if (width < 720) await option.tap(); else await option.click();
      await expect(field).toHaveValue(expected);
      assert.deepEqual(unexpected, [], `No business action may run while filling ${screenshot}`);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }

    await page.goto(origin + '/leads?new=1');
    const create = page.getByRole('dialog', { name: 'Create lead', exact: true });
    await choose(create.getByRole('combobox', { name: 'Property address', exact: true }), '123 Sample Avenue Unit 4', 'new-seller');
    await expect(create.getByPlaceholder('Columbus')).toHaveValue('Example City');
    await expect(create.getByPlaceholder('OH')).toHaveValue('CA');
    await expect(create.getByPlaceholder('43215')).toHaveValue('90210');
    await page.getByRole('button', { name: 'Close new lead form' }).click();

    await page.getByRole('button', { name: 'Quick edit', exact: true }).click();
    await choose(page.getByRole('combobox', { name: 'Property address', exact: true }), full, 'quick-edit');
    await page.locator('.pbk-lead-edit-modal').getByRole('button', { name: 'Cancel', exact: true }).click();

    await page.goto(origin + '/leads/SYN-L-2291?edit=1');
    const edit = page.getByRole('dialog', { name: 'Edit complete seller profile', exact: true });
    await choose(edit.getByRole('combobox', { name: 'Property address', exact: true }), '123 Sample Avenue Unit 4', 'seller-profile');
    await expect(edit.getByRole('textbox', { name: 'City', exact: true })).toHaveValue('Example City');
    await expect(edit.getByRole('textbox', { name: 'State', exact: true })).toHaveValue('CA');
    await expect(edit.getByRole('textbox', { name: 'ZIP', exact: true })).toHaveValue('90210');
    await edit.getByRole('button', { name: 'Cancel', exact: true }).click();

    await page.goto(origin + '/analyzer');
    await choose(page.getByRole('combobox', { name: 'Address', exact: true }), full, 'analyzer');
    for (const slot of ['A', 'B', 'C']) {
      await choose(page.getByRole('combobox', { name: `Comp ${slot} address`, exact: true }), full, `comp-${slot}`);
    }

    await page.goto(origin + '/inbox/conversations?compose=1');
    await page.getByRole('button', { name: 'Create a new lead', exact: true }).click();
    await choose(page.getByRole('combobox', { name: 'Property address', exact: true }), full, 'inbox');

    await page.goto(origin + '/dialer');
    await page.getByRole('combobox', { name: 'Lookup', exact: true }).selectOption('address');
    await choose(page.getByRole('combobox', { name: 'Street, city, ST ZIP', exact: true }), full, 'parcel-address');

    assert.deepEqual(unexpected, [], 'Selecting addresses must not save, send, enrich or invoke actions');
    assert.deepEqual(errors, []);
    console.log(`${engine.name()} ${width}: nine Command Center address entries fill correctly; no business writes or overflow.`);
  } finally { await browser.close(); }
}

try {
  if (process.env.PBK_ADDRESS_SEARCH_ENGINE === 'chromium') await verify(chromium, 1440);
  else {
    await verify(chromium, 1440);
    await verify(webkit, 390);
    await verify(webkit, 320);
  }
} finally { await server.close(); }
