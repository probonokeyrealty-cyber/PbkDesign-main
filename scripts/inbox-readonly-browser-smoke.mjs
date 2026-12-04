import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, expect, webkit } from '@playwright/test';
import { createServer, preview } from 'vite';

process.env.PBK_DEV_BRIDGE_URL = 'http://127.0.0.1:1';
const built = process.argv.includes('--preview');
const address = { host: '127.0.0.1', port: 0 };
const server = built
  ? await preview({ preview: address })
  : await createServer({ server: address });
if (!built) await server.listen();
const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
const output = process.argv.find((arg) => arg.startsWith('--screenshots='))?.slice(14);
if (output) mkdirSync(output, { recursive: true });
const at = '2026-12-03T18:00:00.000Z';
const savedReceipt = 'https://outlook.office.com/mail/deeplink/read/FixtureReceipt0123456';
const makeThread = (id, leadId, address, channel) => ({
  id,
  leadId,
  title: 'Jordan Fixture',
  unreadCount: 2,
  status: 'open',
  property: { address },
  channels: [channel],
  lastEventAt: at,
  latestEvent: { channel, body: 'Latest activity', occurredAt: at },
});
const one = makeThread('thread-one', 'lead-one', '12 First Fixture Ave', 'sms');
const two = makeThread('thread-two', 'lead-two', '34 Second Fixture Ave', 'email');
const unmatched = {
  ...makeThread('unknown', null, 'Unmatched sender', 'sms'),
  title: 'Unknown fixture contact',
};
const event = (id, channel, body) => ({
  id,
  channel,
  body,
  eventType: channel,
  occurredAt: at,
  direction: 'inbound',
});
const makeApproval = (id, subject, result, extra = {}) => ({
  id,
  leadName: 'Jordan Fixture',
  status: 'approved',
  approvalAction: 'sendColdEmail',
  createdAt: at,
  metadata: {
    executionParams: { provider: 'outlook', subject },
    providerActionResult: result,
    ...extra,
  },
});
const approvals = [
  makeApproval('accepted', 'Accepted fixture email', {
    ok: true,
    deliveryStatus: 'accepted',
    providerRequestId: 'accepted-only-reference',
  }),
  makeApproval('uncertain', 'Uncertain fixture email', { reconciliationRequired: true }),
  makeApproval(
    'confirmed',
    'Matched fixture email',
    { ok: true, deliveryStatus: 'accepted' },
    {
      outlookDeliveryConfirmation: {
        receiptUrl: savedReceipt,
        confirmedAt: at,
        confirmedBy: 'Fixture operator',
      },
    }
  ),
  ...[1, 2, 3, 4].map((n) =>
    makeApproval(`prior-${n}`, `Earlier fixture email ${n}`, {
      ok: true,
      deliveryStatus: 'delivered',
    })
  ),
];

