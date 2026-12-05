import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { build } from 'esbuild';
import { chromium, expect } from '@playwright/test';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const renderer = html.slice(html.indexOf('  function showPbkFormModal('), html.indexOf('  function showLocalViewToast('));
const closeTop = html.slice(html.indexOf('  function closeTopUtilityModal('), html.indexOf('  function isModalSurfaceOpen('));
const adapter = new URL('../src/app/legacy/addressSearch.tsx', import.meta.url);
const picked = { street: '123 Sample Ave Unit 4', city: 'Example City', state: 'CA', zip: '90210' };
const full = '123 Sample Ave Unit 4, Example City, CA 90210';
let browser, server, origin, javascript, realJavascript = '', realStylesheet = '';
const sockets = new Set();

before(async () => {
  // Only the shared picker boundary is stubbed: modal rendering/lifecycle and the adapter are real.
  // A delayed callback deliberately ignores unmount to exercise the adapter's stale-result guard.
  if (existsSync(adapter)) {
    const result = await build({
      entryPoints: [fileURLToPath(adapter)],
      bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic',
      plugins: [{ name: 'offline-picker', setup(build) {
        build.onResolve({ filter: /components\/AddressSearchField$/ }, () => ({ path: 'picker', namespace: 'offline' }));
        build.onLoad({ filter: /.*/, namespace: 'offline' }, () => ({
          loader: 'tsx', resolveDir: process.cwd(), contents: `
            import React from 'react';
            export const formatAddress = a => a.street + ', ' + a.city + ', ' + a.state + ' ' + a.zip;
            export function AddressSearchField({ value, onChange, onSelect, ...props }) {
              window.latePick = () => onSelect(${JSON.stringify(picked)});
              return <div><input {...props} role="combobox" value={value} onChange={e => onChange(e.target.value)} />
                <button type="button" disabled={props.disabled} onClick={() => onSelect(${JSON.stringify(picked)})}>Pick sample</button></div>;
            }`,
        }));
      } }],
    });
    javascript = result.outputFiles[0].text;
    const real = await build({
      entryPoints: [fileURLToPath(adapter)], bundle: true, write: false,
      outdir: 'in-memory-legacy-address-test', platform: 'browser', format: 'iife', jsx: 'automatic',
      plugins: [{ name: 'offline-address-bridge', setup(build) {
        build.onResolve({ filter: /utils\/runtimeBridge$/ }, () => ({ path: 'bridge', namespace: 'offline' }));
        build.onLoad({ filter: /.*/, namespace: 'offline' }, () => ({
          loader: 'js', contents: `export async function fetchAddressSuggestions(request, signal) {
            window.addressRequests.push(request);
            if(window.addressUnavailable) return {status:'not_configured',suggestions:[]};
            if (!request.placeId) return {status:'matched',suggestions:[{id:'sample-place',label:${JSON.stringify(full)}}]};
            if (!window.holdDetails) return {status:'matched',address:${JSON.stringify(picked)}};
            return new Promise((resolve,reject) => {
              window.finishDetails=()=>resolve({status:'matched',address:${JSON.stringify(picked)}});
              signal.addEventListener('abort',()=>{window.detailAborted=true;reject(new DOMException('Aborted','AbortError'))},{once:true});
            });
          }`,
        }));
      } }],
    });
    realJavascript = real.outputFiles.find(file => file.path.endsWith('.js')).text;
    realStylesheet = real.outputFiles.find(file => file.path.endsWith('.css'))?.text || '';
  } else javascript = '';
  server = createServer((req, res) => {
    if (req.url === '/adapter.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(javascript); return; }
    if (req.url === '/real-adapter.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(realJavascript); return; }
    if (req.url === '/real-adapter.css') { res.setHeader('Content-Type', 'text/css'); res.end(realStylesheet); return; }
    res.setHeader('Content-Type', 'text/html');
    res.end(`<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
      <style>*{box-sizing:border-box}body{margin:0}.modal{width:min(720px,calc(100vw - 40px));padding:12px}
      .pbk-form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.full{grid-column:1/-1}
      input,textarea{width:100%;min-width:0}label{display:block}</style><script>
      const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
      const toast = () => {}; ${renderer} ${closeTop}
      window.snapshots=[]; window.validations=[];
      window.openSample = (split=false) => showPbkFormModal({title:'Sample',fields:[
        {name:'address',label:'Property address',value:'Original street',required:true,inputMode:'text'},
        ...(split ? ['city','state','zip'].map(name=>({name,label:name,value:'Original '+name})) : []),
        {name:'notes',label:'Notes',type:'textarea',value:'Keep seller notes'},
        {name:'offer',label:'Offer',type:'number',value:'87000'}],
        validate: values => { window.validations.push({...values}); return ''; },
        onSubmit: values => { window.snapshots.push(values); return new Promise(resolve=>window.finishSave=resolve); }});
      window.addressRequests=[];
      window.loadAdapter=(real=false)=>new Promise((resolve,reject)=>{
        if(real){const link=document.createElement('link');link.rel='stylesheet';link.href='/real-adapter.css';document.head.append(link)}
        const s=document.createElement('script');s.src=real?'/real-adapter.js':'/adapter.js';s.onload=resolve;s.onerror=reject;document.body.append(s)});
      </script>`);
  });
  server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  for (const socket of sockets) socket.destroy();
  if (server) await new Promise(resolve => server.close(resolve));
});

async function sample(t, { late = false, split = false, width = 390, real = false } = {}) {
  const page = await browser.newPage({ viewport: { width, height: 844 } });
  const unexpected = [], errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(async () => { await page.close(); assert.deepEqual(unexpected, []); assert.deepEqual(errors, []); });
  await page.route('**/*', route => {
    if(new URL(route.request().url()).origin === origin) return route.continue();
    unexpected.push(route.request().url());
    return route.abort();
  });
  await page.goto(origin);
  if (late) await page.evaluate(split => openSample(split), split);
  await page.evaluate(real => loadAdapter(real), real);
  if (!late) await page.evaluate(split => openSample(split), split);
  return page;
}

test('the opt-in legacy entry actually loads the adapter', () => {
  assert.ok(/<script\s+type="module"\s+src="\/src\/app\/legacy\/addressSearch\.tsx"\s*><\/script>/.test(html), 'legacy entry must load the scoped address adapter');
});

test('late-loaded enhancement preserves native attributes, label, manual entry and live DOM submission', async t => {
  const page = await sample(t, { late: true });
  const input = page.getByRole('combobox', { name: 'Property address' });
  await expect(input).toHaveValue('Original street');
  assert.equal(await input.getAttribute('data-field-name'), 'address');
  assert.equal(await input.getAttribute('inputmode'), 'text');
  assert.equal(await input.getAttribute('required'), '');
  await input.fill('456 Manual address');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  assert.equal(await page.evaluate(() => snapshots[0].address), '456 Manual address');
  assert.equal(await page.evaluate(() => snapshots[0].notes), 'Keep seller notes');
});

test('late enhancement retains focus and the cursor of an already edited form', async t => {
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.goto(origin);
  await page.evaluate(() => openSample());
  const original = page.locator('input[data-field-name="address"]');
  await original.fill('Already edited street');
  await original.evaluate(input => input.setSelectionRange(4, 10));
  await page.evaluate(() => loadAdapter());
  const enhanced = page.getByRole('combobox');
  await expect(enhanced).toHaveValue('Already edited street');
  await expect(enhanced).toBeFocused();
  assert.deepEqual(await enhanced.evaluate(input => [input.selectionStart,input.selectionEnd]), [4, 10]);
});

test('enhancement is scoped to opted-in physical address modals and repeated open is idempotent', async t => {
  const page = await sample(t);
  await page.evaluate(() => {
    const inactive=document.createElement('div');inactive.className='pbk-form-modal';
    inactive.innerHTML='<input data-field-name="address" value="Leave inactive input alone">';document.body.append(inactive);
    document.querySelectorAll('.pbk-form-modal').forEach(modal=>modal.dispatchEvent(new CustomEvent('pbk:form-open',{bubbles:true})));
  });
  await expect(page.getByRole('combobox')).toHaveCount(1);
  await expect(page.locator('.pbk-form-modal:not([data-pbk-address-search]) input')).not.toHaveAttribute('role');
  await expect(page.locator('input[data-field-name="offer"]')).not.toHaveAttribute('role');
});

test('selection fills split fields before delegated validation without touching unrelated values or saving', async t => {
  const page = await sample(t, { split: true });
  await page.evaluate(() => { window.validations=[]; });
  await page.getByRole('button', { name: 'Pick sample' }).click();
  const values = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-field-name]')].map(e=>[e.dataset.fieldName,e.value])));
  assert.deepEqual(values, { address: picked.street, city: picked.city, state: picked.state, zip: picked.zip, notes: 'Keep seller notes', offer: '87000' });
  const validations = await page.evaluate(() => validations);
  assert(validations.length > 0);
  assert(validations.every(v => v.address === picked.street && v.city === picked.city && v.state === picked.state && v.zip === picked.zip));
  assert.equal(await page.evaluate(() => snapshots.length), 0);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});

test('single-field forms receive the full address and preserve required validation', async t => {
  const page = await sample(t, { width: 1440 });
  const input = page.getByRole('combobox', { name: 'Property address' });
  await input.fill('');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  assert.equal(await page.evaluate(() => snapshots.length), 0);
  await page.getByRole('button', { name: 'Pick sample' }).click();
  await expect(input).toHaveValue(full);
});

test('pending submission blocks late details even after retry, then allows a new selection', async t => {
  const page = await sample(t, { split: true });
  await page.evaluate(() => { window.stalePick=window.latePick; });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('combobox')).toBeDisabled();
  await page.evaluate(() => stalePick());
  await expect(page.getByRole('combobox')).toHaveValue('Original street');
  assert.equal(await page.evaluate(() => snapshots[0].address), 'Original street');
  await page.evaluate(() => finishSave(false));
  await expect(page.getByRole('combobox')).toBeEnabled();
  await page.evaluate(() => stalePick());
  await expect(page.getByRole('combobox')).toHaveValue('Original street');
  await page.getByRole('button', { name: 'Pick sample' }).click();
  await expect(page.getByRole('combobox')).toHaveValue(picked.street);
});

