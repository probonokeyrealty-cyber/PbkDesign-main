import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { build } from 'esbuild';
import { chromium, webkit, expect } from '@playwright/test';

let server, origin, javascript, stylesheet;
const sockets = new Set();
const address = { street: '123 Sample Avenue Unit 4', city: 'Example City', state: 'CA', zip: '90210' };
const full = '123 Sample Avenue Unit 4, Example City, CA 90210';

before(async () => {
  const result = await build({
    stdin: {
      contents: `import React, { useState } from 'react';
        import { createRoot } from 'react-dom/client';
        import { AnalyzerAddressField } from './src/app/components/AnalyzerAddressField';
        import { AddressSearchField } from './src/app/components/AddressSearchField';
        import { Dialog, DialogContent, DialogTitle, DialogDescription } from './src/app/components/ui/dialog';
        function Sample() {
          const [deal, setDeal] = useState({ address: '', zipCode: '', beds: 0, baths: 0, sqft: 0, year: 0, type: 'house', price: 321000 });
          const [notes, setNotes] = useState('Keep these seller notes.');
          const [submits, setSubmits] = useState(0);
          const [other, setOther] = useState('88 Saved Lane, Existing City, OH 43215');
          const [split, setSplit] = useState({ street: '', city: 'Manual City', state: 'OH', zip: '43215' });
          const [locked, setLocked] = useState(false);
          const [shown, setShown] = useState(true);
          const [record, setRecord] = useState(1);
          const [selections, setSelections] = useState(0);
          const [escapes, setEscapes] = useState(0);
          const [dialog, setDialog] = useState(false);
          const [automaticLookup, setAutomaticLookup] = useState(true);
          const fill = address => { setSplit(address); setSelections(n => n + 1); };
          return <main><h1>Sample address entry</h1>
            <form onSubmit={event => { event.preventDefault(); setSubmits(n => n + 1); }}>
              <label htmlFor="deal-property-address">Address</label>
              <AnalyzerAddressField automaticLookup={automaticLookup} deal={deal} onChange={patch => setDeal(current => ({ ...current, ...patch,
                ...(patch.address !== undefined ? {leadId: undefined} : {}) }))} />
              <label>Seller notes<textarea value={notes} onChange={e => setNotes(e.target.value)} /></label>
              <button type="submit">Save sample</button>
            </form>
            <label>Another property<AddressSearchField aria-label="Another property" value={other} onChange={setOther} /></label>
            <form data-scroller onSubmit={event => { event.preventDefault(); setSubmits(n => n + 1); }}
              onKeyDown={event => { if (event.key === 'Escape') setEscapes(n => n + 1); }}>
              <label>New seller address{shown && <AddressSearchField key={record} aria-label="New seller address"
                value={split.street} disabled={locked} onChange={street => setSplit(current => ({ ...current, street }))} onSelect={fill} />}</label>
              <label>City<input aria-label="Draft city" value={split.city} onChange={e => setSplit(current => ({ ...current, city: e.target.value }))} /></label>
              <label>State<input aria-label="Draft state" value={split.state} onChange={e => setSplit(current => ({ ...current, state: e.target.value }))} /></label>
              <label>ZIP<input aria-label="Draft ZIP" value={split.zip} onChange={e => setSplit(current => ({ ...current, zip: e.target.value }))} /></label>
            </form>
            <button id="lock" type="button" onClick={() => setLocked(value => !value)}>Toggle pending action</button>
            <button id="hide" type="button" onClick={() => setShown(false)}>Close sample form</button>
            <button id="replace" type="button" onClick={() => { setRecord(value => value + 1); setSplit({ street: '99 New Record Road', city: 'New City', state: 'MI', zip: '48103' }); }}>Switch sample record</button>
            <button id="replace-same" type="button" onClick={() => { setRecord(value => value + 1); setSplit(current => ({ ...current, city: 'New City' })); }}>Switch same-address record</button>
            <button id="open-dialog" type="button" onClick={() => setDialog(true)}>Edit sample property</button>
            <button id="load-linked" type="button" onClick={() => setDeal(current => ({ ...current, leadId: 'sample-linked-a', address: '88 Existing Avenue, Example City, CA 90210' }))}>Load linked sample</button>
            <button id="explicit-facts" type="button" onClick={() => setAutomaticLookup(false)}>Enable explicit facts</button>
            <button id="switch-linked" type="button" onClick={() => setDeal(current => ({ ...current, leadId: 'sample-linked-b' }))}>Switch linked sample</button>
            <Dialog open={dialog} onOpenChange={setDialog}><DialogContent>
              <DialogTitle>Sample property form</DialogTitle><DialogDescription>Fictional property only</DialogDescription>
              <label>Modal address<AddressSearchField aria-label="Modal address" value={split.street} onChange={street => setSplit(current => ({ ...current, street }))} onSelect={fill} /></label>
              <button type="button" onClick={() => setDialog(false)}>Done</button>
            </DialogContent></Dialog>
            <output id="sample-state">{JSON.stringify({ deal, notes, submits, other, split, selections, escapes })}</output>
          </main>;
        }
        createRoot(document.getElementById('root')).render(<Sample />);`,
      resolveDir: process.cwd(), loader: 'tsx',
    },
    bundle: true, write: false, outdir: 'address-search-fixture', format: 'esm', platform: 'browser',
    define: { 'import.meta.env': JSON.stringify({ DEV: true, MODE: 'test', PROD: false }) },
  });
  javascript = result.outputFiles.find(file => file.path.endsWith('.js')).text;
  stylesheet = result.outputFiles.find(file => file.path.endsWith('.css'))?.text || '';
  server = createServer((req, res) => {
    if (req.method !== 'GET') { res.writeHead(403); res.end(); return; }
    if (req.url === '/sample.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(javascript); return; }
    if (req.url === '/sample.css') { res.setHeader('Content-Type', 'text/css'); res.end(stylesheet); return; }
    res.setHeader('Content-Type', 'text/html');
    res.end(`<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
      <link rel="stylesheet" href="/sample.css"><style>
      *{box-sizing:border-box}body{margin:0;background:#101419;color:#edf2f7;font:14px Arial}
      main{max-width:560px;margin:24px auto;padding:16px}label{display:block;margin:12px 0 6px}
      input,textarea{width:100%;min-width:0;padding:10px}output{display:block;overflow-wrap:anywhere;margin-top:20px}
      [data-scroller]{max-height:200px;overflow:auto;padding:8px;border:1px solid #526270}
      [role=dialog]{position:fixed;z-index:1000;left:12px;right:12px;top:25%;max-width:520px;margin:auto;padding:20px;background:#202830;border:1px solid #526270}
      </style><div id="root"></div><script>
      window.PBK={openclaw:{getConfig:()=>({endpoint:location.origin,apiKey:'fixture-only'})}};
      </script><script type="module" src="/sample.js"></script>`);
  });
  server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  for (const socket of sockets) socket.destroy();
  if (server) await new Promise(resolve => server.close(resolve));
});

const cases = process.env.PBK_ADDRESS_SEARCH_ENGINE === 'chromium'
  ? [[chromium, 1440]] : [[chromium, 1440], [webkit, 390], [webkit, 320]];

async function sample(engine, width, run, respond, factsRespond) {
  const browser = await engine.launch();
  const requests = [], unexpected = [];
  try {
    const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: width < 720 });
    await page.route('**/*', async route => {
      const req = route.request(), url = new URL(req.url());
      if (url.origin !== origin) { unexpected.push(url.origin); return route.abort(); }
      if (url.pathname === '/api/property-data/attom-preview' && req.method() === 'POST' && factsRespond) return factsRespond(route);
      if (url.pathname === '/api/property-data/address-suggestions' && req.method() === 'POST') {
        const body = req.postDataJSON();
        requests.push(body);
        if (respond) return respond(route, body);
        return route.fulfill({ json: body.placeId ? { status: 'matched', address }
          : { status: 'matched', suggestions: [{ id: 'sample-place', label: full }] } });
      }
      if (req.method() !== 'GET') { unexpected.push(`${req.method()} ${url.pathname}`); return route.abort(); }
      return route.continue();
    });
    await page.goto(origin);
    await run(page, requests);
    assert.deepEqual(unexpected, [], 'Only synthetic address lookups are permitted');
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  } finally { await browser.close(); }
}

