import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { preview } from 'vite';

const shell = readFileSync(new URL('../dist/index.shell.html', import.meta.url), 'utf8');
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
const receipt = 'https://outlook.office.com/mail/deeplink/read/ExampleReceipt0123456';
const at = '2026-11-30T17:00:00.000Z';
const makeApproval = (id, subject, result, status = 'approved') => ({
  id,
  status,
  leadName: 'Jordan Reyes',
  approvalAction: 'sendColdEmail',
  createdAt: at,
  metadata: {
    executionParams: { provider: 'outlook', subject },
    providerActionResult: result,
  },
});
const approvals = [
  makeApproval('accepted', 'Property update and requested documents', {
    ok: true,
    deliveryStatus: 'accepted',
    providerRequestId: 'reference-only-visible-in-details',
  }),
  makeApproval('failed', 'Follow-up after our conversation', { ok: false }),
  makeApproval('uncertain', 'Seller packet for review', { reconciliationRequired: true }),
  makeApproval('waiting', 'Appointment information', undefined),
  makeApproval('finished', 'Thanks for speaking today', { ok: true, deliveryStatus: 'delivered' }),
  makeApproval('closed', 'Closed email review', undefined, 'rejected'),
  makeApproval(
    'later-page',
    'An earlier email with a reference that still needs to be accessible',
    {
      ok: true,
      deliveryStatus: 'delivered',
      providerRequestId: 'X'.repeat(200),
    }
  ),
];