for (const mode of ['cancel', 'backdrop', 'escape', 'top', 'saved']) {
  test(`${mode} close unmounts the root and ignores detached callbacks`, async t => {
    const page = await sample(t);
    await page.evaluate(() => { window.closedModal=document.querySelector('.pbk-form-modal'); window.stalePick=window.latePick; });
    if (mode === 'cancel') await page.getByRole('button', { name: 'Cancel' }).click();
    if (mode === 'backdrop') await page.locator('.modal-backdrop').dispatchEvent('click');
    if (mode === 'escape') await page.getByRole('combobox').press('Escape');
    if (mode === 'top') await page.evaluate(() => { closedModal.dataset.utilityModalId='test-modal'; closeTopUtilityModal(); });
    if (mode === 'saved') {
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await page.evaluate(() => finishSave(true));
    }
    await expect(page.locator('.pbk-form-modal')).toHaveCount(0);
    await page.evaluate(() => stalePick());
    assert.equal(await page.evaluate(() => closedModal.querySelector('[role="combobox"]')), null);
  });
}

test('real shared picker keyboard selection fills split form without submit or mobile overflow', async t => {
  const page = await sample(t, { real: true, split: true });
  const input = page.getByRole('combobox', { name: 'Property address' });
  await input.fill('123 Sample');
  await expect(page.getByRole('listbox')).toBeVisible();
  await input.press('Escape');
  await expect(page.locator('.pbk-form-modal')).toHaveCount(1);
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await input.fill('123 Sample Avenue');
  await expect(page.getByRole('listbox')).toBeVisible();
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await input.press('ArrowDown');
  await input.press('Enter');
  await expect(input).toHaveValue(picked.street);
  await expect(page.locator('[data-field-name="zip"]')).toHaveValue(picked.zip);
  assert.equal(await page.evaluate(() => snapshots.length), 0);
  const requests = await page.evaluate(() => addressRequests);
  assert.equal(requests.at(-1).placeId, 'sample-place');
  assert.equal(requests.at(-1).sessionToken, requests.at(-2).sessionToken);
});