async function check(engine, width) {
  const browser = await engine.launch();
  try {
    const context = await browser.newContext({
      viewport: { width, height: 850 },
      hasTouch: width < 760,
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
        if (!localStorage.getItem('pbk:prefs:v1')) {
          localStorage.setItem('pbk:prefs:v1', JSON.stringify({ theme, tourCompleted: true }));
        }
      },
      { fixtureOrigin: origin, theme: width === 320 ? 'light' : 'dark' }
    );
    const mutations = [];
    const providerRequests = [];
    const errors = [];
    let historyError = false;
    let wrongThread = false;
    page.on('pageerror', (error) => errors.push(error.message));
    await context.route('**/*', (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const { pathname: path, searchParams: params } = url;
      const json = (body, status = 200) => route.fulfill({ status, json: body });
      if (path === '/api/state/stream/session' && url.origin === origin) return json({ ok: false });
      if (request.method() !== 'GET') {
        mutations.push(`${request.method()} ${path}`);
        return route.abort();
      }
      if (url.origin !== origin) return route.abort();
      if (path.includes('/outlook-delivery')) {
        providerRequests.push(path);
        return route.abort();
      }
      if (path === '/state') return historyError ? json({ ok: false }, 503) : json({ approvals });
      if (path === '/api/conversations') {
        const active = params.get('channel') === 'email' ? [two] : [one, two, unmatched];
        const search = params.get('search')?.toLowerCase() || '';
        return json({
          ok: true,
          result: 'postgres',
          items: active.filter((item) => item.title.toLowerCase().includes(search)),
        });
      }
      const match = /^\/api\/conversations\/([^/]+)(\/timeline)?$/.exec(path);
      if (match) {
        const selected = [one, two, unmatched].find((thread) => thread.id === match[1]);
        if (!selected) return json({ ok: false }, 404);
        if (!match[2])
          return json({ ok: true, result: 'postgres', thread: wrongThread ? one : selected });
        const older = params.get('cursor') === 'older';
        const items =
          selected === one
            ? [event('one-sms', 'sms', 'First seller only')]
            : selected === two
              ? older
                ? [
                    {
                      ...event('two-old', 'email', 'Earlier second seller email'),
                      occurredAt: '2026-12-02T18:00:00.000Z',
                    },
                  ]
                : [
                    event('two-email', 'email', 'Second seller email'),
                    event('two-sms', 'sms', 'Second seller SMS'),
                  ]
              : [];
        return json({
          ok: true,
          result: 'postgres',
          items,
          nextCursor: selected === two && !older ? 'older' : null,
        });
      }
      if (/^\/(api\/|health$|events$|invoke$)/.test(path)) return json({ ok: true, items: [] });
      return route.continue();
    });
    const noOverflow = async () =>
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const rail = page.getByRole('complementary', { name: 'Seller conversations' });
    const timeline = page.getByRole('region', { name: 'Conversation timeline' });
    const history = page.getByRole('region', { name: 'Email history', exact: true });

    await page.goto(`${origin}/inbox`);
    await expect(
      page.getByRole('button', { name: 'Open conversations', exact: true })
    ).toBeVisible();
    await page.getByRole('link', { name: 'Browse conversations', exact: true }).click();
    await expect(page.getByText('Read-only', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'New message', exact: true })).toHaveCount(0);
    await expect(rail.getByRole('button', { name: /Match .* to a lead/ })).toHaveCount(0);
    await noOverflow();
    if (output) await page.screenshot({ path: join(output, `inbox-list-${width}.png`) });

    const searchBox = rail.getByRole('searchbox', { name: 'Search conversations' });
    const assertPrivateSearch = async (term) => {
      assert(!decodeURIComponent(page.url()).includes(term), 'Search must not enter the page URL');
      assert(
        await page.evaluate(
          (value) => [localStorage, sessionStorage].every((storage) =>
            Object.values(storage).every((entry) => !decodeURIComponent(entry).includes(value))
          ) && !JSON.stringify(window.history.state).includes(value),
          term
        ),
        'Search must not be persisted in browser storage or history state'
      );
    };
    await searchBox.fill('+12025550123');
    await expect(rail.getByText('No matching conversations')).toBeVisible();
    await assertPrivateSearch('+12025550123');
    await searchBox.fill('Jordan');
    await rail.getByRole('button', { name: 'Email', exact: true }).click();
    await expect(rail.getByRole('button', { name: /First Fixture Ave/ })).toHaveCount(0);
    await rail.getByRole('button', { name: /Second Fixture Ave/ }).press('Enter');
    await expect(timeline.getByText('Second seller email')).toBeVisible();
    await expect(timeline.getByText('Showing email only', { exact: true })).toBeVisible();
    await expect(timeline.getByText('Second seller SMS')).toHaveCount(0);
    await expect(timeline.getByText('First seller only')).toHaveCount(0);
    await expect(timeline.getByText(/2 unread/)).toBeVisible();
    await expect(timeline.getByRole('link', { name: 'Analyze', exact: true })).toHaveAttribute(
      'href',
      '/deal/lead-two'
    );
    await expect(timeline.getByRole('link', { name: /Call / })).toHaveCount(0);
    await expect(
      timeline.getByRole('button', { name: /Delete activity|Open activity actions/ })
    ).toHaveCount(0);
    await timeline.getByRole('button', { name: 'Load earlier activity' }).click();
    await expect(timeline.getByText('Earlier second seller email')).toBeVisible();
    await noOverflow();
    if (output) await page.screenshot({ path: join(output, `inbox-thread-${width}.png`) });

    await page.getByRole('link', { name: 'Email history', exact: true }).click();
    await expect(history).toBeVisible();
    await assertPrivateSearch('Jordan');
    await expect(page.getByRole('link', { name: 'Back to conversations' })).not.toHaveAttribute(
      'href',
      /[?&]q=/
    );
    const accepted = history.locator('[data-outlook-delivery="accepted"]');
    await expect(accepted.getByText(/Inbox delivery is still unconfirmed/)).toBeVisible();
    await accepted.getByText('Receipt details', { exact: true }).press('Enter');
    await expect(accepted.getByText('accepted-only-reference')).toBeVisible();
    await expect(
      history.getByRole('button', { name: /Find inbox receipt|Add receipt link/ })
    ).toHaveCount(0);
    const confirmed = history
      .locator('[data-outlook-delivery="delivered"]')
      .filter({ hasText: 'Matched fixture email' });
    await expect(confirmed.getByRole('link', { name: 'Open inbox receipt' })).toHaveAttribute(
      'href',
      savedReceipt
    );
    await history.getByRole('button', { name: 'Next emails page' }).click();
    await expect(history.getByText('Earlier fixture email 4', { exact: true })).toBeVisible();
    await history.getByRole('button', { name: 'Needs attention' }).click();
    await expect(
      history.locator('[data-outlook-delivery="recovery"] .pbk-outlook-status')
    ).toHaveText('Delivery uncertain');
    await expect(history.getByText('Accepted fixture email')).toHaveCount(0);
    await noOverflow();
    if (output) await page.screenshot({ path: join(output, `email-history-${width}.png`) });

    await page.getByRole('link', { name: 'Back to conversations' }).click();
    await expect(timeline.getByText('Second seller email')).toBeVisible();
    await assertPrivateSearch('Jordan');
    await expect(timeline.getByText('Second seller SMS')).toHaveCount(0);
    if (width < 760) {
      await page.getByRole('button', { name: 'Back to conversations' }).click();
    }
    await expect(rail.getByRole('button', { name: 'Email', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await expect(searchBox).toHaveValue('Jordan');

    await page.evaluate(() => {
      const prefs = JSON.parse(localStorage.getItem('pbk:prefs:v1'));
      prefs.lastPage = '/inbox/conversations?view=read-only&filter=email&q=SavedFixtureSearch';
      localStorage.setItem('pbk:prefs:v1', JSON.stringify(prefs));
    });
    await page.goto(origin);
    await expect(page).toHaveURL(/\/inbox\/conversations\?view=read-only&filter=email$/);
    await expect(searchBox).toHaveValue('');
    await assertPrivateSearch('SavedFixtureSearch');

    await page.goto(`${origin}/inbox/conversations?view=read-only&filter=email&q=OldFixtureSearch`);
    await expect(page).not.toHaveURL(/[?&]q=/);
    await expect(page).toHaveURL(/filter=email/);
    await expect(searchBox).toHaveValue('');
    await expect(rail.getByRole('button', { name: /Second Fixture Ave/ })).toBeVisible();
    await assertPrivateSearch('OldFixtureSearch');

    wrongThread = true;
    await page.goto(`${origin}/inbox/conversations?view=read-only&thread=thread-two&compose=1`);
    await expect(timeline.getByText('Timeline unavailable')).toBeVisible();
    await expect(timeline.getByText('Second seller email')).toHaveCount(0);
    await expect(timeline.getByRole('link', { name: 'Analyze', exact: true })).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);

    historyError = true;
    await page.goto(`${origin}/command-center?view=email-history`);
    await expect(page.getByText('Email history could not load.', { exact: true })).toBeVisible();
    historyError = false;
    await page.getByRole('button', { name: 'Refresh email history' }).click();
    await expect(history.getByText('Accepted fixture email')).toBeVisible();
    assert.deepEqual(
      mutations,
      [],
      'Reading must not change unread counts, receipts, drafts, or messages'
    );
    assert.deepEqual(providerRequests, [], 'Reading must not initiate a provider receipt lookup');
    assert.deepEqual(errors, []);
    console.log(
      `${engine.name()} ${width}px: read-only conversations and email history passed; zero writes`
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
    await check(engine, width);
} finally {
  await new Promise((resolve) => server.httpServer.close(resolve));
}
