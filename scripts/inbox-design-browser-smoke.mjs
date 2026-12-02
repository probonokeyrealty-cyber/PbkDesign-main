import assert from 'node:assert/strict';
import { chromium, devices, expect as baseExpect, webkit } from '@playwright/test';
import { createServer, preview } from 'vite';

const expect = baseExpect.configure({ timeout: 15_000 });

const hosted = process.env.PBK_INBOX_HOSTED_PROOF === '1';
const usePreview = !hosted && process.argv.includes('--preview');
const address = { host: '127.0.0.1', port: 0 };
const server = hosted ? null : usePreview ? await preview({ preview: address }) : await createServer({ server: address });
if (!usePreview) await server?.listen();
const origin = hosted
  ? 'https://pbk-openclaw-bridge.onrender.com'
  : `http://127.0.0.1:${server.httpServer.address().port}`;
const lead = { id: 'qa-lead', name: 'Inbox QA Seller', phone: '+12025550142' };
const thread = {
  id: 'qa-thread', leadId: lead.id, title: lead.name, unreadCount: 0,
  channels: ['sms'], phone: lead.phone, lastMessageAt: '2026-11-09T12:00:00Z',
};
const approval = {
  id: 'qa-approval', type: 'SMS', status: 'pending', leadName: lead.name,
  message: 'Confirm the showing time?', createdAt: '2026-11-09T12:00:00Z',
};
const sender = {
  id: 'qa-sender', channel: 'sms', provider: 'telnyx', lifecycleStatus: 'active',
  status: 'active', address: '+12025550143', label: 'QA sender', eligibility: { eligible: true },
};
const incomingMessage = {
  id: 'qa-incoming', leadId: lead.id, leadName: lead.name, channel: 'sms',
  from: lead.phone, body: 'Fixture seller reply', direction: 'inbound',
  read: false, createdAt: '2026-11-09T12:00:00Z',
};

