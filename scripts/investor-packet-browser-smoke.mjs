import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium, expect } from '@playwright/test';
import { preview } from 'vite';

// Hosted mode loads the published shell in Chrome, while all account and data calls use fixtures.
const hosted = process.argv.includes('--hosted');
const server = hosted
  ? null
  : await preview({
      configFile: false,
      build: { outDir: '.pbk-local/investor-live' },
      preview: { host: '127.0.0.1', port: 0 },
    });
const origin = hosted
  ? 'https://pbk-investors.netlify.app'
  : `http://127.0.0.1:${server.httpServer.address().port}`;
const browser = await chromium.launch(hosted ? { channel: 'chrome' } : {});
const property = {
  id: 'fixture-packet',
  version: 1,
  revision: 1,
  fictional: true,
  title: 'Example property with a long title for responsive packet review',
  address: '123 Example Avenue',
  city: 'Example City',
  state: 'OH',
  zip: '00000',
  status: 'Available',
  askingCents: 12000000,
  rehabCents: 2500000,
  arvCents: 22000000,
  assetType: 'Single-family',
  market: 'Example market',
  beds: 0,
  baths: null,
  summary: 'Synthetic property summary for local testing.',
  knownIssues: '',
  source: 'Synthetic fixture',
  checkedAt: '2026-11-15',
  assets: [{ id: 'fixture-file', kind: 'document', title: 'Repair estimate' }],
};
try {
  await mkdir('output/playwright', { recursive: true });
  for (const width of [390, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    await page.clock.install();
    let expired = false;
    let unavailable = false;
    let initialLoad = true;
    let finishInitialLoad;
    const initialLoadGate = new Promise((resolve) => {
      finishInitialLoad = resolve;
    });
    let saved = false;
    let fileRequests = 0;
    let currentProperty = property;
    let submitted;
    let savedInquiry;
    let inquiryAttempts = 0;
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.origin === origin) {
        assert.ok(['GET', 'HEAD'].includes(route.request().method()), 'Unexpected site write');
        return route.continue();
      }
      if (url.pathname === '/functions/v1/pbk-investor-portal') {
        const { command, payload } = route.request().postDataJSON();
        if (expired) return route.fulfill({ status: 401, json: { error: 'Invalid session.' } });
        if (unavailable)
          return route.fulfill({ status: 503, json: { error: 'Temporarily unavailable.' } });
        if (initialLoad && command === 'list') {
          initialLoad = false;
          await initialLoadGate;
          return route.fulfill({ status: 503, json: { error: 'Temporarily unavailable.' } });
        }
        if (command === 'authVerify')
          return route.fulfill({
            status: 401,
            json: { error: 'That code is invalid or expired.' },
          });
        if (command === 'authPassword' && payload.password !== 'fixture-only-password')
          return route.fulfill({ status: 401, json: { error: 'Email or password is incorrect.' } });
        if (command === 'toggleSaved') saved = !saved;
        if (command === 'file') {
          assert.deepEqual(payload, { id: property.id, assetId: 'fixture-file' });
          if (++fileRequests === 1)
            return route.fulfill({ status: 503, json: { error: 'Internal fixture file error.' } });
          return route.fulfill({
            json: {
              url:
                url.origin +
                '/storage/v1/object/sign/fixture/repair-estimate.pdf?token=fixture-only',
              expiresIn: 60,
            },
          });
        }
        if (command === 'inquire') {
          inquiryAttempts++;
          if (!submitted) {
            if (payload.version !== currentProperty.version) {
              return route.fulfill({
                status: 409,
                json: {
                  error:
                    'Property version changed. Refresh and review the current packet before sending.',
                },
              });
            }
            submitted = payload;
            return route.fulfill({ status: 503, json: { error: 'Internal fixture message.' } });
          }
          assert.deepEqual(
            payload,
            submitted,
            'Retry must reuse the original inquiry and request key'
          );
          savedInquiry = {
            id: 'example-receipt',
            propertyId: property.id,
            propertyTitle: property.title,
            message: payload.message,
            status: 'Received',
            proposedCents: payload.proposedCents,
            timing: payload.timing,
            createdAt: '2026-11-15T12:00:00Z',
          };
          return route.fulfill({ json: { inquiry: savedInquiry } });
        }
        const results = {
          authCallback: { expiresIn: 3600 },
          authPassword: { token: 'fixture-native', expiresIn: 3600 },
          logout: { ok: true },
          setPassword: { passwordUpdated: true },
          authStart: { message: 'If approved, a link will arrive.' },
          session: {
            member: { id: 'fixture-investor', email: 'fixture@example.invalid', role: 'investor' },
          },
          list: { properties: currentProperty ? [currentProperty] : [] },
          inquiries: { inquiries: savedInquiry ? [savedInquiry] : [] },
          saved: { ids: saved ? [property.id] : [] },
          toggleSaved: { ids: saved ? [property.id] : [] },
        };
        assert.ok(command in results, `Unexpected fixture command: ${command}`);
        return route.fulfill({ json: results[command] });
      }
      return route.abort();
    });
    const entry = await page.goto(hosted ? origin : `${origin}/investor-portal.html`);
    assert.equal(entry?.status(), 200);
    if (hosted) assert.match(entry.headers()['x-robots-tag'] || '', /noindex/);
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
    await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute(
      'autocomplete',
      'current-password'
    );
    await page.screenshot({
      path: `output/playwright/investor-login-${width}.png`,
      fullPage: true,
    });
    await page.getByLabel('Email address', { exact: true }).fill('fixture@example.invalid');
    await page.getByLabel('Password', { exact: true }).fill('wrong-password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('Email or password is incorrect.');
    await expect(page.getByLabel('Password', { exact: true })).toHaveValue('');
    await page.getByLabel('Password', { exact: true }).fill('fixture-only-password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    try {
      await expect(page.getByText('Loading your properties…', { exact: true })).toBeVisible();
      await expect(page.getByText('No properties to browse right now')).toHaveCount(0);
    } finally {
      finishInitialLoad();
    }
    await expect(page.getByRole('alert')).toContainText('You’re signed in.');
    await expect(page.getByText('No properties to browse right now')).toHaveCount(0);
    await page.screenshot({
      path: `output/playwright/investor-load-recovery-${width}.png`,
      fullPage: true,
    });
    await page.getByRole('button', { name: 'Try loading again' }).click();
    await expect(
      page.getByRole('button', { name: 'View property packet', exact: true })
    ).toBeVisible();
    await page.getByRole('button', { name: 'Saved properties', exact: true }).click();
    await expect(page.getByText('No saved properties yet', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Browse properties', exact: true }).click();
    await page.getByLabel('Search market or address').fill('No fixture match');
    await expect(
      page.getByText('No properties match these filters', { exact: true })
    ).toBeVisible();
    await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
    await page.getByRole('button', { name: 'Save property', exact: true }).click();
    await expect(page.getByText('Property saved. Find it under Saved properties.')).toBeVisible();
    await page.getByRole('button', { name: 'Saved properties', exact: true }).click();
    await page.getByRole('button', { name: 'Remove from saved', exact: true }).click();
    await expect(page.getByText('No saved properties yet', { exact: true })).toBeFocused();
    await page.getByRole('button', { name: 'Browse properties', exact: true }).click();
    await page.getByRole('button', { name: 'View property packet', exact: true }).click();
    const packet = page.getByRole('region', { name: 'Property packet' });
    await expect(packet.getByRole('heading', { name: property.title })).toBeFocused();
    await expect(packet.getByText('Estimated repairs', { exact: true })).toBeVisible();
    await expect(packet.getByText('After-repair value · estimate', { exact: true })).toBeVisible();
    await expect(packet.getByText('Not provided. Complete your own due diligence.')).toBeVisible();
    await packet.getByRole('tab', { name: 'Property record', exact: true }).click();
    await expect(packet.getByText('Unknown', { exact: true }).first()).toBeVisible();
    await expect(packet.getByText('0', { exact: true })).toBeVisible();
    await packet.getByRole('tab', { name: 'Photos', exact: true }).click();
    await expect(packet.getByText('No approved photos yet.', { exact: false })).toBeVisible();
    await packet.getByRole('tab', { name: 'Overview', exact: true }).click();
    await packet.getByRole('button', { name: 'Get private link for Repair estimate' }).click();
    await expect(packet.getByRole('alert')).toContainText('We couldn’t prepare this file.');
    await packet.getByRole('button', { name: 'Try again for Repair estimate' }).click();
    const fileLink = packet.getByRole('link', { name: 'Open Repair estimate' });
    await expect(fileLink).toBeVisible();
    await expect(fileLink).toBeFocused();
    await expect(fileLink).toHaveAttribute('target', '_blank');
    await expect(fileLink).toHaveAttribute('rel', 'noopener noreferrer');
    assert.equal(page.context().pages().length, 1, 'Preparing a link must not open a new tab');
    await page
      .context()
      .route('**/storage/v1/object/sign/**', (route) =>
        route.fulfill({ contentType: 'text/plain', body: 'Private file fixture' })
      );
    const popup = page.waitForEvent('popup');
    await fileLink.click();
    const fileTab = await popup;
    await expect(fileTab.getByText('Private file fixture', { exact: true })).toBeVisible();
    await fileTab.close();
    await page.clock.fastForward(61_000);
    await expect(fileLink).toHaveCount(0);
    await expect(
      packet.getByText('This link expired. Get a new one to open the file.')
    ).toBeVisible();
    await packet.getByRole('button', { name: 'Get a new link for Repair estimate' }).click();
    await expect(fileLink).toBeVisible();
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
      false
    );
    await page.screenshot({
      path: `output/playwright/investor-packet-${width}.png`,
      fullPage: true,
    });
    unavailable = true;
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('Your last loaded results are still here.');
    await expect(page.getByRole('alert').locator('time')).toHaveAttribute('datetime', /^\d{4}-/);
    await expect(packet).toBeVisible();
    unavailable = false;
    currentProperty = { ...property, version: 2, askingCents: 12500000 };
    await page.getByRole('button', { name: 'Try refreshing again' }).click();
    await expect(packet.getByText('$125,000', { exact: true })).toBeVisible();
    await expect(
      page.getByText(
        'This property’s details changed. Review the updated details before sending an inquiry.'
      )
    ).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await packet.getByRole('link', { name: 'Ask about this property' }).click();
    const inquiry = page.getByRole('region', { name: 'Ask about this property' });
    await expect(inquiry.getByRole('heading', { name: 'Ask about this property' })).toBeFocused();
    await page.getByLabel('Your message').fill('Could you share the repair estimate details?');
    await page.getByLabel('Proposed price').fill('119000');
    await page.getByLabel('When you’d like to move forward').fill('This month');
    await page.getByRole('button', { name: 'My inquiries', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'My inquiries', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Properties', exact: true }).click();
    await page.getByRole('button', { name: 'View property packet', exact: true }).click();
    await expect(page.getByLabel('Your message')).toHaveValue(
      'Could you share the repair estimate details?'
    );
    await expect(page.getByLabel('Proposed price')).toHaveValue('119000');
    await expect(page.getByLabel('When you’d like to move forward')).toHaveValue('This month');
    assert.equal(inquiryAttempts, 0, 'Leaving and reopening a draft must not submit it');
    currentProperty = { ...currentProperty, version: 3, askingCents: 12900000 };
    await page.getByRole('button', { name: 'Send inquiry', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Send inquiry', exact: true })).toBeDisabled();
    await page.getByRole('button', { name: 'Review updated property' }).click();
    await expect(packet.getByText('$129,000', { exact: true })).toBeVisible();
    await expect(packet.getByRole('heading', { name: property.title })).toBeFocused();
    await expect(page.getByLabel('Your message')).toHaveValue(
      'Could you share the repair estimate details?'
    );
    await expect(page.getByLabel('Proposed price')).toHaveValue('119000');
    await expect(page.getByLabel('When you’d like to move forward')).toHaveValue('This month');
    assert.equal(inquiryAttempts, 1, 'Review must never submit the inquiry');
    await page.getByRole('button', { name: 'Send inquiry', exact: true }).click();
    await expect(page.getByRole('alert')).toBeFocused();
    await expect(page.getByRole('alert')).toContainText(
      'We couldn’t confirm whether your inquiry arrived.'
    );
    await expect(page.getByLabel('Your message')).toHaveAttribute('readonly', '');
    await page.getByRole('button', { name: 'My inquiries', exact: true }).click();
    await page.getByRole('button', { name: 'Properties', exact: true }).click();
    await page.getByRole('button', { name: 'View property packet', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Try sending again' })).toBeVisible();
    await expect(page.getByLabel('Your message')).toHaveAttribute('readonly', '');
    currentProperty = { ...currentProperty, version: 4, askingCents: 13000000 };
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(packet.getByText('$130,000', { exact: true })).toBeVisible();
    assert.equal(submitted.version, 3);
    await page.getByRole('button', { name: 'Try sending again', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Inquiry received' })).toBeFocused();
    await expect(page.getByText('Reference example-receipt')).toBeVisible();
    assert.equal(
      await page.evaluate(() => innerWidth === document.documentElement.scrollWidth),
      true
    );
    await inquiry.screenshot({ path: `output/playwright/investor-inquiry-receipt-${width}.png` });
    await page.getByRole('button', { name: 'View my inquiries', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'My inquiries', exact: true })).toBeFocused();
    await expect(page.getByText(submitted.message, { exact: true })).toBeVisible();
    const history = page.getByRole('article').filter({ hasText: 'example-receipt' });
    await expect(history.getByText('Received by PBK', { exact: true })).toBeVisible();
    await expect(history.getByText('$119,000', { exact: true })).toBeVisible();
    await expect(history.getByText('This month', { exact: true })).toBeVisible();
    assert.equal(
      await page.evaluate(() => innerWidth === document.documentElement.scrollWidth),
      true
    );
    await history.screenshot({ path: `output/playwright/investor-inquiry-history-${width}.png` });
    await history.getByRole('button', { name: 'Review current property details' }).click();
    await expect(packet.getByRole('heading', { name: property.title })).toBeFocused();
    currentProperty = null;
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(packet).toHaveCount(0);
    await expect(
      page.getByText('This property is no longer available in the portal.')
    ).toBeVisible();
    await page.getByRole('button', { name: 'My inquiries', exact: true }).click();
    await expect(history.getByText(submitted.message, { exact: true })).toBeVisible();
    await expect(
      history.getByText('Current property details are unavailable.', { exact: true })
    ).toBeVisible();
    await expect(
      history.getByRole('button', { name: 'Review current property details' })
    ).toHaveCount(0);
    await page.getByRole('button', { name: 'Properties', exact: true }).click();
    currentProperty = property;
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await page.getByRole('button', { name: 'View property packet', exact: true }).click();
    await page.getByLabel('Your message').fill('This draft belongs only to the expiring session.');
    await page.getByRole('button', { name: 'My inquiries', exact: true }).click();
    expired = true;
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Property packet' })).toHaveCount(0);
    await expect(page.getByText(property.address, { exact: true })).toHaveCount(0);
    expired = false;
    await page.getByLabel('Email address', { exact: true }).fill('fixture@example.invalid');
    await page.getByLabel('Password', { exact: true }).fill('fixture-only-password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByRole('button', { name: 'View property packet', exact: true }).click();
    await expect(page.getByLabel('Your message')).toHaveValue('');
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await page.getByRole('button', { name: 'Use an email link instead', exact: true }).click();
    await page.getByLabel('Email address', { exact: true }).fill('fixture@example.invalid');
    await page.getByRole('button', { name: 'Email my sign-in link', exact: true }).click();
    await page.getByLabel('Sign-in code or complete email link').fill('000000');
    await page.getByRole('button', { name: 'Verify and sign in', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('That code is invalid or expired.');
    await expect(
      page.getByRole('button', { name: 'Verify and sign in', exact: true })
    ).toBeVisible();
    await page.goto(
      `${origin}/investor-portal.html?fixture=recovery#access_token=fixture-only&type=recovery`
    );
    await expect(
      page.getByRole('heading', { name: 'Set your password.', exact: true })
    ).toBeVisible();
    await page.getByLabel('New password', { exact: true }).fill('fixture-only-password');
    await page
      .getByLabel('Confirm new password', { exact: true })
      .fill('fixture-mismatch-password');
    await page.getByRole('button', { name: 'Save password', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('Passwords do not match.');
    await page.getByLabel('Confirm new password', { exact: true }).fill('fixture-only-password');
    await page.getByRole('button', { name: 'Save password', exact: true }).click();
    await expect(
      page.getByRole('button', { name: 'View property packet', exact: true })
    ).toBeVisible();
    assert.deepEqual(errors, []);
    await page.close();
    console.log(
      `investor-packet: ${width}px passed (${hosted ? 'published site in Chrome, isolated fixture data' : 'isolated fixture'})`
    );
  }
} finally {
  await browser.close();
  if (server) await new Promise((resolve) => server.httpServer.close(resolve));
}
