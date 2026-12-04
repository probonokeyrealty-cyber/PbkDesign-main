import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, expect as baseExpect, webkit } from '@playwright/test';
import { createServer, preview } from 'vite';

process.env.PBK_DEV_BRIDGE_URL = 'http://127.0.0.1:1';
const built = process.argv.includes('--preview');
const address = { host: '127.0.0.1', port: 0 };
const server = built
  ? await preview({ preview: address })
  : await createServer({ server: { ...address, watch: null } });
if (!built) await server.listen();
const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
const expect = baseExpect.configure({ timeout: 20_000 });
const output = process.argv.find((arg) => arg.startsWith('--screenshots='))?.slice(14);
if (output) mkdirSync(output, { recursive: true });

const firstAddress = '12 First Fixture Avenue';
const secondAddress = '34 Second Fixture Street';
const first = {
  id: 'fixture-first',
  leadId: 'fixture-first',
  seller: { name: 'Jordan Fixture' },
  property: { address: firstAddress },
  participantRole: 'real_estate_agent',
  score: 87,
  assignment: { stage: 'negotiating', assignedAgent: 'Ava' },
  bant: { nextStep: 'Confirm the first seller closing date' },
};
const second = {
  ...first,
  id: 'fixture-second',
  leadId: 'fixture-second',
  property: { address: secondAddress },
  participantRole: undefined,
  ghlRelationship: { roles: ['investors', 'jv-partners'] },
  assignment: { stage: 'lead', assignedAgent: 'Fixture Operator' },
  compliance: { dncStatus: 'blocked' },
  bant: { nextStep: 'Review the second seller title report' },
};
const qa = {
  id: 'ghl-fixture-location-fixture-contact',
  source: 'gohighlevel',
  seller: { name: 'PBK QA No Outreach' },
  ghlRelationship: { locationId: 'fixture-location', contactId: 'fixture-contact', roles: [] },
};
const rows = [first, second, qa];