async function verify(engine, viewport, device = {}) {
  const browser = await engine.launch();
  try {
    const context = await browser.newContext({ ...device, viewport, serviceWorkers: 'block' });
    const page = await context.newPage();
    await context.routeWebSocket('**/*', (socket) => socket.close());
    if (!hosted && viewport.width === 320) {
      // Local HTTP deployments do not have native SubtleCrypto.
      await context.addInitScript(() => Object.defineProperty(window.crypto, 'subtle', { value: undefined }));
    }
    await context.addInitScript(() => {
      window.__qaComposeWrites = [];
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === 'pbk:compose:draft') window.__qaComposeWrites.push(JSON.parse(value));
        return setItem.call(this, key, value);
      };
    });
    if (hosted) {
      await context.addInitScript((expectedOrigin) => {
        if (location.origin !== expectedOrigin) return;
        localStorage.setItem('pbk:team-session:v1', JSON.stringify({
          token: 'fixture-only',
          role: 'team',
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
        }));
      }, origin);
    } else {
      await context.addInitScript((fixtureOrigin) => {
        if (location.origin !== fixtureOrigin) return;
        localStorage.setItem('pbk:local:openclaw-config', JSON.stringify({
          endpoint: fixtureOrigin,
          apiKey: 'fixture-only',
        }));
      }, origin);
    }
    const sends = [];
    const decisions = [];
    let resolved = false;
    let mismatchedThread = false;
    let wrongThreadReads = 0;
    let phoneInventoryUnavailable = true;
    const wrongThread = { ...thread, id: 'qa-wrong-thread', leadId: 'qa-other-lead' };
    await context.route('**/*', (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname;
      if (url.origin !== origin) return route.abort();
      if (path === '/state') return route.fulfill({ json: { approvals: resolved ? [] : [approval], leads: [lead] } });
      if (path === '/api/leads') return route.fulfill({ json: { ok: true, leads: [lead], items: [lead] } });
      if (path === '/api/leads/qa-lead/full') return route.fulfill({ json: { ok: true, lead } });
      if (path === '/api/messages' && req.method() === 'GET') {
        return route.fulfill({ json: { ok: true, messages: [incomingMessage] } });
      }
      if (path === '/api/conversations') {
        const items = mismatchedThread && url.searchParams.has('leadId') ? [wrongThread] : [thread];
        return route.fulfill({ json: { ok: true, items } });
      }
      if (path.startsWith('/api/conversations/qa-wrong-thread')) {
        wrongThreadReads++;
        return route.fulfill({ json: { ok: true, thread: wrongThread, items: [] } });
      }
      if (path === '/api/conversations/qa-thread') {
        return route.fulfill({ json: { ok: true, thread, recipientSummary: { phone: lead.phone } } });
      }
      if (path.endsWith('/timeline')) return route.fulfill({ json: { ok: true, items: [] } });
      if (path === '/api/communication-identities') {
        return route.fulfill({ json: { ok: true, items: [sender] } });
      }
      if (path === '/api/phone-numbers') {
        return phoneInventoryUnavailable
          ? route.fulfill({ status: 503, json: { ok: false, error: 'Fixture phone inventory outage' } })
          : route.fulfill({ json: { ok: true, lines: [{
            provider: 'telnyx', phoneNumber: sender.address, sms: { sendingAllowed: true },
          }] } });
      }
      if (path.includes('recommend')) return route.fulfill({ json: { ok: true, recommended: sender } });
      if (path === '/api/approvals/qa-approval' && req.method() === 'PUT') {
        decisions.push(req.postDataJSON());
        resolved = true;
        return route.fulfill({ json: { ok: true, approval: { ...approval, status: 'approved' } } });
      }
      if (req.method() === 'POST' && [
        '/api/lead/send-message', '/api/messages', '/api/conversations/qa-thread/messages',
      ].includes(path)) {
        const body = req.postDataJSON();
        sends.push({ path, body });
        if (path === '/api/messages') return route.fulfill({ json: { ok: true, result: 'scheduled' } });
        if (body.body === 'Fixture confirmed draft') {
          return route.fulfill({ json: { ok: true, outbox: { status: 'sent', provider: 'Telnyx' } } });
        }
        return route.fulfill({ status: 502, json: { error: 'Fixture lost the response' } });
      }
      if (/^\/(api\/|health$|events$|invoke$)/.test(path)) {
        return route.fulfill({ json: { ok: true, items: [] } });
      }
      if (hosted && (req.method() !== 'GET' || !['document', 'script', 'stylesheet', 'font', 'image'].includes(req.resourceType()))) {
        return route.abort();
      }
      return route.continue();
    });
    const doubleClick = (locator) => locator.evaluate((button) => {
      button.click();
      button.click();
    });
    const checkWidth = async () => assert.equal(await page.evaluate(() =>
      document.documentElement.scrollWidth <= window.innerWidth + 1), true);

    await page.goto(`${origin}/inbox`);
    await expect(page.getByRole('heading', { name: 'Inbox.', exact: true })).toBeVisible();
    await expect(page.getByText(approval.message)).toBeVisible();

    const draftKey = 'pbk:compose:draft';
    const savedDraft = {
      channel: 'email', recipient: 'draft-only@example.test', leadId: '',
      message: 'Unsent manual draft survives overlapping tabs',
      sendLater: true, sendAt: '2099-02-01T09:00',
    };
    await page.evaluate(({ key, draft }) => {
      localStorage.setItem(key, JSON.stringify(draft));
      window.__qaComposeWrites = [];
    }, { key: draftKey, draft: savedDraft });
    const openCompose = async target => {
      await target.getByRole('button', { name: 'Compose', exact: true }).first().click();
      return target.getByRole('dialog', { name: 'Compose message' });
    };
    const storedDraft = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)), draftKey);
    const firstDraft = await openCompose(page);
    await expect(firstDraft.getByPlaceholder('Write a seller-facing message...')).toHaveValue(savedDraft.message);
    assert.deepEqual(await storedDraft(), savedDraft);
    assert.deepEqual(await page.evaluate(() => window.__qaComposeWrites), [],
      'Opening Compose must never write its initial blank or restored draft to shared storage');

    const second = await context.newPage();
    await second.goto(`${origin}/inbox`);
    await expect(second.getByRole('heading', { name: 'Inbox.', exact: true })).toBeVisible();
    const secondDraft = await openCompose(second);
    await expect(secondDraft.getByPlaceholder('Write a seller-facing message...')).toHaveValue(savedDraft.message);
    assert.deepEqual(await storedDraft(), savedDraft);
    assert.deepEqual(await second.evaluate(() => window.__qaComposeWrites), [],
      'A second Compose tab must not overwrite an existing draft during restoration');
    await firstDraft.getByRole('button', { name: 'Close compose' }).click();
    const editedDraft = { ...savedDraft, message: 'Newer unsent wording from the second tab' };
    await secondDraft.getByPlaceholder('Write a seller-facing message...').fill(editedDraft.message);
    await expect.poll(storedDraft).toEqual(editedDraft);
    await openCompose(page);
    await expect(firstDraft.getByPlaceholder('Write a seller-facing message...')).toHaveValue(editedDraft.message);
    assert.deepEqual(await page.evaluate(() => window.__qaComposeWrites), [],
      'Reopening a stale tab must restore the newer draft without writing its older state');
    assert.deepEqual(await storedDraft(), editedDraft);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Inbox.', exact: true })).toBeVisible();
    await openCompose(page);
    await expect(firstDraft.getByPlaceholder('Write a seller-facing message...')).toHaveValue(editedDraft.message);
    assert.deepEqual(await storedDraft(), editedDraft);
    assert.deepEqual(await page.evaluate(() => window.__qaComposeWrites), [],
      'Reloading alongside another open composer must not blank the saved draft');
    if (process.env.PBK_INBOX_SCREENSHOTS === '1') {
      await page.screenshot({ path: `.pbk-local/compose-restored-${engine.name()}-${viewport.width}.png` });
    }
    await firstDraft.getByPlaceholder('Write a seller-facing message...').fill('');
    await expect.poll(storedDraft).toEqual({ ...editedDraft, message: '' });
    await firstDraft.getByPlaceholder('Write a seller-facing message...').fill(editedDraft.message);
    await expect.poll(storedDraft).toEqual(editedDraft);
    await checkWidth();
    assert.deepEqual(sends, []);
    assert.deepEqual(decisions, []);
    await firstDraft.getByRole('button', { name: 'Close compose' }).click();
    await secondDraft.getByRole('button', { name: 'Close compose' }).click();
    await second.close();
    await page.getByRole('button', { name: `Reply to ${lead.name}`, exact: true }).click();
    await expect(firstDraft.getByPlaceholder('Name or phone number')).toHaveValue(lead.phone);
    await expect(firstDraft.getByPlaceholder('Write a seller-facing message...')).toHaveValue('');
    await expect.poll(storedDraft).toEqual({
      channel: 'sms', recipient: lead.phone, leadId: lead.id,
      message: '', sendLater: false, sendAt: '',
    });
    await firstDraft.getByRole('button', { name: 'Close compose' }).click();
    await page.evaluate(key => localStorage.removeItem(key), draftKey);
    console.log(`Compose restoration performs no writes across tabs or reloads: ${engine.name()} ${viewport.width}px`);

    await page.getByRole('button', { name: 'Approve', exact: true }).click();
    const confirmation = page.getByRole('dialog');
    await expect(confirmation.getByText(approval.message)).toBeVisible();
    await doubleClick(confirmation.getByRole('button', { name: 'Approve', exact: true }));
    await expect(confirmation).toHaveCount(0);
    await expect(page.getByText(approval.message)).toHaveCount(0);
    assert.equal(decisions.length, 1);

    await page.getByRole('button', { name: 'Compose', exact: true }).first().click();
    const compose = page.getByRole('dialog', { name: 'Compose message' });
    await compose.getByPlaceholder('Name or phone number').fill(lead.phone);
    await compose.getByPlaceholder('Write a seller-facing message...').fill('Fixture draft only');
    const send = compose.getByRole('button', { name: /^Send(?: SMS)?$/ });
    await expect(send).toBeEnabled();
    await doubleClick(send);
    await expect(compose.getByText(/could not confirm/i)).toBeVisible();
    await expect(send).toBeDisabled();
    assert.equal(sends.length, 1);
    await compose.getByRole('button', { name: 'Close compose' }).click();
    await page.reload();
    await page.getByRole('button', { name: 'Compose', exact: true }).first().click();
    await expect(compose.getByPlaceholder('Write a seller-facing message...')).toHaveValue('Fixture draft only');
    await expect(send).toBeDisabled();
    await compose.getByPlaceholder('Write a seller-facing message...').fill('Fixture scheduled draft');
    await compose.getByRole('button', { name: 'Send later', exact: true }).click();
    await compose.locator('input[type="datetime-local"]').fill('2099-01-01T12:00');
    const schedule = compose.getByRole('button', { name: 'Schedule', exact: true });
    await expect(schedule).toBeEnabled();
    await doubleClick(schedule);
    await expect(compose).toHaveCount(0);
    assert.equal(sends.filter(({ path }) => path === '/api/messages').length, 1);
    assert.equal(await page.evaluate(key => localStorage.getItem(key), draftKey), null,
      'An accepted schedule must clear its submitted compose draft');
    await checkWidth();
    if (process.env.PBK_INBOX_SCREENSHOTS === '1') {
      await page.screenshot({ path: `.pbk-local/inbox-${engine.name()}-${viewport.width}.png` });
    }

    await page.getByRole('button', { name: 'Open conversations' }).click();
    await expect(page.getByRole('heading', { name: 'Conversations', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Review approvals' })).toBeVisible();
    await page.getByRole('button', { name: new RegExp(lead.name) }).first().click();
    const composer = page.getByRole('region', { name: 'Message composer' });
    await expect(composer).toBeVisible();
    await composer.locator('textarea').fill('Fixture conversation draft');
    const sendConversation = composer.getByRole('button', { name: 'Send message', exact: true });
    const retrySender = composer.getByRole('button', { name: 'Retry sender check', exact: true });
    await expect(retrySender).toBeVisible();
    await expect(sendConversation).toBeDisabled();
    await expect(composer.getByText('Fixture phone inventory outage')).toHaveCount(0);
    if (process.env.PBK_INBOX_SCREENSHOTS === '1') {
      await composer.screenshot({ path: `.pbk-local/inbox-sender-outage-${engine.name()}-${viewport.width}.png` });
    }
    phoneInventoryUnavailable = false;
    await retrySender.click();
    await expect(composer.locator('textarea')).toHaveValue('Fixture conversation draft');
    assert.equal(sends.length, 2, 'Retrying sender eligibility does not submit the draft');
    await expect(sendConversation).toBeEnabled();
    await doubleClick(sendConversation);
    await expect(composer.getByText('Send unconfirmed')).toBeVisible();
    await expect(sendConversation).toBeDisabled();
    assert.equal(sends.length, 3);
    await page.reload();
    await expect(composer).toBeVisible();
    await expect(composer.getByRole('combobox', { name: /Outbound sender: QA sender/ })).toBeVisible();
    await composer.locator('textarea').fill('Fixture conversation draft');
    await expect(composer.locator('textarea')).toHaveValue('Fixture conversation draft');
    await expect(composer.getByText(/already submitted/i)).toBeVisible();
    await expect(sendConversation).toBeDisabled();
    assert.equal(sends.length, 3);
    await checkWidth();
    if (process.env.PBK_INBOX_SCREENSHOTS === '1') {
      await page.screenshot({ path: `.pbk-local/conversations-${engine.name()}-${viewport.width}.png` });
    }
    await composer.locator('textarea').fill('Fixture confirmed draft');
    await expect(sendConversation).toBeEnabled();
    await doubleClick(sendConversation);
    await expect(composer.getByText('SMS accepted by provider')).toBeVisible();
    await expect(composer.getByText(/does not confirm delivery/i)).toBeVisible();
    await expect(composer.locator('textarea')).toHaveValue('');
    assert.equal(sends.length, 4);
    const profile = page.getByRole('button', { name: 'Open seller profile', exact: true }).first();
    if (await profile.isVisible()) await profile.click();
    await expect(page.getByRole('link', { name: /open lead|lead portal/i }).first()).toHaveAttribute('href', '/leads/qa-lead');
    await page.goto(`${origin}/command-center`);
    await expect(page.getByRole('region', { name: 'Review', exact: true }).getByText('No pending approvals right now.')).toBeVisible();

    mismatchedThread = true;
    await page.goto(`${origin}/leads/qa-lead`);
    const message = page.getByRole('button', { name: 'Message', exact: true });
    await expect(message).toBeDisabled();
    await expect(page.getByRole('heading', { name: 'Seller timeline' })).toBeVisible();
    assert.equal(wrongThreadReads, 0, 'Lead Portal must not open a different lead’s timeline');

    await page.goto(`${origin}/inbox/conversations?lead=qa-lead`);
    await expect(page.getByText('This seller has no canonical conversation thread yet.')).toBeVisible();
    assert.equal(new URL(page.url()).searchParams.get('thread'), null);
    assert.equal(wrongThreadReads, 0, 'Inbox must not open a different lead’s thread');
    await expect(page.getByRole('region', { name: 'Message composer' })).toHaveCount(0);

    mismatchedThread = false;
    await page.goto(`${origin}/inbox/conversations?lead=qa-lead`);
    await expect(page).toHaveURL(/thread=qa-thread/);
    console.log(`${hosted ? 'Deployed' : 'Local'} Inbox and Lead Portal: exact lead match, approval deduplication, and send hold passed on ${engine.name()} ${viewport.width}px`);
  } finally {
    await browser.close();
  }
}

try {
  await verify(chromium, { width: 1440, height: 900 });
  await verify(webkit, { width: 390, height: 844 }, devices['iPhone 13']);
  await verify(webkit, { width: 320, height: 740 }, devices['iPhone 13']);
} finally {
  if (usePreview) await new Promise(resolve => server.httpServer.close(resolve));
  else await server?.close();
}
