import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { PGlite } from '@electric-sql/pglite';
import { createServer, preview } from 'vite';
import { ensureSetterHandoffSchema, setterHandoffRequest } from './setter-handoffs.mjs';

process.env.PBK_DEV_BRIDGE_URL = 'http://127.0.0.1:1';
const address = { host: '127.0.0.1', port: 0 };
const usePreview = process.argv.includes('--preview');
const vite = usePreview
  ? await preview({ preview: address })
  : await createServer({ server: address });
const leadId = 'pbk-qa-setter-rehearsal';
const lead = {
  id: leadId,
  leadId,
  seller: { name: 'Synthetic Seller' },
  property: { address: '14 Demo Oak Way', city: 'Example City', state: 'CA' },
};
let browser;
try {
  if (!usePreview) await vite.listen();
  const origin = 'http://127.0.0.1:' + vite.httpServer.address().port;
  browser = await chromium.launch({ channel: 'chrome' });
  for (const width of [1280, 390]) {
    const db = new PGlite();
    const context = await browser.newContext({
      viewport: { width, height: 900 },
      serviceWorkers: 'block',
    });
    const writes = [],
      handoffWrites = [],
      external = [],
      errors = [];
    const submittedIds = [];
    let loseSubmissionReceipt = true;
    let loseReviewReceipt = true;
    try {
      await ensureSetterHandoffSchema({ query: (sql) => db.exec(sql) });
      await context.routeWebSocket('**/*', (socket) => socket.close());
      await context.route('**/*', async (route) => {
        const req = route.request(),
          url = new URL(req.url());
        if (url.origin !== origin) {
          external.push(url.origin);
          return route.abort();
        }
        // The shell requests a read-stream session on boot. Keep the stream off in rehearsal tests.
        if (url.pathname === '/api/state/stream/session')
          return route.fulfill({ json: { ok: false } });
        const handoffPath = url.pathname.match(/^\/api\/ava\/setter-handoffs(?:\/([^/]+))?$/);
        if (handoffPath) {
          const method = req.method();
          const body = method === 'GET' ? {} : req.postDataJSON();
          if (method !== 'GET') handoffWrites.push(method === 'POST' ? 'submit' : body.action);
          const result = await setterHandoffRequest(db, {
            method,
            body,
            loadEvidence: async (id) => ({ evidence: {
              leadId: id,
              askingPrice: { status: 'confirmed', value: 165000, revision: {
                id: 'qa-asking-price-v2', source: 'staff_verified', recordedAt: '2026-11-25T20:00:00.000Z',
              } },
              authority: { status: 'unresolved', value: 'unresolved', revision: {
                id: 'qa-authority-v1', source: 'staff_verified', recordedAt: '2026-11-25T20:00:00.000Z',
              } },
            } }),
            id: handoffPath[1],
            leadId: url.searchParams.get('leadId') || '',
            session: {
              ok: true,
              actor: body.action === 'accept' ? 'Synthetic Closer' : 'Synthetic Staff',
            },
          });
          if (method === 'POST') {
            submittedIds.push(body.id);
            if (loseSubmissionReceipt && result.status < 300) {
              loseSubmissionReceipt = false;
              return route.fulfill({ status: 503, json: { ok: false } });
            }
          }
          if (method === 'PATCH' && body.action === 'review' && loseReviewReceipt && result.status < 300) {
            loseReviewReceipt = false;
            return route.fulfill({ status: 503, json: { ok: false } });
          }
          return route.fulfill({ status: result.status, json: result.body });
        }
        if (req.method() !== 'GET') {
          writes.push(url.pathname);
          return route.abort();
        }
        if (!/^\/(?:api\/|state$|health$|status$|events$)/.test(url.pathname))
          return route.continue();
        return route.fulfill({
          json:
            url.pathname === '/api/auth/team/status'
              ? { ok: true, configured: false, authRequired: false }
              : url.pathname.startsWith('/api/leads/' + leadId)
                ? { ok: true, lead }
                : { ok: true, items: [] },
        });
      });
      await context.addInitScript((fixtureOrigin) => {
        if (location.origin !== fixtureOrigin) return;
        const config = { endpoint: fixtureOrigin, apiKey: 'sample-only' };
        window.PBK = { openclaw: { getConfig: () => config } };
        localStorage.setItem('pbk:local:openclaw-config', JSON.stringify(config));
      }, origin);
      const page = await context.newPage();
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(origin + '/leads/' + leadId, {
        waitUntil: 'domcontentloaded',
        timeout: 90_000,
      });
      await expect(
        page.getByRole('heading', { name: 'Synthetic Seller', exact: true })
      ).toBeVisible({ timeout: 30000 });
      const setter = page.getByRole('region', { name: 'Ava appointment setter' });
      await setter.getByText('Start setter rehearsal').click();
      await expect(setter.getByText('Ava rehearsal prompt')).toBeVisible();
      const progress = setter.getByRole('list', { name: 'Rehearsal progress' });
      await expect(progress.locator('[aria-current=step]')).toContainText('Rapport');
      const discovery = setter.getByRole('button', { name: 'Continue to discovery' });
      await expect(discovery).toBeDisabled();
      await setter.getByLabel('Right person and property confirmed').check();
      await setter.getByLabel('No contact restriction in this scenario').check();
      await setter.getByLabel('Seller agreed to talk').check();
      await discovery.click();
      await setter.getByLabel('Authority / decision-makers').fill('Seller and co-owner');
      await setter.getByLabel('Need / reason for selling').fill('Wants a simpler move');
      await setter.getByLabel('Timing / desired date').fill('Within 90 days');
      await setter
        .getByLabel('Condition, occupancy and top concern')
        .fill('Occupied; concerned about repairs');
      await setter.getByRole('button', { name: 'Review seller recap' }).click();
      await expect(setter.getByText('Needs discovery', { exact: true })).toBeVisible();
      await expect(setter.getByText('Seller and co-owner', { exact: true })).toBeVisible();
      await setter.getByRole('button', { name: 'Correct the recap' }).click();
      await setter.getByLabel('Timing / desired date').fill('Within 120 days');
      await setter.getByRole('button', { name: 'Review seller recap' }).click();
      await expect(setter.getByText('Within 120 days', { exact: true })).toBeVisible();
      await setter.getByRole('button', { name: 'Confirm recap and continue' }).click();
      await setter.getByLabel('Simulated outcome').selectOption('book');
      await setter.getByLabel('Appointment date and time').fill('2030-02-10T14:30');
      await setter.getByLabel('Time zone').selectOption('America/Los_Angeles');
      await setter.getByLabel('Participants').fill('Seller, co-owner and PBK closer');
      await setter.getByLabel('Who calls whom').fill('PBK closer calls seller');
      assert.ok(
        await setter.evaluate((element) => element.scrollWidth <= element.clientWidth),
        'Booking form must fit its card'
      );
      const book = setter.getByRole('button', { name: 'Simulate booking' });
      const agreement = setter.getByLabel('Seller explicitly agreed to this time and contact plan');
      await expect(book).toBeDisabled();
      await agreement.check();
      await expect(book).toBeEnabled();
      await setter.getByLabel('Appointment date and time').fill('2030-02-10T15:30');
      await expect(agreement).not.toBeChecked();
      await expect(book).toBeDisabled();
      await agreement.check();
      await book.click();
      await expect(setter.getByText('Simulated booking only', { exact: true })).toBeVisible();
      await expect(setter.getByText('Feb 10, 2030, 3:30 PM · Pacific time')).toBeVisible();
      await expect(setter.getByText('Ava owns the next step', { exact: true })).toBeVisible();
      await setter.getByRole('button', { name: 'Edit appointment plan' }).click();
      await expect(progress.locator('[aria-current=step]')).toContainText('Appointment plan');
      await expect(setter.getByLabel('Appointment date and time')).toHaveValue('2030-02-10T15:30');
      await book.click();
      await setter.getByText('Seller recap', { exact: true }).click();
      await expect(setter.getByText('Within 120 days', { exact: true })).toBeVisible();
      await setter.getByRole('button', { name: 'Send proposal to Inbox' }).click();
      await expect(setter.getByRole('alert')).toContainText('couldn’t confirm the proposal was saved');
      await expect(setter.getByRole('button', { name: 'Edit appointment plan' })).toHaveCount(0);
      await setter.getByRole('button', { name: 'Try saving again' }).click();
      const openHandoff = setter.getByRole('link', { name: 'Open handoff in Inbox' });
      await expect(openHandoff).toBeFocused();
      await openHandoff.press('Enter');
      const handoffs = page.getByRole('region', { name: 'Ava appointment handoffs' });
      await expect(handoffs).toBeFocused();
      await expect(handoffs.getByText('Feb 10, 2030, 3:30 PM · Pacific time')).toBeVisible();
      await expect(
        handoffs.getByText('Seller, co-owner and PBK closer', { exact: true })
      ).toBeVisible();
      await expect(handoffs.getByText('PBK closer calls seller', { exact: true })).toBeVisible();
      await expect(handoffs.getByText('Awaiting staff review', { exact: true })).toBeVisible();
      await expect(handoffs.getByText('Practice only · No booking', { exact: true })).toBeVisible();
      const card = handoffs.getByRole('article');
      const details = card.locator('details');
      const disclosure = details.locator('summary');
      await expect(details).not.toHaveAttribute('open');
      await expect(handoffs.getByText('$165,000', { exact: true })).toBeHidden();
      const review = handoffs.getByRole('button', { name: 'Mark reviewed' });
      await review.click({ trial: true });
      assert.ok(await review.evaluate((button) => button.getBoundingClientRect().height >= 44));
      await disclosure.focus();
      await disclosure.press('Enter');
      await expect(details).toHaveAttribute('open');
      const handoffProgress = handoffs.getByRole('list', { name: 'Handoff progress' });
      await expect(handoffProgress.locator('[aria-current=step]')).toContainText('Staff review');
      await expect(handoffs.getByRole('button', { name: 'Accept as closer' })).toHaveCount(0);
      await expect(handoffs.getByText('$165,000', { exact: true })).toBeVisible();
      await expect(handoffs.getByText(/Revision qa-asking-price-v2/)).toBeVisible();
      await expect(handoffs.getByText('Still to confirm', { exact: true })).toBeVisible();
      await expect(handoffs.getByText(/Revision qa-authority-v1/)).toBeVisible();
      await disclosure.press('Space');
      await expect(details).not.toHaveAttribute('open');
      await review.focus();
      await review.press('Enter');
      await expect(handoffs.getByRole('alert')).toContainText('couldn’t confirm your update');
      await expect(handoffs.getByText('Last known: Awaiting staff review', { exact: true })).toBeVisible();
      await expect(handoffs.getByRole('button', { name: 'Mark reviewed' })).toHaveCount(0);
      await expect(handoffs.getByRole('button', { name: 'Accept as closer' })).toHaveCount(0);
      const recovery = handoffs.getByRole('button', { name: 'Check current status' });
      await expect(recovery).toBeFocused();
      await recovery.press('Enter');
      await expect(
        handoffs.getByText('Ready for closer acceptance', { exact: true })
      ).toBeVisible();
      await expect(handoffs.getByRole('button', { name: 'Accept as closer' })).toBeFocused();
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 90_000 });
      await expect(
        handoffs.getByText('Ready for closer acceptance', { exact: true })
      ).toBeVisible();
      await disclosure.click();
      await expect(handoffProgress.locator('[aria-current=step]')).toContainText('Closer acceptance');
      const accept = handoffs.getByRole('button', { name: 'Accept as closer' });
      await accept.focus();
      await accept.press('Enter');
      await expect(handoffs.getByRole('link', { name: 'Open lead' })).toBeFocused();
      await expect(handoffs.getByText('Accepted by closer', { exact: true })).toBeVisible();
      await expect(handoffs.getByText('Closer owns the next step', { exact: true })).toBeVisible();
      await expect(handoffs.getByText('Synthetic Closer', { exact: true })).toBeVisible();
      await expect(handoffProgress.locator('[data-complete]')).toHaveCount(3);
      await expect(handoffProgress.locator('[aria-current=step]')).toHaveCount(0);
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        'Viewport must not overflow'
      );
      await handoffs.getByRole('link', { name: 'Open lead' }).click();
      await expect(setter.getByText('Closer owns the next step', { exact: true })).toBeVisible();
      await setter.getByRole('button', { name: 'Start setter rehearsal' }).click();
      await setter.getByRole('button', { name: 'Stop rehearsal' }).click();
      await expect(setter.getByText('Rehearsal stopped', { exact: true })).toBeVisible();
      await expect(book).toHaveCount(0);
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 90_000 });
      await expect(setter.getByRole('button', { name: 'Start setter rehearsal' })).toBeVisible();
      const staffSession = { ok: true, actor: 'Synthetic Staff' };
      for (const [id, name] of [
        ['f65ccbe3-4f8a-49df-98f8-2da9d39c4e18', 'Synthetic Review Lead'],
        ['acdbe077-e705-4834-a2d0-6cfafb8b5fe4', 'Synthetic Closer Lead'],
      ]) {
        const result = await setterHandoffRequest(db, {
          method: 'POST',
          session: staffSession,
          body: {
            id, leadId, leadName: name, time: '2030-02-11T10:00',
            zone: 'America/Los_Angeles', participants: 'Seller and closer',
            contactPlan: 'Closer calls seller', agreement: true, simulation: true,
          },
        });
        assert.equal(result.status, 201);
        if (name === 'Synthetic Closer Lead') {
          const update = await setterHandoffRequest(db, {
            method: 'PATCH', id, session: staffSession, body: { action: 'review' },
          });
          assert.equal(update.status, 200);
        }
      }
      await page.goto(origin + '/inbox#inbox-setter-handoffs', { waitUntil: 'domcontentloaded' });
      const filters = handoffs.getByRole('group', { name: 'Filter handoffs' });
      await expect(filters.getByRole('button', { name: 'All handoffs (3)' })).toBeVisible();
      for (const [label, name] of [
        ['Needs staff review (1)', 'Synthetic Review Lead'],
        ['Waiting for closer (1)', 'Synthetic Closer Lead'],
        ['Accepted (1)', 'Synthetic Seller'],
      ]) {
        const choice = filters.getByRole('button', { name: label });
        await choice.click();
        await expect(choice).toHaveAttribute('aria-pressed', 'true');
        await expect(handoffs.getByRole('article')).toHaveCount(1);
        await expect(handoffs.getByRole('heading', { name, exact: true })).toBeVisible();
      }
      await filters.getByRole('button', { name: 'All handoffs (3)' }).click();
      await expect(handoffs.getByRole('article')).toHaveCount(3);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.deepEqual(handoffWrites, ['submit', 'submit', 'review', 'accept']);
      assert.equal(submittedIds.length, 2);
      assert.equal(submittedIds[0], submittedIds[1], 'Retry must reuse the saved proposal ID');
      assert.deepEqual(writes, [], 'The rehearsal must make only internal handoff writes');
      assert.deepEqual(errors, []);
      assert.ok(
        external.every(
          (origin) => !/ghl|highlevel|telnyx|twilio|calendar|leadconnector/i.test(origin)
        )
      );
      console.log(
        `Setter Inbox rehearsal passed at ${width} CSS px in Chrome. Only internal handoff writes.`
      );
    } finally {
      await context.close();
      await db.close();
    }
  }
} finally {
  await browser?.close();
  await vite.close();
}
