import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium, devices, expect, webkit } from '@playwright/test';
import { preview } from 'vite';

execFileSync(process.execPath, [fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url)), 'build'], { stdio: 'pipe' });
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
const localOrigin = `http://127.0.0.1:${server.httpServer.address().port}`;
const hostedOrigin = 'https://pbk-settings-fixture.netlify.app';

async function verify(engine, options, label) {
  const browser = await engine.launch(engine === chromium && process.env.PBK_SETTINGS_CHROME === '1' ? { channel: 'chrome' } : {});
  try {
    const page = await browser.newPage({ ...options, serviceWorkers: 'block' });
    const saves = [];
    const decisions = [];
    const passiveCloudRequests = [];
    const diagnosticReads = { release: 0, observability: 0, vector: 0 };
    let vectorUnavailable = false;
    let releaseRevision = 'fixture-release-first';
    let stateReads = 0;
    let verifies = 0;
    let operatingMode = 'approval';
    let rejectModeSave = false;
    let taskStatus = 'pending';
    let emailReady = false;
    let telnyxVoiceReady = true;
    let offline = false;
    let savedCloudFixture = false;
    let holdNextState = false;
    let stateHeld = false;
    let releaseState;
    const heldState = new Promise((resolve) => { releaseState = resolve; });
    const completedAt = '2026-11-20T09:25:41.515Z';
    const marketTask = { id: 'market-complete', provider: 'e2b', action: 'public_market_brief', status: 'complete' };
    const marketJob = {
      approvalTaskId: marketTask.id, provider: 'e2b', source: 'public-market-brief', status: 'complete',
      consumed: true, cleanupConfirmed: true, completedAt,
    };
    const receipt = {
      jobId: 'fixture-raleigh-run', completedAt,
      exa: { tool: 'EXA_ANSWER', count: 1, logId: 'fixture-composio-log', at: '2026-11-20T09:25:32.000Z' },
      e2b: {
        count: 1, sandboxId: 'fixture-sandbox',
        createdAt: '2026-11-20T09:25:34.000Z', createdEventId: 'fixture-created',
        killedAt: '2026-11-20T09:25:41.000Z', killedEventId: 'fixture-killed', cleanupConfirmed: true,
      },
    };
    const task = {
      id: 'fixture-task',
      provider: 'Rex',
      action: 'Review connection',
      summary: 'Review the fixture connection request.',
    };
    const session = {
      token: 'fixture-team-session',
      role: 'team',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    };
    await page.route('**/*', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname;
      if (/e2b|composio/i.test(url.hostname) || /e2b|composio|\/invoke(?:$|\/)/i.test(path)) passiveCloudRequests.push(path);
      const method = request.method();
      const answer = (json, status = 200) => route.fulfill({ status, json });
      if (url.origin !== hostedOrigin) return route.abort();
      if (path === '/api/auth/team/status') return answer({ ok: true, configured: true });
      if (path === '/api/auth/team' && method === 'POST') {
        return request.postDataJSON().passcode === 'fixture-only'
          ? answer({ ok: true, ...session })
          : answer({ ok: false, error: 'Passcode not accepted' }, 401);
      }
      if (path === '/api/auth/team/verify') {
        verifies += 1;
        return answer({ ok: request.headers()['x-pbk-team-token'] === session.token });
      }
      if (path === '/api/state/stream/session') return answer({ ok: false }, 503);
      if (path === '/state' || path.startsWith('/api/')) {
        if (request.headers()['x-pbk-team-token'] !== session.token) {
          return answer({ ok: false, error: 'Team session required' }, 401);
        }
        if (path === '/state') {
          stateReads += 1;
          if (offline) return answer({ ok: false, error: 'Fixture bridge offline' }, 503);
          const snapshot = {
            ok: true,
            settings: { operatingMode },
            status: {
              stateBackend: 'postgres',
              pendingApprovals: 2,
              providers: {
                telnyx: { configured: true, ready: telnyxVoiceReady, voiceReady: telnyxVoiceReady, messagingReady: true },
                instantly: { configured: emailReady, ready: emailReady },
              },
            },
            adminTasks: [{ ...task, status: taskStatus }, ...(savedCloudFixture ? [marketTask] : [])],
            ...(savedCloudFixture ? { browserResearchJobs: [marketJob] } : {}),
          };
          if (holdNextState) {
            holdNextState = false;
            stateHeld = true;
            await heldState;
          }
          return answer(snapshot);
        }
        if (path === '/api/settings' && method === 'PATCH') {
          const body = request.postDataJSON();
          if (rejectModeSave) return answer({ ok: false, error: 'Mode change rejected' }, 409);
          saves.push(body);
          operatingMode = body.operatingMode;
          return answer({ ok: true, settings: { operatingMode } });
        }
        if (path === '/api/admin/tasks/fixture-task' && method === 'PUT') {
          taskStatus = request.postDataJSON().status;
          decisions.push(taskStatus);
          return answer({ ok: true });
        }
        if (method !== 'GET') return answer({ ok: false, error: 'Unmocked mutation' }, 405);
        if (path === '/api/release/status') {
          diagnosticReads.release++;
          return answer({ ok: true, release: { bridgeRevision: releaseRevision } });
        }
        if (path === '/api/observability/status') {
          diagnosticReads.observability++;
          return answer({ ok: true, enabled: true, otelReady: true });
        }
        if (path === '/api/vector/capacity') {
          diagnosticReads.vector++;
          return vectorUnavailable
            ? answer({ ok: false, error: 'Fixture catalog offline' }, 503)
            : answer({ ok: true, source: 'fixture', backend: 'postgres', summary: { estimatedEmbeddedRows: 42 } });
        }
        return answer(
          {
            '/api/quotas': {
              ok: true,
              quotas: {
                telnyx: { configured: true },
                instantly: { configured: emailReady, note: 'Fixture email account' },
                docs: { deliveredToday: 0 },
              },
            },
            '/api/tooling/status': { ok: true, tooling: {
              summary: { requiredCount: 1 },
              ...(savedCloudFixture ? { publicMarketWorker: {
                kind: 'public_market_worker', configured: true, ready: false, state: 'connected_unverified',
                executionEnabled: false, savedRaleighReceipt: receipt,
              } } : {}),
            } },
            '/api/settings': { ok: true, settings: { operatingMode } },
          }[path] || { ok: true }
        );
      }
      if (method !== 'GET') return answer({ ok: false }, 405);
      const assetPath = path === '/settings' ? '/index.shell.html' : path;
      const response = await route.fetch({ url: `${localOrigin}${assetPath}${url.search}` });
      return route.fulfill({ response });
    });

    await page.goto(`${hostedOrigin}/settings`);
    const title = page.getByRole('heading', { name: 'Settings', exact: true });
    const passcode = page.getByLabel('Team passcode');
    const signIn = page.getByRole('button', { name: 'Open command center' });
    await expect(passcode).toBeVisible();
    await expect(title).toHaveCount(0);
    assert.equal(stateReads, 0);
    await passcode.fill('invalid-fixture');
    await signIn.click();
    await expect(page.getByRole('alert')).toContainText('Passcode not accepted');
    await passcode.fill('fixture-only');
    await signIn.click();
    await expect(title).toBeVisible();

    const providers = page.getByRole('region', { name: 'Provider connections' });
    const provider = (name) => providers.locator('section').filter({ hasText: name });
    await expect(provider('Telnyx')).toContainText('Ready');
    await expect(provider('Instantly')).toContainText('Needs setup');
    await expect(provider('Document Sends')).toContainText('Status unavailable');
    const refresh = page.getByRole('button', { name: 'Refresh settings' });
    await page.clock.install();
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1_000));
    holdNextState = true;
    await refresh.click();
    await expect.poll(() => stateHeld).toBe(true);
    telnyxVoiceReady = false;
    await page.evaluate(() => window.dispatchEvent(new Event('pbk:approval-decision')));
    releaseState();
    await expect(provider('Telnyx')).toContainText('Calls need setup');
    await expect(refresh).toBeEnabled();
    await page.clock.resume();
    telnyxVoiceReady = true;
    await refresh.click();
    await expect(provider('Telnyx')).toContainText('Ready');
    offline = true;
    await refresh.click();
    await expect(page.getByText('Showing last known settings. Refresh failed.')).toBeVisible();
    await expect(provider('Telnyx')).toContainText('Ready');
    offline = false;
    emailReady = true;
    telnyxVoiceReady = false;
    await refresh.click();
    await expect(provider('Instantly')).toContainText('Ready');
    await expect(provider('Telnyx')).toContainText('Setup incomplete');
    await expect(provider('Telnyx')).toContainText('Calls need setup');
    await expect(provider('Telnyx')).toContainText('SMS ready');
    await expect(provider('Document Sends')).toContainText('0 document deliveries recorded today');
    await expect(page.getByText('Showing last known settings. Refresh failed.')).toBeHidden();

    const autopilot = page.getByRole('combobox', { name: 'Autopilot mode' });
    await expect(autopilot).toHaveValue('');
    for (const [index, mode] of ['off', 'autopilot_no_texts', 'autopilot_full'].entries()) {
      await autopilot.selectOption(mode);
      await expect.poll(() => saves.length).toBe(index + 1);
      await expect(autopilot).toBeEnabled();
      await expect(autopilot).toHaveValue(mode);
      assert.equal(saves[index].operatingMode, mode);
      assert.equal(saves[index].ui.operatingMode, mode);
    }
    rejectModeSave = true;
    await autopilot.selectOption('off');
    await expect(
      page.getByRole('list', { name: 'Notifications' })
        .getByText('Couldn’t confirm the Autopilot change', { exact: true })
    ).toBeVisible();
    await expect(autopilot).toHaveValue('autopilot_full');
    const autopilotBox = await autopilot.boundingBox();
    const topbarBox = await page.locator('.pbk-shell-topbar').boundingBox();
    assert.ok(autopilotBox.width >= 115 && autopilotBox.x >= topbarBox.x);
    assert.ok(autopilotBox.x + autopilotBox.width <= topbarBox.x + topbarBox.width);

    const queue = page.getByRole('region', { name: 'Admin approvals' });
    const approve = queue.getByRole('button', { name: 'Approve', exact: true });
    const decline = queue.getByRole('button', { name: 'Decline', exact: true });
    const dialog = page.getByRole('dialog', { name: 'Confirm admin decision' });
    await decline.click();
    await expect(dialog).toContainText(task.summary);
    await expect(dialog.getByRole('button', { name: 'Decline admin task' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(decline).toBeFocused();
    assert.deepEqual(decisions, []);
    await approve.click();
    await dialog.getByRole('button', { name: 'Approve admin task' }).click();
    await expect(queue.getByText('Approved', { exact: true })).toBeVisible();
    await expect(queue.getByRole('heading')).toBeFocused();
    assert.deepEqual(decisions, ['approved']);
    await expect(approve).toHaveCount(0);

    const diagnostics = page.getByText('System diagnostics', { exact: true });
    const diagnosticStatus = page.getByRole('status', { name: 'Diagnostic freshness' });
    await expect(page.getByRole('heading', { name: 'Agent tools' })).toBeHidden();
    assert.deepEqual(diagnosticReads, { release: 0, observability: 0, vector: 0 });
    const sections = page.getByRole('navigation', { name: 'Settings sections' });
    assert(await sections.evaluate((nav) => nav.scrollWidth <= nav.clientWidth + 1));
    await sections.getByRole('link', { name: 'Diagnostics', exact: true }).press('Enter');
    await expect(diagnostics.locator('..')).toBeFocused();
    await expect(page.getByRole('heading', { name: 'Agent tools' })).toBeVisible();
    await expect(diagnosticStatus).toContainText('Last checked');
    await expect(page.getByText('fixture-release-first', { exact: true })).toBeVisible();
    assert.deepEqual(diagnosticReads, { release: 1, observability: 1, vector: 1 });

    releaseRevision = 'fixture-release-second';
    vectorUnavailable = true;
    await refresh.click();
    await expect(page.getByText('fixture-release-second', { exact: true })).toBeVisible();
    await expect(diagnosticStatus).toContainText('Vector capacity unavailable');
    await expect(page.getByText('Last successful vector report', { exact: false })).toBeVisible();
    await expect(page.getByText('42', { exact: true })).toBeVisible();

    vectorUnavailable = false;
    await page.getByRole('button', { name: 'Refresh diagnostics' }).click();
    await expect(diagnosticStatus).toContainText('Last checked');
    await expect(diagnosticStatus).not.toContainText('unavailable');
    assert.deepEqual(diagnosticReads, { release: 3, observability: 3, vector: 3 });
    const marketWorker = page.locator('.pbk-settings-tool-card').filter({ hasText: 'Public market worker' });
    await expect(marketWorker).toContainText('Current readiness: Not reported by this bridge');
    await expect(marketWorker).toContainText('No saved E2B run reported');
    const viewReceipt = marketWorker.getByText('View receipt', { exact: true });
    const receiptHeading = marketWorker.getByRole('heading', { name: /Raleigh, NC/ });
    await expect(viewReceipt).toHaveCount(0);
    savedCloudFixture = true;
    await refresh.click();
    await expect(marketWorker).toContainText('Current readiness: Connected, execution unverified');
    await expect(marketWorker.locator(':scope > p > time')).toHaveAttribute('datetime', completedAt);
    await expect(marketWorker).toContainText('This does not verify current readiness.');
    await expect(receiptHeading).toBeHidden();
    await viewReceipt.press('Enter');
    await expect(receiptHeading).toBeVisible();
    for (const label of ['Exa: 1 successful call', 'E2B: 1 sandbox run', 'Cleanup confirmed', 'fixture-created', 'fixture-killed']) {
      await expect(marketWorker.getByText(label, { exact: true })).toBeVisible();
    }
    assert.deepEqual(passiveCloudRequests, []);
    await expect(page.getByRole('heading', { name: 'Vector capacity' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Production deploy readiness' })).toBeVisible();
    assert(
      await page
        .locator('.pbk-settings-surface')
        .evaluate((surface) => surface.scrollWidth <= surface.clientWidth + 1)
    );
    await viewReceipt.click();
    await expect(receiptHeading).toBeHidden();

    await page.reload();
    await expect(title).toBeVisible();
    await expect(passcode).toBeHidden();
    await expect(autopilot).toHaveValue('autopilot_full');
    await expect(queue.getByText('Approved', { exact: true })).toBeVisible();
    assert.equal(verifies, 1);
    assert.equal(saves.length, 3);
    assert.deepEqual(decisions, ['approved']);
    await diagnostics.click();
    await expect(marketWorker).toContainText('Current readiness: Connected, execution unverified');
    await expect(marketWorker.locator(':scope > p > time')).toHaveAttribute('datetime', completedAt);
    assert.deepEqual(passiveCloudRequests, []);
    if (process.env.PBK_SETTINGS_SCREENSHOTS === '1') {
      await expect(diagnosticStatus).toContainText('Last checked');
      await title.evaluate((heading) => heading.scrollIntoView({ block: 'start' }));
      await page.screenshot({ path: `.pbk-local/settings-${label}.png`, fullPage: true });
    }
    console.log(`settings-design-browser: ${label} passed`);
  } finally {
    await browser.close();
  }
}

try {
  await verify(chromium, { viewport: { width: 1440, height: 900 } }, 'desktop');
  await verify(webkit, devices['iPhone 13'], 'iphone');
  await verify(webkit, { ...devices['iPhone 13'], viewport: { width: 320, height: 740 } }, 'compact');
} finally {
  await new Promise((resolve) => server.httpServer.close(resolve));
}
