import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { chromium, webkit, expect as baseExpect } from '@playwright/test';
import { createServer, preview } from 'vite';

const expect = baseExpect.configure({ timeout: 15_000 });

process.env.PBK_DEV_BRIDGE_URL = 'http://127.0.0.1:1';
const address = { host: '127.0.0.1', port: 0 };
const usePreview = process.argv.includes('--preview');
const server = usePreview ? await preview({ preview: address }) : await createServer({ server: address });
if (!usePreview) await server.listen();
const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
const leadId = 'pbk-qa-ava-specialist-links-mwu2qwk1';
const leadPath = `/leads/${leadId}`;
const leadApiPath = `/api${leadPath}`;
const consultationId = 'ava-lead-triage-e758b87bf1e7255a4205b140330da8581a3f98511dfd0545c61c524bba1e3255';

async function verify(browserType, width) {
  const verifyClipboard = browserType.name() === 'chromium';
  const browser = await browserType.launch(verifyClipboard && process.env.PBK_GUIDANCE_CHROME === '1'
    ? { channel: 'chrome' }
    : {});
  const context = await browser.newContext({ viewport: { width, height: 900 } });
  if (verifyClipboard) await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
  await context.addInitScript(() => {
    localStorage.setItem('pbk:local:openclaw-config', JSON.stringify({
      endpoint: location.origin,
      apiKey: 'local-browser-test-fixture',
    }));
  });
  const page = await context.newPage();
  const writes = [], lookups = [], errors = [];
  const pipelineWrites = [];
  const profileWrites = [];
  let ghlPipeline = null;
  let consent = 'no consent', dnc = 'blocked', zip = '';
  let relationship = 'owner / agent';
  let reviewMode = 'mismatched';
  let taskReviewStatus = 'unmatched';
  let nextStep = { code: 'hold_contact', title: 'Hold outreach', detail: 'Review the saved contact restriction.' };
  let reviewReads = 0;
  const consultationReads = [];
  const consultationRecords = [
    { id: `${consultationId}-rex`, specialist: 'Rex', status: 'complete', summary: 'Ranked the lead for internal review based on its saved score.', createdAt: '2026-11-24T02:27:28.514Z' },
    { id: `${consultationId}-hermes`, specialist: 'Hermes', status: 'complete', summary: 'Verify decision-making authority and any estate constraints during internal review.', createdAt: '2026-11-24T02:27:28.516Z' },
  ];
  const lead = () => ({
    id: leadId, leadId, seller: { name: 'Guidance Sample', relationshipToProperty: relationship, relationship: 'owner' },
    property: { address: '14 Demo Oak Way', city: 'Example City', state: 'CA', zip, sqft: 1480 },
    compliance: { tcpaConsent: consent, dncStatus: dnc },
  });
  page.on('pageerror', error => errors.push(error.message));
  await context.routeWebSocket('**/*', socket => socket.close());
  await context.route('**/*', route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname;
    if (url.origin !== origin) return route.abort();
    if (!/^\/(?:api(?:\/|$)|\.netlify\/functions\/|state$|status$|health$|events$|invoke$|metrics$)/.test(path)) return route.continue();
    if (path === '/api/property-data/attom-preview') lookups.push(path);
    if (path === '/api/state/stream/session') return route.fulfill({ json: { ok: false } });
    if (path === leadApiPath && request.method() === 'PATCH' && Object.hasOwn(request.postDataJSON(), 'leadRelationship')) {
      const body = request.postDataJSON();
      profileWrites.push(body);
      relationship = body.leadRelationship;
      return route.fulfill({ json: { ok: true, leadId, relationship } });
    }
    if (ghlPipeline && path === leadApiPath && request.method() === 'PATCH') {
      const body = request.postDataJSON();
      pipelineWrites.push(body);
      ghlPipeline.nextStageId = body.ghlNextStageId;
      return route.fulfill({ json: { ok: true } });
    }
    if (request.method() !== 'GET') { writes.push(path); return route.abort(); }
    if (url.searchParams.get('tasks') === 'highlevel') {
      assert.equal(path, `${leadApiPath}/full`);
      return route.fulfill({ json: { ok: true, taskReview: {
        leadId, source: 'highlevel', writeMode: 'read_only', status: taskReviewStatus,
        ...(taskReviewStatus === 'ready' ? {
          checkedAt: '2026-11-24T12:00:00Z',
          contactUrl: 'https://app.gohighlevel.com/v2/location/test-location/contacts/detail/test-contact',
          tasks: [{ id: 'test-task', title: 'Confirm underwriting inputs', dueAt: null, assigned: true }],
        } : {}),
      } } });
    }
    if (url.searchParams.has('consultation')) {
      assert.equal(path, `${leadApiPath}/full`);
      assert.equal(url.searchParams.has('review'), false);
      const id = url.searchParams.get('consultation');
      consultationReads.push(id);
      const consultation = consultationRecords.find((record) => record.id === id);
      return route.fulfill({ json: { ok: true, leadId, consultation } });
    }
    if (url.searchParams.get('review') === 'ava') {
      assert.equal(path, `${leadApiPath}/full`);
      reviewReads += 1;
      const savedAgentRole = reviewMode === 'role-correction' && relationship === 'agent';
      return route.fulfill({ json: { ok: true, review: {
        leadId: reviewMode === 'mismatched' ? 'different-fixture' : leadId,
        writeMode: 'read_only', reviewedAt: '2026-11-23T12:00:00Z',
        consultationDecisions: reviewMode === 'fresh-reasons' ? { version: 1, rex: 'elevated_score', hermes: 'tenant_pressure' } : null,
        consultationRecords: ['fresh-reasons', 'legacy-records'].includes(reviewMode) ? consultationRecords : [],
        priceObjectionHistory: {
          status: reviewMode === 'legacy-records' ? 'unavailable' : 'available',
          receipts: reviewMode === 'fresh-reasons' ? [{
            id: 'fixture-price-receipt',
            createdAt: '2026-11-23T11:00:00Z',
            analyzerRunId: 'fixture-analyzer-run',
            analyzerRecordedAt: '2026-11-23T10:00:00Z',
            skillVersionId: 'fixture-skill-version',
            rolloutDecision: 'included',
            guardrailResult: 'passed',
            decision: 'selected',
            speechBlocked: false,
            action: 'skill_reply_sent',
          }] : [],
        },
        nextStep: savedAgentRole
          ? { code: 'review_agent', title: 'Review the agent’s role', detail: 'Confirm who the agent represents.' }
          : nextStep,
        ...(reviewMode === 'fresh-reasons' && { intakeReceipt: { id: consultationId, createdAt: '2026-11-24T02:27:28.514Z' } }),
        evidence: {
          property: { recorded: true },
          contact: { status: nextStep.code === 'hold_contact' ? 'restricted' : 'recorded', ...(reviewMode === 'fresh-reasons' && {
            role: { status: 'recorded', roles: ['seller'], source: 'saved_relationship' },
          }), ...(reviewMode === 'role-correction' && {
            role: savedAgentRole
              ? { status: 'recorded', roles: ['agent'], source: 'saved_relationship' }
              : { status: 'ambiguous', roles: ['seller', 'agent'], source: 'saved_relationship' },
          }) },
          qualification: { missing: ['authority'], ...(reviewMode === 'fresh-reasons' && {
            questions: [{ field: 'authority', text: 'Who has authority to make the sale decision?' }],
          }) },
          underwriting: { recorded: false, recordedAt: null },
        },
      } } });
    }
    return route.fulfill({ json: path === '/api/auth/team/status' ? { ok: true, configured: false, authRequired: false }
      : path.startsWith(leadApiPath) ? { ok: true, lead: lead(), ghlPipeline }
        : path === '/api/leads' ? { ok: true, leads: [lead()] }
          : path === '/state' ? { leadImports: [lead()] } : { ok: true, items: [] } });
  });
  try {
    await page.goto(origin + leadPath, { waitUntil: 'domcontentloaded' });
    const contact = page.locator('.pbk-lead-portal-card').filter({ has: page.getByRole('heading', { name: 'Contactability', exact: true }) });
    await expect(contact).toBeVisible({ timeout: 20000 });
    await expect(contact.locator('.pbk-lead-portal-compliance > .clear')).toHaveCount(0);
    await expect(contact.getByText('Contact blocked', { exact: true })).toBeVisible();
    const review = page.getByRole('region', { name: 'Ava lead review' });
    const copyAll = review.getByRole('button', { name: 'Copy all links', exact: true });
    assert.equal(reviewReads, 0, 'Opening a lead leaves the run under operator control');
    await review.getByRole('button', { name: 'Run read-only review' }).click();
    await expect(review.getByRole('alert')).toBeVisible();
    await expect(review.getByText('Hold outreach', { exact: true })).toHaveCount(0);
    reviewMode = 'exact';
    await review.getByRole('button', { name: 'Retry review' }).click();
    await expect(review.getByText('Hold outreach', { exact: true })).toBeVisible();
    await expect(review.getByText('Seller qualification', { exact: true })).toHaveCount(0);
    assert.equal(reviewReads, 2);
    await expect(review.getByText('Reasons weren’t recorded at intake.', { exact: true })).toBeVisible();
    await expect(review.getByText('Your next step', { exact: true })).toBeVisible();
    const restrictionLink = review.getByRole('link', { name: 'View contact restriction' });
    await expect(restrictionLink).toHaveAttribute('href', '#lead-contactability');
    await restrictionLink.press('Enter');
    await expect(contact.getByRole('heading', { name: 'Contactability' })).toBeFocused();
    assert.equal(reviewReads, 2, 'Following the handoff does not rerun Ava');
    await expect(review.getByRole('link')).toHaveCount(1);
    await expect(copyAll).toHaveCount(0);
    await expect(review.getByRole('button', { name: 'Copy link', exact: false })).toHaveCount(0);
    reviewMode = 'legacy-records';
    await review.getByRole('button', { name: 'Run review again' }).click();
    await expect(review.getByRole('link', { name: /^View saved .* consultation$/ })).toHaveCount(2);
    await expect(review.getByText('Reasons weren’t recorded at intake.', { exact: true })).toBeVisible();
    reviewMode = 'fresh-reasons';
    await review.getByRole('button', { name: 'Run review again' }).click();
    await expect(review.getByText('Consulted because the lead score met the review threshold.', { exact: true })).toBeVisible();
    await expect(review.getByText('Consulted because intake flagged a tenancy issue.', { exact: true })).toBeVisible();
    await expect(review.getByText('Seller · Saved relationship', { exact: true })).toBeVisible();
    await expect(review.getByText('Who has authority to make the sale decision?', { exact: true })).toHaveCount(0);
    await expect(review.getByText('Intake recorded', { exact: false })).toBeVisible();
    const priceReceipt = review.getByRole('region', { name: 'Ava price objection receipts' });
    await expect(priceReceipt.getByText('fixture-analyzer-run', { exact: false })).toBeVisible();
    await expect(priceReceipt.getByText('Skill reply sent to the call', { exact: true })).toBeVisible();
    const reviewReadsBeforeLinks = reviewReads;
    for (const { id, specialist, summary } of consultationRecords) {
      const link = review.getByRole('link', { name: `View saved ${specialist} consultation` });
      const copyButton = review.getByRole('button', { name: `Copy link to saved ${specialist} consultation` });
      await expect(copyButton).toBeVisible();
      let destination;
      if (verifyClipboard) {
        const expected = new URL(await link.getAttribute('href'), origin).href;
        await copyButton.click();
        await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(expected);
        const copied = await page.evaluate(() => navigator.clipboard.readText());
        destination = await context.newPage();
        await destination.goto(copied);
      } else {
        [destination] = await Promise.all([context.waitForEvent('page'), link.click()]);
      }
      const record = destination.getByRole('article', { name: `${specialist} consultation record` });
      await expect(record).toContainText(summary);
      assert.equal(new URL(destination.url()).pathname, `${leadPath}/consultations/${id}`);
      await expect(destination.getByRole('region', { name: 'Ava lead review' })).toHaveCount(0);
      assert.ok(await destination.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await destination.close();
    }
    assert.equal(reviewReads, reviewReadsBeforeLinks);
    assert.deepEqual(consultationReads, consultationRecords.map((record) => record.id));
    await expect(copyAll).toBeVisible();
    if (verifyClipboard) {
      const expectedLines = consultationRecords.map(({ id, specialist, createdAt }) =>
        `${specialist} consultation (${new Date(createdAt).toISOString()}) — ${origin}${leadPath}/consultations/${id}`);
      await copyAll.click();
      await expect(review.getByText('Links copied', { exact: true })).toBeVisible();
      const readClipboardLines = async () => (await page.evaluate(() => navigator.clipboard.readText())).split(/\r?\n/);
      await expect.poll(readClipboardLines).toEqual(expectedLines);
      const lines = await readClipboardLines();
      for (const [index, { specialist, summary }] of consultationRecords.entries()) {
        const destination = await context.newPage();
        await destination.goto(lines[index].split(' — ').at(-1));
        await expect(destination.getByRole('article', { name: `${specialist} consultation record` })).toContainText(summary);
        await destination.close();
      }
      assert.equal(reviewReads, reviewReadsBeforeLinks);
      assert.deepEqual(consultationReads, [...consultationRecords, ...consultationRecords].map((record) => record.id));
    }
    assert.ok(await review.evaluate((element) => element.scrollWidth <= element.clientWidth));
    if (process.env.PBK_GUIDANCE_SHOTS === '1') {
      mkdirSync('.pbk-local', { recursive: true });
      await review.screenshot({ path: `.pbk-local/ava-lead-review-${browserType.name()}-${width}.png` });
    }
    for (const [code, name, destination, heading] of [
      ['review_contact', 'Check consent and DNC', '#lead-contactability', 'Contactability'],
      ['confirm_property', 'Open property details', '#lead-property', 'Property'],
      ['review_qualification', 'Review seller timeline', '#lead-timeline', 'Seller timeline'],
      ['review_offer', 'Open saved underwriting', '#lead-numbers', 'Underwriting'],
      ['review_underwriting', 'Open Analyzer', `/deal/${leadId}`],
    ]) {
      nextStep = { code, title: 'Review lead evidence', detail: 'Check the saved evidence.' };
      await review.getByRole('button', { name: 'Run review again' }).click();
      const handoff = review.getByRole('link', { name, exact: true });
      await expect(handoff).toHaveAttribute('href', destination);
      if (heading) {
        await handoff.press('Enter');
        await expect(page.getByRole('heading', { name: heading, exact: true })).toBeFocused();
      }
    }
    reviewMode = 'role-correction';
    nextStep = { code: 'clarify_contact_role', title: 'Confirm the contact’s role', detail: 'Check the saved relationship.' };
    await review.getByRole('button', { name: 'Run review again' }).click();
    const editRelationship = review.getByRole('button', { name: 'Edit contact relationship' });
    await expect(editRelationship).toBeVisible();
    if (process.env.PBK_GUIDANCE_SHOTS === '1') {
      await review.screenshot({ path: `.pbk-local/ava-contact-role-${browserType.name()}-${width}.png` });
    }
    await editRelationship.press('Enter');
    const relationshipEditor = page.getByRole('dialog', { name: 'Edit contact relationship' });
    const relationshipField = relationshipEditor.getByLabel('Relationship', { exact: true });
    await expect(relationshipField).toBeFocused();
    await expect(relationshipField).toHaveValue('owner / agent');
    await relationshipField.fill('agent');
    assert.equal(profileWrites.length, 0, 'Opening and editing the profile does not save it');
    await relationshipEditor.getByRole('button', { name: 'Save relationship', exact: true }).click();
    await expect(relationshipEditor).toHaveCount(0);
    assert.equal(profileWrites.length, 1);
    assert.deepEqual(profileWrites[0], { leadRelationship: 'agent' });
    await expect(page.locator('.pbk-lead-portal-overview').getByText('Agent', { exact: true })).toBeVisible();
    await review.getByRole('button', { name: 'Run read-only review', exact: true }).click();
    await expect(review).toHaveCount(1);
    await expect(review.getByText('Review the agent’s role', { exact: true })).toBeVisible();
    await expect(review.getByText('Agent · Saved relationship', { exact: true })).toBeVisible();
    await expect(editRelationship).toHaveCount(0);
    await expect(review.getByText('Seller qualification', { exact: true })).toHaveCount(0);

    nextStep = { code: 'future_review_step', title: 'Review additional evidence', detail: 'Check the saved evidence.' };
    reviewMode = 'exact';
    await review.getByRole('button', { name: 'Run review again', exact: true }).click();
    await expect(review.getByText(nextStep.title, { exact: true })).toBeVisible();
    await expect(review.getByRole('link')).toHaveCount(0);
    const property = page.getByRole('region', { name: 'Property', exact: true });
    await expect(property.getByText('Missing ZIP', { exact: true })).toBeVisible();
    await property.getByRole('button', { name: 'Complete address', exact: true }).click();
    const edit = page.getByRole('dialog', { name: 'Edit complete seller profile', exact: true });
    await expect(edit).toBeVisible();
    await expect(edit.getByLabel('ZIP', { exact: true })).toHaveValue('');
    await edit.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(edit).toBeHidden();
    zip = '90210';
    for (const value of ['not approved', 'unclear', 'no consent', 'unknown', 'yes']) {
      consent = value;
      dnc = 'clear';
      await page.reload();
      await expect(contact).toBeVisible();
      await expect(contact.locator('.pbk-lead-portal-compliance > .clear')).toHaveCount(value === 'yes' ? 2 : 1);
    }
    for (const value of ['unblocked', 'not blocked', 'needs_review']) {
      dnc = value;
      await page.reload();
      await expect(contact).toBeVisible();
      await expect(contact.getByText('Contact records need review', { exact: true })).toBeVisible();
      await expect(contact.locator('.pbk-lead-portal-compliance > .clear')).toHaveCount(1);
      await expect(contact.locator('.pbk-lead-portal-compliance > .blocked')).toHaveCount(0);
    }
    await property.getByRole('button', { name: 'Review property record', exact: true }).click();
    const tab = property.getByRole('tab', { name: 'Property record', exact: true });
    await expect(tab).toHaveAttribute('aria-selected', 'true');
    await expect(tab).toBeFocused();
    await expect(property.getByRole('tabpanel', { name: 'Property record' })
      .getByRole('button', { name: 'Refresh property intelligence', exact: true })).toBeEnabled();
    await expect(property.getByText('1,480 sq ft', { exact: true })).toBeVisible();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(writes, []);
    assert.deepEqual(lookups, []);
    assert.deepEqual(errors, []);
    ghlPipeline = {
      name: 'PBK Wholesale Readiness',
      currentStageId: 'research', currentStageLabel: 'Research',
      occurredAt: '2026-11-24T10:00:00.000Z', nextStageId: '',
      stages: [{ id: 'research', label: 'Research' }, { id: 'owner', label: 'Owner Review' },
        { id: 'next', label: 'Next Step Review', avaNextStepCode: 'review_qualification' }],
    };
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 90_000 });
    const stageSelect = page.getByLabel('Next GoHighLevel stage for review');
    await expect(page.getByText('PBK Wholesale Readiness', { exact: true })).toBeVisible();
    await stageSelect.selectOption('owner');
    await page.getByRole('button', { name: 'Save next stage' }).click();
    await expect(page.getByText('Next stage saved in Command Center.')).toBeVisible();
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 90_000 });
    await expect(stageSelect).toHaveValue('owner');
    reviewMode = 'fresh-reasons';
    nextStep = { code: 'review_qualification', title: 'Review qualification', detail: 'Check the lead.' };
    await review.getByRole('button', { name: 'Run read-only review' }).click();
    await expect(review.getByText('Who has authority to make the sale decision?', { exact: true })).toBeVisible();
    await review.getByRole('link', { name: 'Choose Next Step Review for review' }).click();
    await expect(stageSelect).toHaveValue('next');
    assert.equal(pipelineWrites.length, 1, 'Ava suggestion requires the operator to save it');
    await page.getByRole('button', { name: 'Save next stage' }).click();
    await expect(page.getByText('Next stage saved in Command Center.')).toBeVisible();
    assert.deepEqual(pipelineWrites, ['owner', 'next'].map((id) =>
      ({ ghlNextStageId: id, ghlExpectedOccurredAt: ghlPipeline.occurredAt })));
    assert.deepEqual(writes, []);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (process.env.PBK_GUIDANCE_SHOTS === '1') {
      mkdirSync('.pbk-local', { recursive: true });
      await property.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `.pbk-local/lead-guidance-${browserType.name()}-${width}.png`, scale: 'css' });
    }
    const tasks = page.getByRole('region', { name: 'GoHighLevel tasks', exact: true });
    await tasks.getByRole('button', { name: 'Check open tasks' }).click();
    await expect(tasks.getByText('This lead has no verified GoHighLevel opportunity match.')).toBeVisible();
    await expect(tasks.getByRole('link')).toHaveCount(0);
    taskReviewStatus = 'ready';
    await tasks.getByRole('button', { name: 'Refresh tasks' }).click();
    await expect(tasks.getByText('Confirm underwriting inputs', { exact: true })).toBeVisible();
    await expect(tasks.getByRole('link', { name: 'Open contact in GoHighLevel' }))
      .toHaveAttribute('href', 'https://app.gohighlevel.com/v2/location/test-location/contacts/detail/test-contact');
    assert.ok(await tasks.evaluate(element => element.scrollWidth <= element.clientWidth));
    await tasks.getByRole('link', { name: 'Draft a plan with Ava' }).click();
    await expect(page).toHaveURL(new RegExp(`/ava-chat\\?leadId=${leadId}$`));
    await expect(page.getByPlaceholder('Ask about a lead or type a request…'))
      .toHaveValue(/Keep this read-only.+Confirm underwriting inputs/);
    assert.deepEqual(writes, []);
    assert.deepEqual(lookups, []);
    assert.deepEqual(errors, []);
    const browserName = verifyClipboard && process.env.PBK_GUIDANCE_CHROME === '1' ? 'Chrome' : browserType.name();
    console.log(`${browserName} ${width}px: lead review, contact-role correction, consultations, address, consent, CRM tasks, and pipeline selections passed`);
  } finally { await browser.close(); }
}
try {
  await verify(chromium, 1440);
  await verify(chromium, 390);
  await verify(webkit, 390);
} finally {
  if (usePreview) await new Promise(resolve => server.httpServer.close(resolve));
  else await server.close();
}
