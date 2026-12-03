import assert from 'node:assert/strict';
import { chromium, devices, expect as baseExpect, webkit } from '@playwright/test';
import { createServer, preview } from 'vite';
import { mkdirSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';

process.env.PBK_DEV_BRIDGE_URL = 'http://127.0.0.1:1';
const qaRoot = process.env.PBK_LEAD_WORKFLOW_QA_DIR;
if (qaRoot && !isAbsolute(qaRoot)) throw Error('PBK_LEAD_WORKFLOW_QA_DIR must be absolute');
const engine = process.env.PBK_LEADS_DESIGN_ENGINE || 'all';
assert(['all', 'chromium', 'webkit'].includes(engine), 'Unsupported design-test engine');
const trace = process.env.PBK_LEADS_DESIGN_TRACE === '1';
if (trace && !qaRoot) throw Error('Design diagnostics require an isolated QA directory');
const artifactDir = qaRoot ? join(qaRoot, 'leads-design') : '.pbk-local';
if (qaRoot) mkdirSync(artifactDir, { recursive: true });
const fixtureStarted = performance.now();
if (trace) console.log(JSON.stringify({ diagnostic: 'lead-design-fixture-start' }));
const buildArgument = process.argv.find(arg => arg.startsWith('--build='));
const server = buildArgument ? await preview({
  envDir: resolve(artifactDir),
  build: { outDir: resolve(buildArgument.slice('--build='.length)) },
  preview: { host: '127.0.0.1', port: 0 },
}) : await createServer({ ...(qaRoot ? { cacheDir: join(artifactDir, 'vite-cache') } : {}), server: { host: '127.0.0.1', port: 0, watch: null } });
if (!buildArgument) await server.listen();
if (trace) console.log(JSON.stringify({ diagnostic: 'lead-design-fixture-ready', ms: Math.round(performance.now() - fixtureStarted) }));
const expect = baseExpect.configure({ timeout: 20_000 });
const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
const property = {
  address: '123 Fixture Avenue', city: 'Example City', state: 'CA', zip: '90210',
  sqft: 1600, arv: 250000, mao: 152000, type: 'house',
};
const propertyAddress = '123 Fixture Avenue, Example City, CA 90210';
const savedAt = '2026-11-20T12:00:00Z';
function savedSelection(id, address, price) {
  const sale = { id, address, price, soldDate: '2026-10-20' };
  return {
    comps: {
      A: { address, price, date: sale.soldDate, link: '' },
      B: { address: '', price: 0, date: '', link: '' },
      C: { address: '', price: 0, date: '', link: '' },
    },
    recordedSales: {
      provider: 'ATTOM', review: 'operator-selected', selectedIds: [id], sales: [sale],
      address: { street: property.address, city: property.city, state: property.state, zip: property.zip },
      retrievedAt: savedAt,
    },
  };
}
const leadA = {
  id: 'fixture-north', leadId: 'fixture-north', selectedPath: 'cash', score: 88,
  seller: { name: 'Fixture North', email: 'north@example.invalid', relationshipToProperty: 'Owner' },
  participantRole: 'real_estate_agent',
  property, assignment: { stage: 'negotiating', assignedAgent: 'Ava' },
  analyzer: savedSelection('north-comp', '12 North Fixture Avenue', 250000),
  bant: { nextStep: 'Confirm the closing date' }, updatedAt: '2026-06-08T15:00:00Z',
  ghlPipeline: { stageLabel: 'Setter', occurredAt: '2026-11-20T12:00:00Z' },
  compliance: { dncStatus: 'clear', tcpaConsent: 'yes' },
};
const leadB = {
  ...leadA, id: 'fixture-south', leadId: 'fixture-south',
  seller: { name: 'Fixture South', email: 'south@example.invalid' },
  participantRole: 'investor', tags: ['follow-up', 'new', 'priority', 'JV partner'],
  assignment: { stage: 'negotiating', assignedAgent: 'Fixture Agent' },
  ghlPipeline: undefined, compliance: { dncStatus: 'blocked', tcpaConsent: 'unknown' },
  analyzer: savedSelection('south-comp', '97 South Fixture Avenue', 310000),
  deal: { propertyRecordSnapshot: {
    source: 'attom', address: propertyAddress, retrievedAt: savedAt,
    facts: { apn: '002-03', beds: 3, livingSqft: 1800 },
  } },
};
const analyzerKey = 'pbk:local:analyzer:current-deal';

async function verify(browserType, viewport, device = {}, coldIntake = false) {
  const browser = await browserType.launch();
  let page, phase = 'bootstrap', releasePortalChunk, releaseCreate;
  let portalChunkHeld = false;
  const pending = new Map(), events = [], transitions = [];
  const started = performance.now();
  const note = (kind, path, extra = {}) => {
    if (!trace) return;
    const entry = { ms: Math.round(performance.now() - started), phase, kind, path, ...extra };
    events.push(entry);
    if (['transition-start', 'analyzer-ready'].includes(kind)) transitions.push(entry);
    if (events.length > 500) events.shift();
  };
  try {
    page = await browser.newPage({ ...device, viewport });
    if (trace) {
      await page.context().tracing.start({ screenshots: true, snapshots: true });
      page.on('request', request => {
        const url = new URL(request.url());
        if (url.origin !== origin) return;
        pending.set(request, url.pathname);
        note('request', url.pathname);
      });
      page.on('requestfinished', request => { note('finished', pending.get(request)); pending.delete(request); });
      page.on('requestfailed', request => { note('failed', pending.get(request)); pending.delete(request); });
      page.on('pageerror', error => note('pageerror', '', { message: error.message.slice(0, 200) }));
    }
    await page.routeWebSocket('**/*', socket => socket.close());
    const rows = new Map([[leadA.id, leadA], [leadB.id, leadB]]);
    const writes = [];
    const unexpectedWrites = [];
    const previews = [];
    const enrichments = [];
    let holdCreate = false;
    await page.addInitScript(({ key, value }) => {
      window.PBK = {
        openclaw: { getConfig: () => ({ endpoint: location.origin, apiKey: 'fixture-only' }) },
      };
      localStorage.setItem('pbk:local:openclaw-config', JSON.stringify({ endpoint: location.origin, apiKey: 'fixture-only' }));
      if (!sessionStorage.getItem(key)) sessionStorage.setItem(key, JSON.stringify(value));
    }, { key: `${analyzerKey}:session`, value: {
      address: '47 Analyzer Fixture Road', sellerName: 'Fixture Analyzer', sellerEmail: 'seed@example.invalid',
      type: 'house', selectedPath: 'cash', price: 144000, arv: 240000, mao60: 134000,
    } });
    await page.route('**/*', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const method = request.method();
      const path = url.pathname;
      if (url.origin !== origin) return route.abort();
      if (coldIntake && (/\/assets\/LeadPortal-[^/]+\.js$/.test(path) || path === '/src/app/routes/LeadPortal.tsx')) {
        portalChunkHeld = true;
        await new Promise(resolve => { releasePortalChunk = resolve; });
        return route.continue();
      }
      const leadPath = path.match(/^\/api\/leads\/([^/]+)(?:\/full)?$/);
      if (path === '/api/property-data/attom-preview' && method === 'POST') {
        const address = request.postDataJSON();
        previews.push(address);
        if (previews.length === 1) return route.fulfill({ json: { ok: true, status: 'timed_out' } });
        return route.fulfill({ json: { ok: true, status: 'matched', profile: {
          address: address.street + ', Example City, CA 90210', apn: '001-02',
          propertyType: 'Single family', livingSqft: 1850, lotSqft: 5200,
          taxAmount: 3600, taxYear: 2025, recordedSaleAmount: 430000,
        } } });
      }
      if (path === '/api/property-data/enrich' && method === 'POST') {
        const requestBody = request.postDataJSON();
        enrichments.push(requestBody);
        const lead = rows.get(requestBody.leadId);
        if (!lead) return route.fulfill({ status: 404, json: { ok: false } });
        const facts = {
          address: requestBody.address, apn: '001-02', propertyType: 'Single family',
          livingSqft: 1850, lotSqft: 5200, taxAmount: 3600, taxYear: 2025, recordedSaleAmount: 430000,
        };
        rows.set(lead.id, { ...lead, deal: { ...lead.deal, propertyRecordSnapshot: {
          source: 'attom', address: requestBody.address, retrievedAt: '2026-11-20T12:00:00Z', facts,
        } } });
        return route.fulfill({ json: {
          ok: true, saved: true, leadId: lead.id, address: requestBody.address,
          records: { status: 'matched', profile: facts }, sales: { status: 'unavailable' },
        } });
      }
      if (path === '/state') return route.fulfill({ json: { leadImports: [...rows.values()] } });
      if (path === '/api/leads' && method === 'GET') {
        return route.fulfill({ json: { leads: [...rows.values()] } });
      }
      if (path === '/api/leads' && method === 'POST') {
        const body = request.postDataJSON();
        writes.push({ method, path, body });
        if (holdCreate) await new Promise(resolve => { releaseCreate = resolve; });
        const lead = { ...body, id: 'fixture-created', leadId: 'fixture-created' };
        rows.set(lead.id, lead);
        return route.fulfill({ json: { ok: true, lead } });
      }
      if (leadPath && ['GET', 'PATCH', 'DELETE'].includes(method)) {
        const id = leadPath[1];
        const existing = rows.get(id);
        if (!existing) return route.fulfill({ status: 404, json: { ok: false } });
        if (method === 'DELETE') {
          writes.push({ method, path });
          rows.delete(id);
          return route.fulfill({ json: { ok: true, leadId: id, deleted: true } });
        }
        if (method === 'PATCH') {
          const body = request.postDataJSON();
          writes.push({ method, path, body });
          const lead = { ...existing, ...body, seller: { ...existing.seller, name: body.name } };
          rows.set(id, lead);
          return route.fulfill({ json: { ok: true, lead } });
        }
        return route.fulfill({ json: { ok: true, lead: existing } });
      }
      if (/^\/(api\/|health$|events$|invoke$)/.test(path)) {
        if (method !== 'GET' && !/\/(auth\/|state\/stream\/session)/.test(path)) {
          unexpectedWrites.push([method, path]);
        }
        return route.fulfill({ json: {} });
      }
      return route.continue();
    });

    await page.goto(`${origin}/leads`);
    await expect(page.getByRole('heading', { name: 'Seller leads.', exact: true })).toBeVisible({ timeout: 12000 });
    const roster = page.getByRole('region', { name: 'Seller roster', exact: true });
    const north = roster.getByRole('button', { name: /^Preview lead Fixture North/ });
    const south = roster.getByRole('button', { name: /^Preview lead Fixture South/ });
    await expect(north).toBeVisible();
    await expect(south).toBeVisible();
    if (coldIntake) {
      phase = 'cold-create-navigation';
      await page.getByRole('button', { name: 'Add seller', exact: true }).click();
      await expect(page.getByPlaceholder('Seller full name')).toHaveValue('Fixture Analyzer');
      await page.getByRole('button', { name: 'Create lead', exact: true }).click();
      await expect.poll(() => portalChunkHeld).toBe(true);
      const oldView = page.locator('.pbk-leads-surface');
      if (await oldView.isVisible()) {
        await expect(oldView).toHaveAttribute('aria-busy', 'true');
        await expect(page.getByRole('button', { name: 'Add seller', exact: true })).toBeDisabled();
        assert.equal(await oldView.getAttribute('data-pbk-unsaved-work'), 'false');
      } else {
        await expect(page.getByPlaceholder('Seller full name')).toHaveCount(0);
      }
      assert.equal(writes.length, 1, 'A delayed destination must not create another record');
      assert.deepEqual(unexpectedWrites, []);
      releasePortalChunk();
      await expect(page).toHaveURL(/\/leads\/fixture-created$/);
      await expect(page.getByRole('navigation', { name: 'Lead workspace sections' })).toBeVisible();
      await expect(oldView).toHaveCount(0);
      console.log(`${browserType.name()} ${viewport.width}px: cold create navigation holds intake until the destination is ready.`);
      return;
    }
    const northRow = north.locator('xpath=ancestor::*[contains(@class,"lead-mobile-card") or contains(@class,"pbk-lead-ledger-row")][1]');
    const southRow = south.locator('xpath=ancestor::*[contains(@class,"lead-mobile-card") or contains(@class,"pbk-lead-ledger-row")][1]');
    await expect(northRow.locator('[data-stage-source="ghl"]')).toContainText('Setter');
    await expect(northRow.locator('time[title="CRM stage change"]')).toHaveAttribute('datetime', savedAt);
    await expect(northRow.getByText('Consent on file', { exact: true })).toBeVisible();
    await expect(northRow.getByText('Confirm the closing date', { exact: true })).toBeVisible();
    await expect(southRow.getByText('Contact blocked', { exact: true })).toBeVisible();
    await expect(southRow.locator('[data-stage-source="ghl"]')).toHaveCount(0);
    const search = roster.getByRole('searchbox', { name: 'Search leads' });
    const smartLists = roster.getByRole('group', { name: 'Smart Lists', exact: true });
    const allLeads = smartLists.getByRole('button', { name: 'All', exact: true });
    await expect(allLeads).toHaveAttribute('aria-pressed', 'true');
    assert(await smartLists.getByRole('button').evaluateAll(buttons => buttons.every(button => {
      const box = button.getBoundingClientRect();
      return box.height >= 44 && box.left >= 0 && box.right <= innerWidth;
    })), 'Every Smart List fits and has a 44px target');
    for (const [label, matching, excluded] of [
      ['Realtors', north, south], ['Investors', south, north], ['Ava', north, south],
      ['JV Partners', south, north], ['Homeowners', north, south],
    ]) {
      const toggle = smartLists.getByRole('button', { name: label, exact: true });
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-pressed', 'true');
      await expect(matching).toBeVisible();
      await expect(excluded).toHaveCount(0);
    }
    await search.fill('Fixture South');
    await expect(roster.getByText('0 matching leads', { exact: true })).toBeVisible();
    await allLeads.click();
    await expect(allLeads).toHaveAttribute('aria-pressed', 'true');
    await expect(south).toBeVisible();
    await expect(page).not.toHaveURL(/smartList=/);
    await expect(north).toHaveCount(0);
    await expect(south).toBeVisible();
    await search.clear();
    await expect(north).toBeVisible();
    await expect(south).toBeVisible();
    phase = 'quick-lead-preview';
    const quickTrigger = roster.getByRole('button', { name: 'Quick preview for Fixture North', exact: true });
    const quickPreview = page.getByRole('dialog', { name: 'Quick preview for Fixture North', exact: true });
    const quickOpen = quickPreview.getByRole('link', { name: /^Open lead Fixture North/ });
    if (viewport.width === 390) {
      await quickTrigger.tap();
    } else {
      await north.hover();
      await expect(quickPreview).toBeVisible();
      await quickOpen.hover();
      await expect(quickPreview).toBeVisible();
    }
    await expect(quickPreview.getByText('Next step', { exact: true })).toBeVisible();
    await expect(quickPreview.getByText('Confirm the closing date', { exact: true })).toBeVisible();
    await expect(quickPreview.locator('code')).toHaveAttribute('title', 'fixture-north');
    await expect(quickOpen).toHaveAttribute('href', '/leads/fixture-north');
    const previewBox = await quickPreview.boundingBox();
    assert(previewBox && previewBox.x >= 0 && previewBox.x + previewBox.width <= viewport.width + 1);
    if (viewport.width === 390) {
      await quickPreview.getByRole('button', { name: 'Close quick preview' }).tap();
      await expect(quickPreview).toBeHidden();
      await quickTrigger.tap();
      await quickOpen.tap();
    } else {
      await page.keyboard.press('Escape');
      await expect(quickPreview).toBeHidden();
      await quickTrigger.press('Enter');
      await quickOpen.click();
    }
    await expect(page).toHaveURL(/\/leads\/fixture-north$/);
    await expect(page.locator('[data-triage-lead-id]')).toHaveAttribute('data-triage-lead-id', 'fixture-north');
    await page.getByRole('button', { name: 'Back to leads', exact: true }).click();
    await expect(north).toBeVisible();
    await expect(quickPreview).toBeHidden();
    assert.equal(writes.length, 0, 'Quick previews and exact navigation do not write lead data');
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
    if (process.env.PBK_LEADS_DESIGN_SCREENSHOTS === '1') {
      await page.screenshot({ path: join(artifactDir, `leads-${browserType.name()}-${viewport.width}.png`) });
    }

    await page.goto(`${origin}/leads?new=1`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await expect(page.getByPlaceholder('Seller full name')).toHaveValue('Fixture Analyzer');
    const createAddress = page.getByPlaceholder('Property street address');
    await page.getByPlaceholder('Columbus').fill('Example City');
    await page.getByPlaceholder('OH').fill('CA');
    await page.getByPlaceholder('43215').fill('90210');
    const intakeNotes = '  Synthetic intake notes\nKeep this exact spacing.  ';
    await page.getByRole('dialog', { name: 'Create lead', exact: true }).getByRole('textbox', { name: 'Seller notes', exact: true }).fill(intakeNotes);
    await page.getByRole('button', { name: 'Close new lead form', exact: true }).click();
    const closedDraftMarker = await page.locator('.pbk-leads-surface').getAttribute('data-pbk-unsaved-work');
    const analyzerBeforeReopen = await page.evaluate(key => {
      const before = sessionStorage.getItem(key);
      sessionStorage.setItem(key, JSON.stringify({ ...JSON.parse(before), sellerName: 'Different sample seed' }));
      return before;
    }, `${analyzerKey}:session`);
    await page.getByRole('button', { name: 'Add seller', exact: true }).click();
    await expect(page.getByPlaceholder('Columbus')).toHaveValue('Example City');
    await expect(page.getByPlaceholder('Seller full name')).toHaveValue('Fixture Analyzer');
    await expect(page.getByPlaceholder('OH')).toHaveValue('CA');
    await expect(page.getByPlaceholder('43215')).toHaveValue('90210');
    await expect(page.getByRole('dialog', { name: 'Create lead', exact: true }).getByRole('textbox', { name: 'Seller notes', exact: true })).toHaveValue(intakeNotes);
    assert.equal(closedDraftMarker, 'true', 'A closed React-only intake draft must still block automatic updates');
    assert.equal(writes.length, 0, 'Closing and reopening a draft must not create or save a lead');
    await page.evaluate(({ key, value }) => sessionStorage.setItem(key, value), { key: `${analyzerKey}:session`, value: analyzerBeforeReopen });
    const streetBox = await createAddress.boundingBox();
    const cityBox = await page.getByPlaceholder('Columbus').boundingBox();
    const stateBox = await page.getByPlaceholder('OH').boundingBox();
    assert.ok(streetBox && cityBox && stateBox && streetBox.width > stateBox.width && streetBox.y < cityBox.y,
      'Street address must get a full-width row ahead of locality');
    await page.getByRole('button', { name: 'Look up property' }).click();
    await expect(page.getByText('ATTOM took too long to respond.', { exact: true })).toBeVisible();
    await expect(createAddress).toHaveValue('47 Analyzer Fixture Road');
    await expect(page.getByPlaceholder('Seller full name')).toHaveValue('Fixture Analyzer');
    assert.equal(previews.length, 1, 'A timeout must not automatically repeat the lookup');
    await page.getByRole('button', { name: 'Retry lookup', exact: true }).click();
    const draftRows = page.getByRole('region', { name: 'ATTOM property preview' }).locator('.pbk-attom-rows');
    await expect(draftRows.getByText('1,850 sq ft', { exact: true })).toBeVisible();
    await page.getByText('Recorded transfer', { exact: true }).click();
    await expect(page.getByText('$430,000', { exact: true })).toBeHidden();
    await page.getByText('Recorded transfer', { exact: true }).click();
    await expect(page.getByText('$430,000', { exact: true })).toBeVisible();
    await expect(createAddress).toHaveValue('47 Analyzer Fixture Road');
    await expect(page.getByPlaceholder('Seller full name')).toHaveValue('Fixture Analyzer');
    assert.equal(writes.length, 0, 'A lookup must not create a lead');
    await createAddress.fill('48 Analyzer Fixture Road');
    await expect(page.getByText('1,850 sq ft', { exact: true })).toHaveCount(0);
    await createAddress.fill('47 Analyzer Fixture Road');
    await expect(page.getByText('1,850 sq ft', { exact: true })).toHaveCount(0);
    const intakeDialog = page.getByRole('dialog', { name: 'Create lead', exact: true });
    await intakeDialog.getByRole('textbox', { name: 'Seller notes', exact: true }).scrollIntoViewIfNeeded();
    const intakeGeometry = await intakeDialog.evaluate(dialog => {
      const box = selector => {
        const rect = dialog.querySelector(selector).getBoundingClientRect();
        return { top: rect.top, bottom: rect.bottom };
      };
      return { body: box('.pbk-new-lead-modal-body'), footer: box('.pbk-new-lead-modal-footer'),
        notes: box('textarea[placeholder="Anything Ava should know before the first call."]') };
    });
    assert(intakeGeometry.notes.top >= intakeGeometry.body.top - 1
      && intakeGeometry.notes.bottom <= intakeGeometry.body.bottom + 1,
    'Scrolled notes must stay inside the original modal scroll area');
    assert(intakeGeometry.footer.top >= intakeGeometry.body.bottom - 1,
      'The intake footer must not cover the form scroll area');
    if (process.env.PBK_LEADS_DESIGN_SCREENSHOTS === '1') {
      await page.getByRole('dialog', { name: 'Create lead', exact: true }).screenshot({ path: join(artifactDir, `intake-draft-${browserType.name()}-${viewport.width}.png`), animations: 'disabled' });
    }
    holdCreate = true;
    await page.getByRole('button', { name: 'Create lead', exact: true }).click();
    await expect.poll(() => writes.length).toBe(1);
    await expect(page.getByPlaceholder('Seller full name')).toBeDisabled();
    await expect(page.getByRole('dialog', { name: 'Create lead', exact: true }).getByRole('textbox', { name: 'Seller notes', exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Close new lead form', exact: true })).toBeDisabled();
    await expect(page.getByRole('dialog', { name: 'Create lead', exact: true }).getByRole('button', { name: 'Cancel', exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Add seller', exact: true })).toBeDisabled();
    releaseCreate();
    await expect(page).toHaveURL(/\/leads\/fixture-created$/);
    assert.equal(writes[0].body.property.address, '47 Analyzer Fixture Road');
    assert.equal(writes[0].body.property.arv, 240000);
    await page.getByRole('button', { name: 'Back to leads', exact: true }).click();
    await expect(north).toBeVisible();
    await expect(page.locator('.pbk-leads-surface')).toHaveAttribute('data-pbk-unsaved-work', 'false');
    await roster.getByRole('link', { name: 'Open lead Fixture North at 123 Fixture Avenue', exact: true }).click();
    await expect(page).toHaveURL(/\/leads\/fixture-north$/);
    await expect(page.getByRole('heading', { name: 'Fixture North', exact: true })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Lead workspace sections' })).toBeVisible();
    const propertyPanel = page.getByRole('region', { name: 'Property', exact: true });
    await page.getByRole('navigation', { name: 'Lead workspace sections' }).getByRole('link', { name: 'Property', exact: true }).click();
    await expect(propertyPanel.getByRole('heading', { name: 'Property', exact: true })).toBeFocused();
    const overviewTab = propertyPanel.getByRole('tab', { name: 'Overview', exact: true });
    const recordTab = propertyPanel.getByRole('tab', { name: 'Property record', exact: true });
    const photosTab = propertyPanel.getByRole('tab', { name: 'Photos', exact: true });
    await expect(overviewTab).toHaveAttribute('aria-selected', 'true');
    const overview = propertyPanel.getByRole('tabpanel', { name: 'Overview' });
    await expect(overview.getByText('Occupancy', { exact: true })).toBeVisible();
    await expect(propertyPanel.getByText('1,600 sq ft', { exact: true })).toBeVisible();
    assert.equal(previews.length, 2, 'Opening Property must not trigger an ATTOM preview');
    assert.equal(enrichments.length, 0, 'Opening Property must not refresh saved evidence');
    await overviewTab.focus();
    await page.keyboard.press('ArrowRight');
    await expect(recordTab).toBeFocused();
    await page.keyboard.press('Enter');
    const record = propertyPanel.getByRole('tabpanel', { name: 'Property record' });
    await record.getByRole('button', { name: 'Refresh property intelligence', exact: true }).click();
    const differences = record.locator('.pbk-attom-rows');
    await expect(differences.getByText('1,850 sq ft', { exact: true })).toBeVisible();
    await record.getByRole('button', { name: /^Differences only/ }).click();
    await expect(differences.getByText('1,600 sq ft', { exact: true })).toBeVisible();
    await expect(differences.getByText('Differs', { exact: true })).toBeVisible();
    await expect(differences.locator('dt').first()).toHaveText('Living area');
    await expect(differences.getByText('Property type', { exact: true })).toHaveCount(0);
    const saved = await differences.getByText('1,600 sq ft', { exact: true }).boundingBox();
    const sourced = await differences.getByText('1,850 sq ft', { exact: true }).boundingBox();
    assert.ok(saved && sourced && sourced.x > saved.x, 'Saved and provider values occupy separate columns');
    await expect(record.getByText('$430,000', { exact: true })).toBeVisible();
    await record.getByText('Recorded transfer', { exact: true }).click();
    await expect(record.getByText('$430,000', { exact: true })).toBeHidden();
    await record.getByText('Recorded transfer', { exact: true }).click();
    await expect(record.getByText('$430,000', { exact: true })).toBeVisible();
    await photosTab.click();
    await expect(propertyPanel.getByRole('tabpanel', { name: 'Photos' }).getByText('No photos loaded.')).toBeVisible();
    await expect(propertyPanel.getByRole('tabpanel', { name: 'Photos' }).getByRole('img')).toHaveCount(0);
    await expect(record).toBeHidden();
    await recordTab.click();
    await expect(differences.getByText('1,850 sq ft', { exact: true })).toBeVisible();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (process.env.PBK_LEADS_DESIGN_SCREENSHOTS === '1') {
      await propertyPanel.screenshot({ path: join(artifactDir, `property-workspace-${browserType.name()}-${viewport.width}.png`) });
    }
    assert.equal(writes.length, 1, 'Property refresh must not use a generic lead write');
    assert.deepEqual(previews, [
      { street: '47 Analyzer Fixture Road', city: 'Example City', state: 'CA', zip: '90210' },
      { street: '47 Analyzer Fixture Road', city: 'Example City', state: 'CA', zip: '90210' },
    ]);
    assert.deepEqual(enrichments.map(({ leadId, expectedPropertyAddress }) => ({ leadId, expectedPropertyAddress })), [
      { leadId: 'fixture-north', expectedPropertyAddress: { street: '123 Fixture Avenue', city: 'Example City', state: 'CA', zip: '90210' } },
    ]);
    await expect(page.getByText('Confirm the closing date')).toBeVisible();
    assert.equal(await page.evaluate(() =>
      document.querySelector('#lead-timeline').getBoundingClientRect().left <
      document.querySelector('#lead-numbers').getBoundingClientRect().left
    ), viewport.width >= 981, 'Underwriting sits beside the timeline on desktop only');
    if (process.env.PBK_LEADS_DESIGN_SCREENSHOTS === '1') {
      await page.screenshot({ path: join(artifactDir, `lead-portal-${browserType.name()}-${viewport.width}.png`) });
    }
    const timeline = page.getByRole('link', { name: 'Timeline', exact: true });
    await timeline.click();
    await expect(page.getByRole('heading', { name: 'Seller timeline' })).toBeFocused();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));

    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    const edit = page.getByRole('dialog', { name: 'Edit complete seller profile' });
    await edit.getByLabel('Seller name', { exact: true }).fill('Fixture North Updated');
    await edit.getByRole('button', { name: 'Save seller profile' }).click();
    await expect(page.getByRole('heading', { name: 'Fixture North Updated', exact: true })).toBeVisible();
    assert.equal(writes[1].path, '/api/leads/fixture-north');
    assert.equal(writes[1].body.name, 'Fixture North Updated');

    const beforeAnalyzer = enrichments.length;
    const openAnalyzer = page.getByRole('button', { name: 'Open Analyzer', exact: true });
    const backToLead = page.getByRole('link', { name: 'Back to lead', exact: true });
    const analyzerRecord = page.getByText('ATTOM public records · Saved record', { exact: true });
    const compAddress = page.getByRole('textbox', { name: 'Comp A address', exact: true });
    phase = 'north-analyzer';
    note('transition-start', '/deal/fixture-north');
    await openAnalyzer.click();
    await expect(page).toHaveURL(/\/deal\/fixture-north(?:#|$)/);
    await expect(analyzerRecord).toBeVisible({ timeout: 20_000 });
    note('analyzer-ready', '/deal/fixture-north');
    await expect(page.locator('#deal-arv')).toHaveValue('250000');
    await expect(compAddress).toHaveValue('12 North Fixture Avenue');
    await analyzerRecord.click();
    await expect(page.getByText('001-02', { exact: true })).toBeVisible();
    await page.getByText('CRM handoff · Linked lead', { exact: true }).click();
    await expect(page.getByText('Lead ID: fixture-north', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Seller name', { exact: true })).toHaveValue('Fixture North Updated');
    assert.equal(enrichments.length, beforeAnalyzer, 'Opening North Analyzer must only read saved evidence');
    await expect(backToLead).toBeVisible();
    await backToLead.click();
    await expect(page).toHaveURL(/\/leads\/fixture-north#lead-record$/);
    await expect(recordTab).toHaveAttribute('aria-selected', 'true', { timeout: 20_000 });
    await expect(propertyPanel.getByRole('heading', { name: 'Property', exact: true })).toBeFocused();
    await propertyPanel.getByRole('tab', { name: 'Comps', exact: true }).click();
    await propertyPanel.getByRole('link', { name: 'Open Analyzer', exact: true }).click();
    await expect(compAddress).toHaveValue('12 North Fixture Avenue');
    await page.reload();
    await expect(compAddress).toHaveValue('12 North Fixture Avenue');
    await backToLead.press('Enter');
    await expect(page).toHaveURL(/\/leads\/fixture-north#lead-comps$/);
    await expect(propertyPanel.getByRole('tab', { name: 'Comps', exact: true })).toHaveAttribute('aria-selected', 'true', { timeout: 20_000 });
    await photosTab.click();
    await openAnalyzer.click();
    await backToLead.click();
    await expect(page).toHaveURL(/\/leads\/fixture-north#lead-photos$/);
    await expect(photosTab).toHaveAttribute('aria-selected', 'true', { timeout: 20_000 });
    await overviewTab.click();
    await openAnalyzer.click();
    await backToLead.click();
    await expect(page).toHaveURL(/\/leads\/fixture-north#lead-property$/);
    await expect(overviewTab).toHaveAttribute('aria-selected', 'true', { timeout: 20_000 });
    await page.getByRole('button', { name: 'Back to leads', exact: true }).click();
    await roster.getByRole('link', { name: 'Open lead Fixture South at 123 Fixture Avenue', exact: true }).click();
    await openAnalyzer.click();
    await expect(page).toHaveURL(/\/deal\/fixture-south$/);
    await expect(compAddress).toHaveValue('97 South Fixture Avenue');
    await expect(page.getByRole('spinbutton', { name: 'Comp A sold price', exact: true })).toHaveValue('310000');
    await expect(page.getByRole('spinbutton', { name: 'Bedrooms', exact: true })).toHaveValue('3');
    await analyzerRecord.click();
    await expect(page.getByText('002-03', { exact: true })).toBeVisible();
    await expect(page.getByText('001-02', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('spinbutton', { name: 'Square footage', exact: true })).toHaveValue('1600');
    await page.reload();
    await expect(compAddress).toHaveValue('97 South Fixture Avenue');
    await analyzerRecord.click();
    await expect(page.getByText('002-03', { exact: true })).toBeVisible();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (process.env.PBK_LEADS_DESIGN_SCREENSHOTS === '1') {
      await page.screenshot({ path: join(artifactDir, `lead-analyzer-${browserType.name()}-${viewport.width}.png`) });
    }
    await backToLead.click();
    await expect(page).toHaveURL(/\/leads\/fixture-south$/);
    await expect(overviewTab).toHaveAttribute('aria-selected', 'true', { timeout: 20_000 });
    assert.equal(enrichments.length, beforeAnalyzer, 'Opening and returning from Analyzer must only read saved evidence');
    assert.equal(previews.length, 2, 'Changing leads must not call property preview');
    await page.goto(`${origin}/leads/fixture-north`);
    const deleteButton = page.getByRole('button', { name: 'Delete lead', exact: true });
    await deleteButton.click();
    const confirm = page.getByRole('alertdialog', { name: 'Delete Fixture North Updated?' });
    await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();
    assert.equal(writes.length, 2, 'Cancel must not delete a lead');
    await deleteButton.click();
    await confirm.getByRole('button', { name: 'Delete lead', exact: true }).click();
    await expect(page).toHaveURL(/\/leads$/);
    await expect(south).toBeVisible();
    await expect(north).toHaveCount(0);
    await expect(roster.getByRole('button', { name: /^Preview lead Fixture North Updated/ })).toHaveCount(0);
    assert.deepEqual(writes.map(({ method, path }) => [method, path]), [
      ['POST', '/api/leads'], ['PATCH', '/api/leads/fixture-north'], ['DELETE', '/api/leads/fixture-north'],
    ]);
    assert.deepEqual(unexpectedWrites, []);
    if (trace) console.log(JSON.stringify({ diagnostic: 'lead-design-success', engine: browserType.name(), width: viewport.width,
      transitions }));
    console.log(`${browserType.name()} ${viewport.width}px: quick preview, exact Analyzer handoff, lead tab restoration, and explicit refresh checks passed.`);
  } catch (error) {
    if (trace && page) {
      console.log(JSON.stringify({ diagnostic: 'lead-design-failure', engine: browserType.name(), width: viewport.width,
        phase, path: new URL(page.url()).pathname, headings: await page.locator('h1,h2').allTextContents().catch(() => []),
        pending: [...pending.values()], events: events.slice(-100) }));
      await page.screenshot({ path: join(artifactDir, `failure-${browserType.name()}-${viewport.width}-${process.pid}.png`) }).catch(() => {});
    }
    throw error;
  } finally {
    releaseCreate?.();
    releasePortalChunk?.();
    if (trace && page) await page.context().tracing.stop({ path: join(artifactDir, `trace-${browserType.name()}-${viewport.width}-${process.pid}.zip`) }).catch(() => {});
    await browser.close();
  }
}

try {
  const coldOnly = process.env.PBK_LEADS_DESIGN_COLD_ONLY === '1';
  if (engine !== 'webkit') {
    if (!coldOnly) {
      await verify(chromium, { width: 1440, height: 900 });
      await verify(chromium, { width: 390, height: 844 }, devices['Pixel 7']);
    }
    await verify(chromium, { width: 1440, height: 900 }, {}, true);
    await verify(chromium, { width: 390, height: 844 }, devices['Pixel 7'], true);
  }
  if (engine !== 'chromium') {
    if (!coldOnly) await verify(webkit, { width: 390, height: 844 }, devices['iPhone 13']);
    await verify(webkit, { width: 390, height: 844 }, devices['iPhone 13'], true);
  }
} finally {
  if (buildArgument) await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()));
  else await server.close();
}
