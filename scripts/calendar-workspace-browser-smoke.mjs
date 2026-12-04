import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { createServer, preview } from 'vite';

process.env.PBK_DEV_BRIDGE_URL = 'http://127.0.0.1:1';

const hostedBuild = process.argv.includes('--preview');
const address = { host: '127.0.0.1', port: 0 };
const server = hostedBuild ? await preview({ preview: address }) : await createServer({ server: address });
if (!hostedBuild) await server.listen();
const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
const browser = await chromium.launch();
const confirmed = {
  source: 'pbk', kind: 'appointment', status: 'confirmed', title: 'Property walkthrough',
  start: '2026-12-03T18:00:00.000Z', end: '2026-12-03T18:30:00.000Z',
  owner: 'PBK closer', href: '/leads/fixture', busy: true
};
const items = [
  { ...confirmed, id: 'walkthrough', audiences: ['homeowners', 'ava'], conflicts: ['agent'] },
  { ...confirmed, id: 'agent', title: 'Agent review', audiences: ['realtors'], conflicts: ['walkthrough'] },
  { ...confirmed, id: 'review', title: 'Confirm buyer time', status: 'needs-review', start: null, end: null, audiences: ['investors'], conflicts: [] },
  { ...confirmed, id: 'partner', title: 'JV deal review', start: '2026-12-03T20:30:00.000Z', end: '2026-12-03T21:00:00.000Z', audiences: ['jv-partners'], conflicts: [] },
  { ...confirmed, id: 'practice', title: 'Simulated appointment', status: 'practice', kind: 'practice', source: 'ava', audiences: ['ava'], conflicts: [] },
  { ...confirmed, id: 'all-day', title: 'All-day title review with a long reference label', kind: 'milestone',
    start: null, end: null, startDate: '2026-12-03', endDate: '2026-12-04', audiences: ['homeowners'], conflicts: [] },
  { ...confirmed, id: 'overnight', title: 'Overnight fixture appointment',
    start: '2026-12-04T07:00:00.000Z', end: '2026-12-04T09:00:00.000Z', audiences: ['homeowners'], conflicts: [] },
  { ...confirmed, id: 'midnight', title: 'Midnight-ending fixture',
    start: '2026-12-04T07:00:00.000Z', end: '2026-12-04T08:00:00.000Z', audiences: ['homeowners'], conflicts: [] },
];
const output = process.argv.find((arg) => arg.startsWith('--screenshots='))?.slice('--screenshots='.length);
if (output) mkdirSync(output, { recursive: true });
const sources = [{ id: 'pbk', label: 'PBK workspace', status: 'available' }, { id: 'ava', label: 'Ava handoffs', status: 'available' },
  { id: 'google', label: 'Google Calendar', status: 'disconnected' }];