async function verify(engine, width) {
  const browser = await engine.launch();
  try {
    const context = await browser.newContext({
      viewport: { width, height: 900 },
      hasTouch: width < 720,
      serviceWorkers: 'block',
    });
    const page = await context.newPage();
    await context.routeWebSocket('**/*', (socket) => socket.close());
    await context.addInitScript(
      ({ fixtureOrigin, theme }) => {
        if (location.origin !== fixtureOrigin) return;
        localStorage.setItem(
          'pbk:local:openclaw-config',
          JSON.stringify({ endpoint: fixtureOrigin, apiKey: 'local-test-fixture' })
        );
        localStorage.setItem('pbk:prefs:v1', JSON.stringify({ theme, tourCompleted: true }));
      },
      { fixtureOrigin: origin, theme: width === 320 ? 'light' : 'dark' }
    );
    const mutations = [];
    const detailReads = [];
    let rosterUnavailable = false;
    let emptyRoster = false;
    await context.route('**/*', (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname;
      const json = (body, status = 200) => route.fulfill({ status, json: body });
      if (path === '/api/state/stream/session' && url.origin === origin) return json({ ok: false });
      if (request.method() !== 'GET') {
        mutations.push(`${request.method()} ${path}`);
        return route.abort();
      }
      if (url.origin !== origin) return route.abort();
      if (path === '/state' || path === '/api/state') return json({ leadImports: [] });
      if (path === '/api/leads') {
        if (rosterUnavailable) return json({ ok: false, error: 'Fixture roster unavailable' }, 503);
        return json({ ok: true, leads: emptyRoster ? [] : rows });
      }
      const leadId = /^\/api\/leads\/([^/]+)\/full$/.exec(path)?.[1];
      if (leadId) {
        detailReads.push(leadId);
        return json({ ok: true, lead: rows.find((lead) => lead.id === leadId) });
      }
      if (/^\/(api\/|health$|events$|invoke$)/.test(path)) return json({ ok: true, items: [] });
      return route.continue();
    });
    const noOverflow = async () =>
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const roster = page.getByRole('region', { name: 'Seller roster', exact: true });
    const lists = roster.getByRole('group', { name: 'Smart Lists', exact: true });
    const toggle = (name) => lists.getByRole('button', { name, exact: true });
    const search = roster.getByRole('searchbox', { name: 'Search leads' });
    const previewName = (address) => `Quick preview for Jordan Fixture at ${address}`;
    const trigger = (address) =>
      roster.getByRole('button', { name: previewName(address), exact: true });
    const dialog = (address) =>
      page.getByRole('dialog', { name: previewName(address), exact: true });

    await page.goto(`${origin}/leads`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('button', { name: 'Add seller', exact: true })).toBeVisible();
    await page
      .getByRole('link', { name: 'Browse Smart Lists', exact: true })
      .click({ timeout: 5000 });
    await expect(page).toHaveURL(/view=read-only/);
    await expect(page.getByText('Read-only', { exact: true })).toBeVisible();
    await expect(
      page.getByRole('button', { name: /Add seller|^Edit |^Call |^Text |to nurture/ })
    ).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Batch review', exact: true })).toHaveCount(0);
    await expect(trigger(firstAddress)).toBeVisible();
    await expect(trigger(secondAddress)).toBeVisible();
    await expect(roster.getByText('PBK QA No Outreach')).toHaveCount(0);
    assert(
      await roster.getByRole('group', { name: 'Lead readiness' }).evaluate((group) => {
        const bounds = group.getBoundingClientRect();
        return Array.from(group.querySelectorAll('button')).every((button) => {
          const item = button.getBoundingClientRect();
          return item.left >= bounds.left && item.right <= bounds.right + 1;
        });
      }),
      'Readiness filters must fit without horizontal scrolling'
    );
    await noOverflow();
    if (output) await page.screenshot({ path: join(output, `leads-reader-${width}.png`) });

    await toggle('Ava').click();
    await expect(trigger(firstAddress)).toBeVisible();
    await expect(trigger(secondAddress)).toHaveCount(0);
    await toggle('Investors').click();
    await expect(trigger(secondAddress)).toBeVisible();
    await expect(trigger(firstAddress)).toHaveCount(0);
    await search.fill('missing fixture');
    await expect(roster.getByText('No leads match this search and filter.')).toBeVisible();
    await roster.getByRole('button', { name: 'Clear filters', exact: true }).click();
    await expect(toggle('All')).toHaveAttribute('aria-pressed', 'true');
    await expect(search).toHaveValue('');
    await expect(trigger(firstAddress)).toBeVisible();

    if (width < 720) await trigger(firstAddress).tap();
    else await trigger(firstAddress).hover();
    const a = dialog(firstAddress);
    await expect(a.getByText('Confirm the first seller closing date')).toBeVisible();
    await expect(a.getByText(secondAddress, { exact: true })).toHaveCount(0);
    await expect(a.getByRole('link', { name: /^Open lead Jordan Fixture/ })).toHaveAttribute(
      'href',
      '/leads/fixture-first'
    );
    if (width < 720) await a.getByRole('button', { name: 'Close quick preview' }).tap();
    else await page.keyboard.press('Escape');
    await expect(a).toBeHidden();

    await toggle('JV Partners').click();
    await search.fill('Second Fixture');
    await trigger(secondAddress).press('Enter');
    const b = dialog(secondAddress);
    await expect(b.getByText(secondAddress, { exact: true })).toBeVisible();
    await expect(b.getByText('Review the second seller title report')).toBeVisible();
    await expect(b.getByText('Contact blocked', { exact: true })).toBeVisible();
    await expect(b.getByText('Confirm the first seller closing date')).toHaveCount(0);
    assert(
      await b.evaluate((panel) => {
        const bounds = panel.getBoundingClientRect();
        return (
          bounds.left >= 0 && bounds.right <= innerWidth + 1 && bounds.bottom <= innerHeight + 1
        );
      })
    );
    await noOverflow();
    if (output) await page.screenshot({ path: join(output, `leads-preview-${width}.png`) });
    await page.keyboard.press('Escape');
    await expect(b).toBeHidden();
    await expect(trigger(secondAddress)).toBeFocused();
    await trigger(secondAddress).press('Enter');
    const open = b.getByRole('link', { name: /^Open lead Jordan Fixture/ });
    await expect(open).toHaveAttribute('href', '/leads/fixture-second');
    detailReads.length = 0;
    await open.click();
    await expect(page).toHaveURL(/\/leads\/fixture-second$/);
    await expect(page.locator('[data-triage-lead-id]')).toHaveAttribute(
      'data-triage-lead-id',
      'fixture-second'
    );
    assert(!detailReads.includes('fixture-first'), 'Lead navigation must keep the exact record');
    await page.getByRole('button', { name: 'Back to leads', exact: true }).click();
    await expect(page).toHaveURL(/view=read-only/);
    await expect(toggle('JV Partners')).toHaveAttribute('aria-pressed', 'true');
    await expect(search).toHaveValue('Second Fixture');
    await expect(
      roster.getByRole('link', {
        name: `Open lead Jordan Fixture at ${secondAddress}`,
        exact: true,
      })
    ).toBeFocused();

    rosterUnavailable = true;
    await page.goto(`${origin}/leads?view=read-only&new=1&lead=fixture-first`, {
      waitUntil: 'domcontentloaded',
    });
    await expect(roster.getByText('Seller roster is unavailable.', { exact: true })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page).toHaveURL(/\/leads\?view=read-only/);
    rosterUnavailable = false;
    emptyRoster = true;
    await page.getByRole('button', { name: 'Refresh leads', exact: true }).click();
    await expect(roster.getByText('No seller leads in the roster.', { exact: true })).toBeVisible();
    await expect(roster.getByText('Seller roster is unavailable.', { exact: true })).toHaveCount(0);
    assert.deepEqual(
      mutations,
      [],
      'Smart Lists and Quick Preview must not write or send lead data'
    );
    console.log(
      `${engine.name()} ${width}px: Smart Lists, exact Quick Preview, return and roster states passed; zero writes`
    );
  } finally {
    await browser.close();
  }
}

try {
  for (const [engine, width] of [
    [chromium, 1440],
    [webkit, 390],
    [chromium, 320],
  ])
    await verify(engine, width);
} finally {
  await server.close();
}
