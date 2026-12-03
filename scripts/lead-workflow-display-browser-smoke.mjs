import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createServer as createPortReservation } from 'node:net';
import { isAbsolute, join, resolve } from 'node:path';
import { chromium, webkit, devices, expect as baseExpect } from '@playwright/test';
import { createTriagePreview, fixtureResponse } from './fixtures/faster-triage-fixture.mjs';

const expect = baseExpect.configure({ timeout: 20_000 });
const probeStaleGuard = process.argv.includes('--probe-stale-guard');
const relationshipOnly = process.argv.includes('--relationships');
assert(!probeStaleGuard || !process.argv.includes('--initial'), 'The stale-guard negative control requires the complete scenario');
const argument = process.argv.indexOf('--artifacts');
const artifacts = argument < 0 ? null : process.argv[argument + 1];
if (argument >= 0 && (!artifacts || !isAbsolute(artifacts))) throw Error('Artifacts directory must be absolute');
if (artifacts) mkdirSync(artifacts, { recursive: true });
const scratch = mkdtempSync(join(tmpdir(), 'pbk-workflow-'));
const wording = '  Keep my wording.\nCall only after I confirm.  ';
const records = [
  { id: 'sample-1', seller: { name: 'Sample Ava' }, assignedAgent: 'Ava', bant: { nextStep: wording }, ghlPipeline: { stageLabel: 'Setter', occurredAt: '2026-11-20T12:00:00Z', nextStageId: 'review', stages: [{ id: 'review', label: 'Acquisitions' }] } },
  { id: 'sample-10', seller: { name: 'Sample Manual' }, assignedAgent: 'Sample Setter', stage: 'Contacted', status: 'replied', bant: { nextStep: 'Manual only.' }, dnc: true },
  { id: 'sample-empty', seller: { name: 'Sample Empty' }, assignedAgent: '', bant: { nextStep: '' } },
  { id: 'sample-conflict', seller: { name: 'Sample Conflict' }, assignedAgent: 'Ava', assignment: { assignedAgent: 'Setter' } },
  { id: 'storage-row-partial', leadId: 'sample-partial', seller: { name: 'Sample Partial' }, stage: 'new', status: 'new' },
  { id: 'sample/a?#%', seller: { name: 'Sample Encoded' }, assignedAgent: 'Manual', bant: { nextStep: `<b>Literal</b> ${'UnbrokenWord'.repeat(35)}` }, ghlPipeline: { stageLabel: 'Saved stage', occurredAt: '2026-02-28T10:30:00+24:00' } },
].map((lead, i) => ({ property: { address: `${i + 1} Fictional Avenue`, city: 'Example City', state: 'CA' }, score: 90 - i, ...lead }));
records[0].ghlRelationship = { roles: ['realtors', 'investors', 'jv-partners'], opportunities: [
  { id: 'opportunity-one', pipeline: 'Realtor Partners', stage: 'Partner introduction', status: 'open' },
] };
records[1].ghlRelationship = { roles: ['investors'], opportunities: [] };
if (relationshipOnly) {
  records.unshift(
    { id: 'ghl-test-location-test-fixture', source: 'gohighlevel', seller: { name: 'pbk staging qa home mobile 20261104161511 no outreach' },
      ghlRelationship: { locationId: 'test-location', contactId: 'test-fixture', roles: [] }, score: 99 },
    { id: 'ghl-test-location-unverified', source: 'gohighlevel', seller: { name: 'pbk qa outreach consultant' },
      ghlRelationship: { locationId: 'test-location', contactId: 'unverified', roles: [] }, score: 98 },
  );
}
records.push(...Array.from({ length: 6 }, (_, i) => ({ id: `sample-page-${i}`, seller: { name: `Sample Page ${i}` }, assignedAgent: 'Sample Setter', score: 30 })));
const before = JSON.stringify(records);
let server;
try {
  const reservation = createPortReservation();
  await new Promise((done, reject) => { reservation.once('error', reject); reservation.listen(0, '127.0.0.1', done); });
  const port = reservation.address().port;
  await new Promise(done => reservation.close(done));
  const preview = await createTriagePreview(port, { cacheDir: join(scratch, 'vite-cache') });
  server = preview.server;
  const { origin } = preview;
  const matrix = relationshipOnly ? [[chromium, 1440, 'dark'], [chromium, 390, 'dark']]
    : process.argv.includes('--initial') || probeStaleGuard ? [[chromium, 1440, 'dark']] : [
    [chromium, 1440, 'dark'], [chromium, 390, 'dark'], [chromium, 1280, 'light'], [webkit, 390, 'dark'], [webkit, 320, 'light'],
  ];
  for (const [type, width, theme] of matrix) {
    const browser = await type.launch();
    try {
      const context = await browser.newContext({ ...(type === webkit ? devices['iPhone 13'] : {}), viewport: { width, height: 1000 }, colorScheme: theme, serviceWorkers: 'block' });
      const page = await context.newPage();
      const businessWrites = [], requests = [], external = [], errors = [];
      let handshakes = 0, held = false, release;
      page.on('pageerror', error => errors.push(error.message));
      await page.routeWebSocket('**/*', socket => socket.close());
      await page.addInitScript(theme => {
        localStorage.setItem('pbk:prefs:v1', JSON.stringify({ theme, railCollapsed: false, tourCompleted: true }));
        if (!localStorage.getItem('pbk:compose:draft')) localStorage.setItem('pbk:compose:draft', JSON.stringify({ channel: 'sms', recipient: '+12025550101', leadId: 'sample-1', message: 'Unsent sample draft', sendLater: false, sendAt: '' }));
        if (!localStorage.getItem('pbk:test:cache')) localStorage.setItem('pbk:test:cache', 'Existing sample cache');
      }, theme);
      await page.route('**/*', async route => {
        const request = route.request(), url = new URL(request.url());
        const path = url.searchParams.get('path') || url.pathname;
        if (url.origin !== origin) { external.push(request.url()); return route.abort(); }
        if (path === '/api/state/stream/session') { handshakes++; return route.fulfill({ json: { ok: false } }); }
        if (request.method() !== 'GET') { businessWrites.push(`${request.method()} ${path}`); return route.abort(); }
        // Negative control mutates only the fixture-served module, never the source file.
        if (probeStaleGuard && url.pathname === '/src/app/routes/Leads.tsx') {
          const response = await route.fetch();
          const source = await response.text();
          const guard = 'if (cancelled || requestId !== requestTracker.current) return;';
          assert(source.includes(guard), 'Negative-control source anchor must match the real module');
          console.log('Negative control: disabling only sample-browser detail cancellation');
          return route.fulfill({ response, body: source.replace(guard, 'if (false) return;') });
        }
        if (!/^\/(?:api\/|state$|health$|status$|events$|invoke$|metrics$|\.netlify\/functions\/)/.test(path)) return route.continue();
        requests.push(path);
        if (path.includes('property-data')) throw Error('Unexpected property hydration');
        if (path === '/state') return route.fulfill({ json: { leadImports: records, calls: [], activity: [], approvals: [], messages: [], contracts: [] } });
        if (path === '/api/leads') return route.fulfill({ json: { ok: true, leads: records } });
        const match = path.match(/^\/api\/leads\/([^/]+)(?:\/full)?$/);
        if (match) {
          const id = decodeURIComponent(match[1]);
          const delayed = held && id === records[0].id;
          if (delayed) await new Promise(done => { release = done; });
          const lead = records.find(lead => (lead.leadId ?? lead.id) === id);
          return route.fulfill({ json: { ok: true, lead: delayed
            ? { ...lead, assignedAgent: 'STALE RESPONSE OWNER', bant: { nextStep: 'STALE RESPONSE INSTRUCTION' } }
            : id === 'sample-partial' ? { ...lead, assignment: { leadId: id, assignedAgent: 'Saved Setter' }, bant: { leadId: id, nextStep: 'Saved detail only.' } } : lead } });
        }
        return route.fulfill({ json: fixtureResponse(path, url.searchParams) });
      });
      console.log(`${type.name()} ${width}: loading isolated Leads`);
      await page.goto(`${origin}/leads`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
      const roster = page.getByRole('region', { name: 'Seller roster', exact: true });
      const group = (id, selected = false) => page.locator(`[data-lead-workflow-id="${id}"]${selected ? '.is-preview' : ':not(.is-preview)'}`).filter({ visible: true });
      const previewButton = name => roster.getByRole('button', { name: new RegExp(`^Preview lead ${name} at`) });
      if (relationshipOnly) {
        await expect(group('ghl-test-location-unverified')).toHaveCount(1);
        await expect(group('ghl-test-location-test-fixture')).toHaveCount(0);
        for (const [smartList, expected] of [['Realtors', 1], ['Investors', 2], ['JV Partners', 1]]) {
          await page.getByRole('button', { name: smartList, exact: true }).click();
          await expect(roster.locator('[data-lead-workflow-id]:not(.is-preview)').filter({ visible: true })).toHaveCount(expected);
          await expect(group('sample-1')).toHaveCount(1);
        }
        await group('sample-1').getByRole('link', { name: /^Open lead/ }).click();
        await expect(page).toHaveURL(/\/leads\/sample-1(?:\?.*)?$/);
        await page.getByText('GoHighLevel opportunities (1)', { exact: true }).click();
        await expect(page.getByText('Realtor Partners · Partner introduction · open', { exact: true })).toBeVisible();
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Relationship details fit the viewport');
        assert.deepEqual(businessWrites, []);
        console.log(`${type.name()} ${width}: relationships, exact record and overflow passed`);
        continue;
      }
      await expect(group('sample-1')).toContainText('Assigned to');
      await expect(group('sample-1')).toContainText('Ava');
      const storageBefore = await page.evaluate(() => ({ local: { ...localStorage }, session: { ...sessionStorage } }));
      await expect(group('sample-1').getByText(wording, { exact: true })).toBeVisible();
      const nextAction = group('sample-1').locator('.pbk-lead-next-action');
      await expect(nextAction.getByText(wording, { exact: true })).toBeVisible();
      await expect(nextAction.getByRole('link', { name: /^Open lead/ })).toHaveAttribute('href', '/leads/sample-1');
      await expect(nextAction.locator('[data-lead-roster-reference]')).toHaveText('sample-1');
      await expect(group('sample-10').getByRole('link', { name: /^Open lead/ })).toHaveAttribute('href', '/leads/sample-10');
      await expect(group('sample-partial').getByRole('link', { name: /^Open lead/ })).toHaveAttribute('href', '/leads/sample-partial');
      assert(await nextAction.evaluate(node => node.scrollWidth <= node.clientWidth), 'Next step and action fit inside the row');
      await expect(group('sample-1')).toContainText('Next stage for review');
      await expect(group('sample-empty')).toContainText('Unassigned');
      await expect(group('sample-empty')).toContainText('No next step recorded');
      await expect(group('sample-conflict')).toContainText('Assignment needs review');
      await expect(group('sample-partial')).toContainText('Assignment unavailable');
      await expect(group('sample-partial')).toContainText('Next step unavailable');
      await expect(group('sample-partial').locator('[data-stage-source="pbk"]')).toHaveText('PBKnew');
      await expect(group('storage-row-partial')).toHaveCount(0);
      await expect(group('sample-10')).toContainText('Contact blocked');
      await expect(group('sample-10').locator('[data-stage-source="pbk"]')).toHaveText('PBKContacted');
      await expect(group('sample/a?#%').locator('time')).toHaveCount(0);
      assert.equal(await group('sample/a?#%').locator('b').count(), 0, 'HTML-looking next-step text stays literal');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${type.name()} ${width}: no overflow`);
      assert(await roster.locator('button, a[href]').evaluateAll(nodes => nodes.every(node => {
        if (node.getClientRects().length) return true;
        node.focus();
        return document.activeElement !== node;
      })), 'Hidden responsive actions cannot take focus');
      const detailIds = requests.flatMap(path => {
        const match = path.match(/^\/api\/leads\/([^/]+)\/full$/);
        return match ? [decodeURIComponent(match[1])] : [];
      });
      assert(detailIds.every(id => id === records[0].id), `No per-row hydration: ${JSON.stringify(detailIds)}`);
      await previewButton('Sample Ava').focus();
      await previewButton('Sample Ava').press('Enter');
      await expect(group('sample-1', true)).toBeVisible();
      await expect(group('sample-1', true)).toHaveAccessibleName('Selected lead workflow for Sample Ava');
      const workflowText = (context) => context.locator(
        '.pbk-lead-workflow-next, [data-lead-roster-reference], .pbk-lead-workflow-assignment, .pbk-lead-workflow-line'
      ).allTextContents();
      assert.deepEqual(await workflowText(group('sample-1', true)), await workflowText(group('sample-1')));
      const previewActions = page.locator('.pbk-lead-workflow-context.is-preview + div > button');
      assert(await previewActions.evaluateAll(nodes => nodes.every(node => node.getBoundingClientRect().height >= 44)), 'Preview actions retain 44px targets');
      await expect(group('sample-1', true)).not.toContainText(/Working now|Verified|Overdue|Appointment confirmed/);
      await page.evaluate(() => document.fonts.ready);
      assert(await page.evaluate(async () => {
        const families = ['PBK Plus Jakarta Sans', 'Fraunces', 'PBK JetBrains Mono NF'];
        for (const family of families) if (!(await document.fonts.load(`14px "${family}"`)).length) return false;
        return true;
      }), 'PBK local fonts load');
      if (artifacts) await page.screenshot({ path: join(artifacts, `leads-${type.name()}-${width}-${theme}.png`), fullPage: true });
      if (process.argv.includes('--initial')) { console.log('Initial Chromium workflow display passed'); continue; }
      const search = roster.getByRole('searchbox', { name: 'Search leads' });
      await search.fill('Sample Manual');
      await expect(previewButton('Sample Ava')).toHaveCount(0);
      await expect(previewButton('Sample Manual')).toBeVisible();
      await search.clear();
      await expect(previewButton('Sample Ava')).toBeVisible();
      const pager = page.getByRole('navigation', { name: 'Seller roster pages', exact: true });
      await pager.getByRole('button', { name: 'Next leads page', exact: true }).click();
      await expect(pager).toContainText('Page 2 of 2');
      await expect(previewButton('Sample Page 5')).toBeVisible();
      await pager.getByRole('button', { name: 'Previous leads page', exact: true }).click();
      await expect(pager).toContainText('Page 1 of 2');
      await roster.getByRole('button', { name: 'Hot 80+', exact: true }).click();
      await expect(pager).toContainText('Page 1 of 1');
      await roster.getByRole('button', { name: 'Any status', exact: true }).click();
      await previewButton('Sample Partial').click();
      await expect(group('sample-partial', true)).toContainText('Saved Setter');
      await expect(group('sample-partial')).toContainText('Saved Setter');
      assert(requests.includes('/api/leads/sample-partial/full'), 'Richer metadata comes only from existing exact-ID selected detail');
      const isLeadResponse = (response, suffix) => {
        const url = new URL(response.url());
        return response.request().method() === 'GET'
          && (url.searchParams.get('path') || url.pathname) === `/api/leads/${records[0].id}/${suffix}`;
      };
      const lastCallResponse = page.waitForResponse(response => isLeadResponse(response, 'last-call'), { timeout: 20_000 });
      held = true;
      await previewButton('Sample Ava').click();
      await expect.poll(() => Boolean(release)).toBe(true);
      assert.equal(await (await lastCallResponse).finished(), null);
      await previewButton('Sample Manual').click();
      await expect(group('sample-10', true)).toContainText('Sample Setter');
      const delayedResponse = page.waitForResponse(response => isLeadResponse(response, 'full'), { timeout: 20_000 });
      held = false; release();
      assert.equal(await (await delayedResponse).finished(), null, 'The delayed response must finish before stale-state checks');
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      await expect(group('sample-1').locator('.pbk-lead-workflow-assignment > span:last-child')).toHaveText('Ava');
      assert.equal(await group('sample-1').locator('.pbk-lead-workflow-next > span:last-child').first().textContent(), wording);
      await expect(group('sample-10', true)).toContainText('Sample Setter');
      await expect(group('sample-10', true)).toContainText('Manual only.');
      await expect(group('sample-10', true)).not.toContainText(wording);
      await previewButton('Sample Encoded').click();
      const selected = group('sample/a?#%', true);
      await expect(selected).toBeVisible();
      const fullText = records[5].bant.nextStep;
      assert.equal(await selected.locator('.pbk-lead-workflow-next > span:last-child').first().textContent(), fullText);
      assert.equal(await selected.evaluate(node => node.scrollWidth <= node.clientWidth), true);
      assert.equal(await selected.locator('.pbk-lead-workflow-next').first().evaluate(node => getComputedStyle(node).webkitLineClamp), 'none');
      if (artifacts) {
        await selected.scrollIntoViewIfNeeded();
        await selected.evaluate(node => {
          for (let parent = node.parentElement; parent; parent = parent.parentElement) {
            if (parent.scrollHeight > parent.clientHeight && /auto|scroll/.test(getComputedStyle(parent).overflowY)) {
              parent.scrollTop += Math.max(0, node.getBoundingClientRect().bottom - (innerHeight - 110));
              break;
            }
          }
        });
        await selected.screenshot({ path: join(artifacts, `workflow-detail-${type.name()}-${width}-${theme}.png`) });
      }
      const open = page.getByRole('link', { name: 'Open lead Sample Encoded at 6 Fictional Avenue', exact: true });
      await expect(open).toBeVisible();
      assert.equal(await open.evaluate(node => node.getBoundingClientRect().height >= 44), true);
      await open.click({ trial: true });
      const rosterReference = await group(records[5].id).locator('[data-lead-roster-reference]').textContent();
      await open.focus(); await open.press('Enter');
      await expect(page).toHaveURL(`${origin}/leads/${encodeURIComponent(records[5].id)}`);
      await expect(page.locator('[data-triage-lead-id]')).toHaveText(rosterReference);
      await page.getByRole('button', { name: 'Back to leads', exact: true }).click();
      await expect(open).toBeFocused();
      await page.reload();
      await expect(roster).toBeVisible();
      const storageAfter = await page.evaluate(() => ({ local: { ...localStorage }, session: { ...sessionStorage } }));
      for (const key of ['pbk:compose:draft', 'pbk:test:cache']) assert.equal(storageAfter.local[key], storageBefore.local[key]);
      assert.deepEqual(businessWrites, []); assert.deepEqual(external, []); assert.deepEqual(errors, []);
      assert.equal(JSON.stringify(records), before);
      console.log(`${type.name()} ${width} ${theme}: metadata, exact-ID, stale detail, navigation, reload, zero business writes; ${handshakes} isolated handshakes`);
    } finally { await browser.close(); }
  }
} finally {
  await server?.close();
  if (resolve(scratch).startsWith(resolve(tmpdir()) + '\\') || resolve(scratch).startsWith(resolve(tmpdir()) + '/')) rmSync(scratch, { recursive: true, force: true });
}