test('unavailable address search leaves manual form entry and explicit submission usable', async t => {
  const page = await sample(t, { real: true });
  assert.equal(await page.evaluate(() => addressRequests.length), 0, 'Enhancement must not query without typing');
  await page.evaluate(() => { window.addressUnavailable=true; });
  const input = page.getByRole('combobox', { name: 'Property address' });
  await input.fill('456 Manual Street');
  await expect(page.getByRole('status')).toBeVisible();
  await expect(input).toBeEditable();
  await expect(input).toHaveValue('456 Manual Street');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  assert.equal(await page.evaluate(() => snapshots[0].address), '456 Manual Street');
});

for (const action of ['pending', 'close']) {
  test(`real picker aborts outstanding details on ${action}`, async t => {
    const page = await sample(t, { real: true });
    await page.evaluate(() => { window.holdDetails=true; });
    const input = page.getByRole('combobox');
    await input.fill('123 Sample');
    await expect(page.getByRole('listbox')).toBeVisible();
    await input.press('ArrowDown');
    await input.press('Enter');
    await page.waitForFunction(() => typeof window.finishDetails === 'function');
    if (action === 'pending') await page.getByRole('button', { name: 'Save', exact: true }).click();
    else await page.getByRole('button', { name: 'Cancel' }).click();
    assert.equal(await page.evaluate(() => detailAborted), true);
    await page.evaluate(() => finishDetails());
    if (action === 'pending') {
      await expect(input).toBeDisabled();
      await expect(input).toHaveValue('123 Sample');
      assert.equal(await page.evaluate(() => snapshots[0].address), '123 Sample');
    } else await expect(page.getByRole('combobox')).toHaveCount(0);
  });
}