const state = async page => JSON.parse(await page.locator('#sample-state').textContent());
const suggestion = page => page.getByRole('listbox', { name: 'Suggested addresses' });

for (const [engine, width] of cases) {
  test(`${engine.name()} ${width}: rapid blur and refocus cannot strand a cancelled search spinner`, () => sample(engine, width, async (page, requests) => {
    const input = page.getByRole('combobox', { name: 'Another property', exact: true });
    await input.fill('123 Sample');
    await page.evaluate(() => {
      const field = document.querySelector('input[aria-label="Another property"]');
      field.blur();
      field.focus();
    });
    await page.waitForTimeout(500);
    await expect(input).toHaveAttribute('aria-busy', 'false');
    assert.equal(requests.length, 0, 'Abandoning a search must cancel its debounce without starting a request');
    await input.press('End');
    await input.pressSequentially(' Avenue');
    await expect(suggestion(page)).toBeVisible();
  }));

  test(`${engine.name()} ${width}: switching records clears explicit lookup pending state and rejects old facts`, async () => {
    let release, requested = false;
    try {
      await sample(engine, width, async page => {
        await page.locator('#explicit-facts').click();
        await page.locator('#load-linked').click();
        const lookup = page.getByRole('button', { name: 'Look up ATTOM property facts', exact: true });
        await lookup.click();
        await expect.poll(() => requested).toBe(true);
        await expect(lookup).toBeDisabled();
        await page.locator('#switch-linked').click();
        await expect(lookup).toBeEnabled();
        const completed = page.waitForResponse(response => new URL(response.url()).pathname === '/api/property-data/attom-preview');
        release();
        await (await completed).finished();
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        await expect(page.getByText('Looking up property facts...', { exact: true })).toHaveCount(0);
        const result = await state(page);
        assert.equal(result.deal.leadId, 'sample-linked-b');
        assert.equal(result.deal.beds, 0);
      }, undefined, async route => {
        requested = true;
        await new Promise(resolve => { release = resolve; });
        return route.fulfill({ json: { status: 'matched', profile: { beds: 9 } } }).catch(() => {});
      });
    } finally { release?.(); }
  });

  test(`${engine.name()} ${width}: editing a linked address retains focus and sequential typing after unlink`, () => sample(engine, width, async page => {
    await page.locator('#load-linked').click();
    const input = page.getByRole('combobox', { name: 'Address', exact: true });
    await input.focus();
    await input.press('ControlOrMeta+A');
    await input.pressSequentially('123 Sample Avenue', { delay: 5 });
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('123 Sample Avenue');
    await expect(suggestion(page)).toBeVisible();
    assert.equal((await state(page)).deal.leadId, undefined);
    assert.equal((await state(page)).deal.price, 321000);
  }));

  test(`${engine.name()} ${width}: switching linked records cancels details even when the typed address is unchanged`, async () => {
    let release, selecting = false;
    try {
      await sample(engine, width, async page => {
        await page.locator('#load-linked').click();
        const input = page.getByRole('combobox', { name: 'Address', exact: true });
        await input.fill('123 Sample'); await expect(suggestion(page)).toBeVisible();
        await input.press('ArrowDown'); await input.press('Enter');
        await expect.poll(() => selecting).toBe(true);
        await page.evaluate(() => document.getElementById('switch-linked').click());
        release(); await page.waitForTimeout(150);
        const result = await state(page);
        assert.equal(result.deal.address, '123 Sample');
        assert.equal(result.deal.leadId, 'sample-linked-b');
      }, async (route, body) => {
        if (body.placeId) { selecting = true; await new Promise(resolve => { release = resolve; }); }
        return route.fulfill({ json: body.placeId ? { status: 'matched', address }
          : { status: 'matched', suggestions: [{ id: 'sample-place', label: full }] } }).catch(() => {});
      });
    } finally { release?.(); }
  });

  test(`${engine.name()} ${width}: Analyzer suggestions fill an address without saving or looking up property facts`, async () => {
    const browser = await engine.launch();
    try {
      const page = await browser.newPage({ viewport: { width, height: 844 } });
      const lookups = [], unexpected = [];
      await page.route('**/*', route => {
        const req = route.request(), url = new URL(req.url());
        if (url.origin !== origin) { unexpected.push(url.origin); return route.abort(); }
        if (url.pathname === '/api/property-data/address-suggestions' && req.method() === 'POST') {
          const body = req.postDataJSON();
          lookups.push(body);
          return route.fulfill({ json: body.placeId
            ? { status: 'matched', address }
            : { status: 'matched', suggestions: [{ id: 'sample-place', label: full }] } });
        }
        if (req.method() !== 'GET') { unexpected.push(`${req.method()} ${url.pathname}`); return route.abort(); }
        return route.continue();
      });
      await page.goto(origin);
      const input = page.getByRole('combobox', { name: 'Address', exact: true });
      await input.fill('123 Sample');
      await expect(page.getByRole('listbox', { name: 'Suggested addresses' })).toBeVisible();
      await input.press('ArrowDown');
      await input.press('Enter');
      await expect(input).toHaveValue(full);
      const state = JSON.parse(await page.locator('#sample-state').textContent());
      assert.equal(state.deal.zipCode, address.zip);
      assert.equal(state.deal.price, 321000);
      assert.equal(state.notes, 'Keep these seller notes.');
      assert.equal(state.submits, 0);
      assert.equal(lookups.length, 2);
      assert.equal(lookups[0].sessionToken, lookups[1].sessionToken);
      assert.deepEqual(unexpected, []);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    } finally { await browser.close(); }
  });

  test(`${engine.name()} ${width}: focus is free, typing is debounced and each field has its own session`, () => sample(engine, width, async (page, requests) => {
    const other = page.getByRole('combobox', { name: 'Another property', exact: true });
    await other.focus();
    await page.waitForTimeout(450);
    assert.equal(requests.length, 0);
    await other.fill('123');
    await page.waitForTimeout(450);
    assert.equal(requests.length, 0);
    await other.fill('123 Sample');
    await other.fill('123 Sample Avenue');
    await expect(suggestion(page)).toBeVisible();
    assert.equal(requests.length, 1);
    const firstList = await other.getAttribute('aria-controls');
    await other.press('ArrowDown'); await other.press('Enter');
    await expect(other).toHaveValue(full);
    const input = page.getByRole('combobox', { name: 'New seller address', exact: true });
    await input.fill('123 Sample');
    await expect(suggestion(page)).toBeVisible();
    assert.notEqual(await input.getAttribute('aria-controls'), firstList);
    await input.press('ArrowDown'); await input.press('Enter');
    await expect(input).toHaveValue(address.street);
    assert.deepEqual((await state(page)).split, address);
    assert.equal(requests.length, 4);
    assert.equal(requests[0].sessionToken, requests[1].sessionToken);
    assert.equal(requests[2].sessionToken, requests[3].sessionToken);
    assert.notEqual(requests[0].sessionToken, requests[2].sessionToken);
    assert.equal((await state(page)).submits, 0);
  }));

  test(`${engine.name()} ${width}: Enter and Escape in suggestions never submit or close the parent form`, () => sample(engine, width, async page => {
    const input = page.getByRole('combobox', { name: 'New seller address', exact: true });
    await input.fill('123 Sample'); await expect(suggestion(page)).toBeVisible();
    await input.press('Enter');
    assert.equal((await state(page)).submits, 0);
    await input.press('Escape'); await expect(suggestion(page)).toHaveCount(0);
    assert.equal((await state(page)).escapes, 0);
    await expect(input).toHaveValue('123 Sample');
  }));

  test(`${engine.name()} ${width}: Enter before suggestions arrive never submits the form`, () => sample(engine, width, async page => {
    const input = page.getByRole('combobox', { name: 'Address', exact: true });
    await input.fill('123 Sample');
    await input.press('Enter');
    assert.equal((await state(page)).submits, 0);
    await expect(input).toHaveValue('123 Sample');
  }));

  test(`${engine.name()} ${width}: late suggestions cannot replace a newer search`, async () => {
    let release;
    try {
      await sample(engine, width, async (page, requests) => {
        const input = page.getByRole('combobox', { name: 'New seller address', exact: true });
        await input.fill('123 Old'); await expect.poll(() => requests.length).toBe(1);
        await input.fill('456 New'); await expect(suggestion(page)).toBeVisible();
        await expect(suggestion(page)).toContainText('New sample result');
        release(); await page.waitForTimeout(150);
        await expect(suggestion(page)).toContainText('New sample result');
        await expect(suggestion(page)).not.toContainText('Old sample result');
      }, async (route, body) => {
        if (body.query === '123 Old') await new Promise(resolve => { release = resolve; });
        return route.fulfill({ json: { status: 'matched', suggestions: [{ id: 'sample-place',
          label: body.query === '123 Old' ? 'Old sample result' : 'New sample result' }] } }).catch(() => {});
      });
    } finally { release?.(); }
  });

  test(`${engine.name()} ${width}: a late selected address cannot overwrite typing or consume the next session`, async () => {
    let release, detailCalls = 0;
    try {
      await sample(engine, width, async (page, requests) => {
        const input = page.getByRole('combobox', { name: 'New seller address', exact: true });
        await input.fill('123 First'); await expect(suggestion(page)).toBeVisible();
        await input.press('ArrowDown'); await input.press('Enter');
        await expect.poll(() => detailCalls).toBe(1);
        await input.fill('456 New search'); await expect(suggestion(page)).toBeVisible();
        release(); await page.waitForTimeout(150);
        await expect(input).toHaveValue('456 New search');
        assert.equal((await state(page)).selections, 0);
        await input.press('ArrowDown'); await input.press('Enter');
        await expect(input).toHaveValue(address.street);
        assert.equal((await state(page)).selections, 1);
        assert.notEqual(requests[0].sessionToken, requests[2].sessionToken);
        assert.equal(requests[2].sessionToken, requests[3].sessionToken);
      }, async (route, body) => {
        if (body.placeId && ++detailCalls === 1) await new Promise(resolve => { release = resolve; });
        return route.fulfill({ json: body.placeId ? { status: 'matched', address }
          : { status: 'matched', suggestions: [{ id: 'sample-place', label: full }] } }).catch(() => {});
      });
    } finally { release?.(); }
  });

  for (const action of ['lock', 'hide', 'replace', 'replace-same']) {
    test(`${engine.name()} ${width}: ${action} invalidates a pending selection`, async () => {
      let release, selecting = false;
      try {
        await sample(engine, width, async page => {
          const input = page.getByRole('combobox', { name: 'New seller address', exact: true });
          await input.fill('123 Sample'); await expect(suggestion(page)).toBeVisible();
          await input.press('ArrowDown'); await input.press('Enter');
          await expect.poll(() => selecting).toBe(true);
          await page.evaluate(id => document.getElementById(id).click(), action);
          release(); await page.waitForTimeout(150);
          const result = await state(page);
          assert.equal(result.selections, 0);
          assert.equal(result.split.street, action === 'replace' ? '99 New Record Road' : '123 Sample');
          assert.equal(result.split.city, action.startsWith('replace') ? 'New City' : 'Manual City');
        }, async (route, body) => {
          if (body.placeId) { selecting = true; await new Promise(resolve => { release = resolve; }); }
          return route.fulfill({ json: body.placeId ? { status: 'matched', address }
            : { status: 'matched', suggestions: [{ id: 'sample-place', label: full }] } }).catch(() => {});
        });
      } finally { release?.(); }
    });
  }

  test(`${engine.name()} ${width}: unavailable search retains manual entry and never submits`, () => sample(engine, width, async page => {
    const input = page.getByRole('combobox', { name: 'New seller address', exact: true });
    await input.fill('123 Manual');
    await expect(page.getByText('Address search is unavailable.', { exact: true })).toBeVisible();
    await expect(input).toHaveValue('123 Manual');
    await input.fill('456 Manual Road'); await input.press('Tab');
    assert.equal((await state(page)).split.street, '456 Manual Road');
    assert.equal((await state(page)).submits, 0);
  }, route => route.fulfill({ json: { status: 'not_configured', suggestions: [] } })));

  test(`${engine.name()} ${width}: incomplete details cannot clear existing address fields`, () => sample(engine, width, async page => {
    const input = page.getByRole('combobox', { name: 'New seller address', exact: true });
    await input.fill('123 Sample'); await expect(suggestion(page)).toBeVisible();
    await input.press('ArrowDown'); await input.press('Enter');
    await expect(page.getByText('A complete street address was not returned.', { exact: true })).toBeVisible();
    assert.deepEqual((await state(page)).split, { street: '123 Sample', city: 'Manual City', state: 'OH', zip: '43215' });
    assert.equal((await state(page)).selections, 0);
  }, (route, body) => route.fulfill({ json: body.placeId ? { status: 'matched', address: { street: 'Broken' } }
    : { status: 'matched', suggestions: [{ id: 'sample-place', label: full }] } })));

  test(`${engine.name()} ${width}: long result lists wrap and retain visible Google attribution`, () => sample(engine, width, async page => {
    const input = page.getByRole('combobox', { name: 'New seller address', exact: true });
    await input.fill('123 Sample'); await expect(suggestion(page)).toBeVisible();
    await expect(suggestion(page).getByRole('option')).toHaveCount(5);
    const popup = page.locator('.pbk-address-suggestions');
    const bounds = await popup.boundingBox();
    const attribution = await popup.getByText('Google Maps', { exact: true }).boundingBox();
    assert(attribution.y >= bounds.y && attribution.y + attribution.height <= bounds.y + bounds.height + 1);
    assert(bounds.x >= -1 && bounds.x + bounds.width <= width + 1);
  }, route => route.fulfill({ json: { status: 'matched', suggestions: Array.from({ length: 8 }, (_, index) => ({
    id: `sample-${index}`, label: `${123 + index} Sample Avenue near the very long fictional neighborhood and district name, Example City, CA 90210`,
  })) } })));

  test(`${engine.name()} ${width}: the dropdown escapes scrollers and remains clickable inside a modal`, () => sample(engine, width, async page => {
    await page.locator('#open-dialog').click();
    const input = page.getByRole('combobox', { name: 'Modal address', exact: true });
    await input.fill('123 Sample'); await expect(suggestion(page)).toBeVisible();
    await input.press('Escape');
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(suggestion(page)).toHaveCount(0);
    await input.fill('123 Sample Avenue'); await expect(suggestion(page)).toBeVisible();
    const menu = await suggestion(page).boundingBox();
    assert(menu.x >= 0 && menu.x + menu.width <= width + 1);
    assert(menu.y >= 0 && menu.y + menu.height <= 844);
    const option = suggestion(page).getByRole('button', { name: full });
    if (width < 720) await option.tap(); else await option.click();
    await expect(input).toHaveValue(address.street);
    await expect(page.getByRole('dialog')).toBeVisible();
    assert.equal((await state(page)).submits, 0);
    assert.equal((await state(page)).notes, 'Keep these seller notes.');
  }));
}