try {
  for (const width of [1440, 390, 320]) {
    const theme = width === 320 ? 'light' : 'dark';
    const page = await browser.newPage({
      viewport: { width, height: 850 }, colorScheme: theme, hasTouch: width !== 1440, serviceWorkers: 'block',
    });
    await page.addInitScript(({ fixtureOrigin, theme }) => {
      if (location.origin !== fixtureOrigin) return;
      const config = { endpoint: fixtureOrigin, apiKey: 'fixture-only' };
      window.PBK = { openclaw: { getConfig: () => config } };
      localStorage.setItem('pbk:local:openclaw-config', JSON.stringify(config));
      localStorage.setItem('pbk:prefs:v1', JSON.stringify({ theme, tourCompleted: true }));
    }, { fixtureOrigin: origin, theme });
    const writes = [];
    const pageErrors = [];
    const windows = [];
    let calendarUnavailable = false;
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.routeWebSocket('**/*', (socket) => socket.close());
    await page.route('**/*', async (route) => {
      const { pathname, origin: target, searchParams } = new URL(route.request().url());
      if (target !== origin) return route.abort();
      if (pathname === '/api/calendar') {
        if (route.request().method() !== 'GET') writes.push(pathname);
        windows.push([searchParams.get('from'), searchParams.get('to')]);
        if (calendarUnavailable) return route.fulfill({ status: 503, json: { ok: false } });
        return route.fulfill({ json: { ok: true, items, sources, zone: 'America/Los_Angeles' } });
      }
      if (target !== origin || /^\/(api\/|health$|events$|state$)/.test(pathname)) {
        if (route.request().method() !== 'GET' && pathname !== '/api/state/stream/session') writes.push(pathname);
        return route.fulfill({ json: { ok: true } });
      }
      return route.continue();
    });
    await page.goto(origin + '/calendar?date=2026-12-03', { waitUntil: 'domcontentloaded', timeout: 90000 });
    await expect(page.getByRole('heading', { name: 'Calendar', exact: true })).toBeVisible({ timeout: 8000 });
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const viewPicker = page.getByRole('group', { name: 'Calendar view' });
    const viewButton = (name) => viewPicker.getByRole('button', { name, exact: true });
    await expect(viewButton(width === 1440 ? 'Week' : 'Agenda')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText('Read-only', { exact: true })).toBeVisible();
    const event = page.getByRole('button', { name: /Property walkthrough/ });
    await expect(event).toHaveCount(1);
    await expect(page.getByRole('button', { name: /Simulated appointment/ })).toHaveCount(0);
    if (width === 390 && output) await page.screenshot({ path: join(output, 'pbk-calendar-390.png') });
    if (width === 1440) {
      await event.hover();
      await expect(page.locator('[data-calendar-preview]')).toBeVisible();
      if (output) await page.screenshot({ path: join(output, 'pbk-calendar-1440-hover.png') });
      await page.locator('[data-calendar-preview]').hover();
      await expect(page.locator('[data-calendar-preview]')).toBeVisible();
      await event.focus();
      await page.keyboard.press('Escape');
      await expect(page.locator('[data-calendar-preview]')).toHaveCount(0);
      await event.press('Enter');
    } else {
      await event.tap();
    }
    await expect(page.getByRole('dialog')).toContainText('PBK closer');
    await expect(page.getByRole('link', { name: 'Open lead' })).toHaveAttribute('href', '/leads/fixture');
    await expect(page.getByRole('dialog').getByRole('heading', { name: 'Property walkthrough', exact: true })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(event).toBeFocused();
    const chooseAudience = async (value, label) => {
      if (width === 1440) {
        const radio = page.getByRole('radio', { name: label, exact: true });
        await radio.click();
        await expect(radio).toBeChecked();
      } else {
        await page.getByLabel('Audience', { exact: true }).selectOption(value);
      }
    };
    await chooseAudience('homeowners', 'Homeowners');
    await expect(page).toHaveURL(/audience=homeowners/);
    await expect(page.getByRole('button', { name: /Agent review/ })).toHaveCount(0);
    await expect(event).toHaveCount(1);
    await page.goBack();
    await expect(page.getByRole('button', { name: /Agent review/ })).toHaveCount(1);
    const chooseList = (value, label) => width === 1440
      ? page.getByRole('button', { name: label }).click()
      : page.getByLabel('Smart List').selectOption(value);
    await chooseAudience('realtors', 'Realtors');
    await expect(page.getByRole('button', { name: /Agent review/ })).toHaveCount(1);
    await chooseAudience('investors', 'Investors');
    await chooseList('review', /^Needs review/);
    await expect(page.getByRole('button', { name: /Confirm buyer time/ })).toHaveCount(1);
    await chooseAudience('jv-partners', 'JV partners');
    await expect(page).toHaveURL(/list=review/);
    await expect(page.getByRole('button', { name: /Confirm buyer time/ })).toHaveCount(0);
    await chooseList('all', /^Everything/);
    await expect(page.getByRole('button', { name: /JV deal review/ })).toHaveCount(1);
    await chooseAudience('ava', 'Ava');
    await expect(event).toHaveCount(1);
    await chooseList('practice', /^Practice/);
    await expect(page.getByRole('button', { name: /Simulated appointment/ })).toHaveCount(1);
    await expect(event).toHaveCount(0);
    await viewButton('Month').click();
    await expect(page.getByRole('button', { name: 'Thursday, December 3, 1 items' })).toBeVisible();
    await page.getByRole('button', { name: 'Thursday, December 3, 1 items' }).click();
    await expect(viewButton('Day')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: /Simulated appointment/ })).toHaveCount(1);

    await chooseAudience('all', 'All');
    await chooseList('all', /^Everything/);
    await viewButton('Week').click();
    await expect(page).toHaveURL(/view=week/);
    await expect(event).toBeVisible();
    assert(windows.some(([from, to]) => from === '2026-11-30' && to === '2026-12-07'));
    const weekList = page.getByRole('region', { name: 'Weekly schedule' });
    const timedGrid = page.getByRole('region', { name: 'Timed calendar grid' });
    const week = width === 1440 ? timedGrid : weekList;
    await expect(week.getByRole('button', { name: /All-day title review.*All day/ })).toBeVisible();
    await expect(week.getByRole('button', { name: /Property walkthrough.*Conflict/ })).toBeVisible();
    const overnight = week.getByRole('button', { name: /Overnight fixture appointment/ });
    await expect(overnight).toHaveCount(2);
    await expect(overnight.nth(0)).toContainText('11:00 PM – midnight');
    await expect(overnight.nth(1)).toContainText('Continues until 1:00 AM');
    const midnight = week.getByRole('button', { name: /Midnight-ending fixture/ });
    await expect(midnight).toHaveCount(1);
    await expect(midnight).toContainText('11:00 PM – midnight');
    if (width !== 1440) {
      await expect(overnight.nth(1).locator('xpath=ancestor::section[1]')).toContainText('Fri, Dec 4');
    }
    await expect(width === 1440 ? weekList : timedGrid).toHaveCount(0);
    if (width !== 1440) {
      await weekList.getByRole('button', { name: 'Open Thursday, December 3 in Day view' }).tap();
      await expect(viewButton('Day')).toHaveAttribute('aria-pressed', 'true');
      await expect(event).toBeVisible();
      await viewButton('Week').click();
      await expect(weekList.getByRole('button', { name: /Property walkthrough/ })).toBeVisible();
    }
    if (output) await page.screenshot({ path: join(output, `pbk-calendar-${width}-week.png`) });

    await chooseAudience('jv-partners', 'JV partners');
    await chooseList('conflicts', /^Conflicts/);
    await expect(page.getByText('No conflicts found in the available records.')).toBeVisible();
    await expect(page.getByText('Conflict coverage is limited. See Sources.')).toBeVisible();
    calendarUnavailable = true;
    await page.getByRole('button', { name: 'Refresh calendar' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Calendar could not load' })).toBeVisible();
    await expect(page.getByText('No conflicts found in the available records.')).toHaveCount(0);
    await expect(weekList).toHaveCount(0);
    calendarUnavailable = false;
    await page.getByRole('button', { name: 'Refresh calendar' }).click();
    await expect(page.getByText('No conflicts found in the available records.')).toBeVisible();

    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(writes, []);
    assert.deepEqual(pageErrors, []);
    await page.close();
    console.log('Calendar layout and interactions passed at ' + width + ' CSS px.');
  }
} finally {
  await browser.close();
  if (hostedBuild) await new Promise((resolve, reject) => server.httpServer.close((error) => error ? reject(error) : resolve()));
  else await server.close();
}