try {
  const browser = await chromium.launch();
  try {
    for (const width of [1440, 390, 320]) {
      const page = await browser.newPage({ viewport: { width, height: 1000 } });
      const writes = [];
      await page.addInitScript(() => {
        localStorage.setItem(
          'pbk:local:openclaw-config',
          JSON.stringify({
            endpoint: location.origin,
            apiKey: 'local-test-fixture',
          })
        );
      });
      await page.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin !== origin) return route.abort();
        if (url.pathname === '/' && request.isNavigationRequest()) {
          return route.fulfill({ contentType: 'text/html', body: shell });
        }
        if (['/state', '/api/state'].includes(url.pathname)) {
          return route.fulfill({ json: { approvals, calls: [], leadImports: [] } });
        }
        if (url.pathname === '/api/intelligence/stream') {
          return route.fulfill({
            json: {
              ok: true,
              items: [
                {
                  id: 'a',
                  actor: 'Ava',
                  category: 'approvals',
                  text: 'Ava prepared an email for review.',
                  at,
                },
                {
                  id: 'b',
                  actor: 'PBK',
                  category: 'email',
                  title: 'Email status checked',
                  text: 'delivery_trace_pending /api/example',
                  at,
                },
              ],
            },
          });
        }
        if (url.pathname === '/api/approvals/accepted/outlook-delivery/receipt') {
          assert.equal(request.method(), 'GET', url.pathname);
          return route.fulfill({ json: { ok: true, receiptUrl: receipt } });
        }
        if (url.pathname === '/api/approvals/accepted/outlook-delivery') {
          assert.equal(request.method(), 'PUT');
          writes.push(request.postDataJSON());
          return route.fulfill({
            json: {
              ok: true,
              record: {
                id: 'accepted',
                state: 'delivered',
                subject: approvals[0].metadata.executionParams.subject,
                leadName: 'Jordan Reyes',
                at,
                canConfirm: false,
                confirmation: { receiptUrl: receipt, confirmedBy: 'QA operator', confirmedAt: at },
              },
            },
          });
        }
        if (/^\/(?:api\/|health$|events$|invoke$)/.test(url.pathname)) {
          if (url.pathname !== '/api/state/stream/session') {
            assert.equal(request.method(), 'GET', url.pathname);
          }
          return route.fulfill({ json: { ok: false } });
        }
        return route.continue();
      });

      await page.goto(origin, { waitUntil: 'domcontentloaded' });
      const history = page.getByRole('region', { name: 'Email history', exact: true });
      const activity = page.getByRole('region', { name: 'Recent activity', exact: true });
      await expect(history).toBeVisible({ timeout: 30_000 });
      await expect(activity.getByText('Ava prepared an email for review.')).toBeVisible();
      await expect(activity.getByText('Email status checked')).toBeVisible();
      await expect(activity.getByText('delivery_trace_pending /api/example')).toBeHidden();
      await activity.getByText('Event details', { exact: true }).press('Enter');
      await expect(activity.getByText('delivery_trace_pending /api/example')).toBeVisible();
      await activity.getByText('Event details', { exact: true }).press('Enter');

      const accepted = history.locator('[data-outlook-delivery="accepted"]');
      await expect(
        accepted.getByText('Inbox delivery is still unconfirmed.', { exact: false })
      ).toBeVisible();
      await expect(accepted.getByText('reference-only-visible-in-details')).toBeHidden();
      await accepted.getByText('Receipt details', { exact: true }).press('Enter');
      await expect(accepted.getByText('What we know')).toBeVisible();
      await expect(accepted.getByText('Awaiting delivery confirmation')).toBeVisible();
      await expect(accepted.getByText('reference-only-visible-in-details')).toBeVisible();
      await accepted.getByText('Receipt details', { exact: true }).press('Enter');
      await history.getByRole('button', { name: 'Next emails page' }).click();
      await expect(history.getByText('An earlier email', { exact: false })).toBeVisible();
      await history.getByRole('button', { name: 'Needs attention' }).click();
      await expect(history.locator('[data-outlook-delivery]')).toHaveCount(2);
      await history.getByRole('button', { name: 'In progress' }).click();
      await expect(history.locator('[data-outlook-delivery]')).toHaveCount(2);
      const needsAttention = activity.getByRole('group', { name: 'Emails needing attention' });
      await needsAttention.getByRole('button', { name: 'Review receipt for Seller packet for review' }).press('Enter');
      const uncertain = history.locator('[data-outlook-delivery="recovery"]');
      await expect(uncertain.getByText('Receipt details', { exact: true })).toBeFocused();
      await expect(uncertain.getByText('Handoff unconfirmed')).toBeVisible();
      assert.equal(writes.length, 0);
      await history.getByRole('button', { name: 'In progress' }).click();

      await accepted.getByRole('button', { name: 'Find inbox receipt' }).click();
      await expect(accepted.getByText('Found a matching email in the inbox.')).toBeVisible();
      await expect(accepted.getByRole('textbox', { name: 'Inbox receipt link' })).toHaveValue(
        receipt
      );
      await expect(accepted.getByRole('button', { name: 'Save confirmation' })).toBeDisabled();
      assert.equal(writes.length, 0);
      await accepted.getByRole('checkbox').check();
      await accepted.getByRole('button', { name: 'Save confirmation' }).click();
      await expect(accepted).toHaveCount(0);
      await history.getByRole('button', { name: 'Finished' }).click();
      await expect(history.getByRole('link', { name: 'Open inbox receipt' })).toHaveAttribute(
        'href',
        receipt
      );
      assert.deepEqual(writes, [{ receiptUrl: receipt, matchedReceipt: true }]);

      if (process.env.PBK_COMMUNICATION_QA_SCREENSHOTS) {
        await history.getByRole('button', { name: 'All emails' }).click();
        await history.evaluate((node) => node.scrollIntoView({ block: 'start' }));
        const bounds = await history.boundingBox();
        assert.ok(bounds);
        const top = Math.max(0, bounds.y);
        await page.screenshot({
          path: join(process.env.PBK_COMMUNICATION_QA_SCREENSHOTS, 'email-history-' + width + '.png'),
          clip: {
            x: bounds.x,
            y: top,
            width: bounds.width,
            height: Math.min(700, bounds.height, 880 - top),
          },
        });
        await activity.screenshot({
          path: join(
            process.env.PBK_COMMUNICATION_QA_SCREENSHOTS,
            'recent-activity-' + width + '.png'
          ),
        });
      }
      for (const region of [history, activity]) {
        assert.equal(await region.evaluate((node) => node.scrollWidth <= node.clientWidth), true);
      }
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        true
      );
      console.log('Outlook activity browser check passed at ' + width + 'px.');
      await page.close();
    }
  } finally {
    await browser.close();
  }
} finally {
  server.httpServer.closeAllConnections();
  await new Promise((resolve) => server.httpServer.close(resolve));
}
