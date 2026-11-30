import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium, devices, expect, webkit } from '@playwright/test';
import { createServer, preview } from 'vite';

const built = process.env.PBK_FLEET_BUILT === '1';
const server = built
  ? await preview({ preview: { host: '127.0.0.1', port: 0 } })
  : await createServer({ server: { host: '127.0.0.1', port: 0 } });
if (!built) await server.listen();
const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
const lead = { id: 'qa-fleet-lead', name: 'Fixture seller', phone: '+12025550142' };
const agents = [
  {
    id: 'ava',
    name: 'Ava',
    role: 'Seller conversations',
    status: 'active',
    capabilities: ['voice'],
  },
  { id: 'rex', name: 'Rex', role: 'Operations', status: 'standby', capabilities: ['review'] },
  { id: 'max', name: 'Max', role: 'Contracts', status: 'active', capabilities: [] },
];
const failureAt = '2026-11-14T03:17:19.443Z';
const measurement = {
  ready: false,
  generatedAt: '2026-11-14T03:20:00Z',
  result: 'stable_agent_fleet_measurement_gaps',
  agents: [
    {
      id: 'ava',
      ready: false,
      measured: false,
      blockers: [
        'latency_p95_above_budget',
        'last_success_missing',
        'dataFreshness_not_ready',
        'fleetReadiness_not_ready',
      ],
      metrics: {
        lastSuccessAt: '',
        lastFailureAt: failureAt,
        latencyP95Ms: 6544,
        latencySamples: 7,
        maxLatencyP95Ms: 2500,
      },
      missingTools: [],
    },
  ],
};
const readyMeasurement = {
  ready: true,
  generatedAt: '2026-11-14T03:10:00Z',
  agents: [
    {
      ...measurement.agents[0],
      ready: true,
      measured: true,
      blockers: [],
      metrics: {
        lastSuccessAt: '2026-11-14T03:09:00Z',
        lastFailureAt: '',
        latencyP95Ms: 100,
        latencySamples: 7,
      },
    },
  ],
};

async function verify(engine, viewport, device = {}, theme = 'dark') {
  const browser = await engine.launch(
    engine === chromium && process.env.PBK_FLEET_CHROME === '1' ? { channel: 'chrome' } : {}
  );
  try {
    const page = await browser.newPage({ ...device, viewport });
    await page.addInitScript((initialTheme) => {
      localStorage.setItem('pbk:prefs:v1', JSON.stringify({ theme: initialTheme }));
      window.PBK = {
        openclaw: { getConfig: () => ({ endpoint: location.origin, apiKey: 'fixture-only' }) },
      };
    }, theme);
    const requests = [];
    let measurementMode = 'failure';
    let catalogMode = 'matched';
    let fixtureLeads = [lead];
    let callResult = { result: 'queued_for_approval', approval: { id: 'qa-call-approval' } };
    await page.route('**/*', (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname;
      if (built && req.isNavigationRequest() && path === '/fleet') {
        return route.fulfill({
          contentType: 'text/html',
          body: readFileSync('dist/index.shell.html', 'utf8'),
        });
      }
      if (req.method() === 'GET' && path === '/api/agents/measurement') {
        if (measurementMode === '401' || measurementMode === '403') {
          return route.fulfill({
            status: Number(measurementMode),
            json: { error: 'Measurement access denied' },
          });
        }
        if (measurementMode === 'newer-health') {
          return route.fulfill({ json: { ok: true, measurement: readyMeasurement } });
        }
        return route.fulfill({ status: 503, json: { ok: false, measurement } });
      }
      const fixture = {
        '/api/agents/registry': { source: 'postgres', registry: { agents } },
        '/api/agents/health': {
          measurement:
            measurementMode === 'newer-health'
              ? measurement
              : measurementMode === 'failure'
                ? undefined
                : readyMeasurement,
          agents: [
            {
              id: 'ava',
              ready: true,
              source: 'Fixture probe',
              latencyP95Ms: 150,
              lastSeen: new Date().toISOString(),
            },
            { id: 'rex', ready: false, missingTools: ['qa-review-tool'], source: 'Fixture probe' },
          ],
        },
        '/api/tooling/status': { agents: [] },
        '/api/agents/snn-status': {
          workers: [
            {
              agentId: 'ava',
              ready: true,
              lastActive: new Date().toISOString(),
              currentTask: 'findLead measurement failed',
            },
          ],
        },
        '/api/qa/audit/latest': { audits: [] },
        '/api/leads': { leads: fixtureLeads },
        '/state': { calls: [], leadImports: fixtureLeads },
      };
      if (fixture[path] && req.method() === 'GET')
        return route.fulfill({ json: { ok: true, ...fixture[path] } });
      if (req.method() === 'POST' && path === '/invoke') {
        const { toolName, params } = req.postDataJSON();
        requests.push({ action: toolName, params });
        if (toolName === 'discoverExternalTool') {
          assert.deepEqual(params, { query: 'public web research', includeComposio: true });
          if (catalogMode === 'bridge-failure') return route.fulfill({ status: 503, json: { error: 'Fixture research bridge unavailable' } });
          return route.fulfill({ json: { ok: true, result: {
            matches: [{ toolName: 'launchBrowserResearch', risk: 'readonly', source: 'pbk-local-tool-universe' }],
            composio: { source: 'composio', status: catalogMode, discoveryOnly: true,
              ...(catalogMode === 'matched' ? { checkedAt: '2026-11-19T12:00:00Z' } : {}),
              tools: catalogMode === 'matched' ? [{ slug: 'COMPOSIO_SEARCH_WEB', name: 'Public web research', version: '20261119_00', inputFields: ['query'], scope: 'public_web', runnable: false }] : [],
              note: 'Catalog metadata only; no account access or execution is established.',
            },
          } } });
        }
        const responses = {
          previewAgentDealContext: {
            result: 'agent_deal_context_preview',
            writeMode: 'read_only',
            summary: 'Fixture read-only preview',
            recommendedAction: 'review_lead',
          },
          pbk_test_skill: { result: 'Fixture skill test result' },
          telnyx_call: callResult,
        };
        return responses[toolName]
          ? route.fulfill({ json: { ok: true, result: responses[toolName] } })
          : route.fulfill({ status: 400, json: { error: 'Unexpected fixture invocation' } });
      }
      if (req.method() === 'POST' && path === '/api/agents/deploy') {
        requests.push({ action: 'deploy', params: req.postDataJSON() });
        return route.fulfill({ json: { ok: true, approvalId: 'qa-deploy-approval' } });
      }
      if (url.origin !== origin || /^\/(api\/|health$|events$)/.test(path))
        return route.fulfill({ json: { ok: true } });
      return route.continue();
    });

    await page.goto(`${origin}/fleet`, {
      waitUntil: 'domcontentloaded',
    });
    await expect(page.getByRole('heading', { name: 'Agent Fleet', exact: true })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const roster = page.getByRole('region', { name: 'Agent roster' });
    const filters = page.getByRole('group', { name: 'Filter agents by readiness' });
    const actionFilter = filters.getByRole('button', { name: /^Action needed/ });
    await expect(actionFilter.locator('strong')).toHaveText('2');
    await actionFilter.click();
    await expect(actionFilter).toHaveAttribute('aria-pressed', 'true');
    await expect(roster.getByRole('button', { name: 'Inspect Max', exact: true })).toHaveCount(0);
    await filters.getByRole('button', { name: /^Evidence gaps/ }).click();
    await expect(roster.getByRole('button', { name: 'Inspect Max', exact: true })).toBeVisible();
    await expect(roster.getByRole('button', { name: 'Inspect Ava', exact: true })).toHaveCount(0);
    await filters.getByRole('button', { name: /^Verified/ }).click();
    await expect(roster.getByRole('status')).toContainText('No agents match this readiness filter.');
    await filters.getByRole('button', { name: /^All agents/ }).click();
    assert.equal(requests.length, 0, 'Readiness filters never invoke a bridge tool');
    assert.equal(await filters.evaluate((element) => element.scrollWidth <= element.clientWidth), true);
    if (process.env.PBK_FLEET_SCREENSHOTS === '1') {
      await page.getByRole('region', { name: 'Fleet readiness' }).screenshot({
        path: `output/playwright/fleet-readiness-${engine.name()}-${viewport.width}-${theme}.png`,
      });
    }
    await expect(roster.getByRole('button', { name: 'Inspect Ava', exact: true })).toContainText(
      'Latency over budget'
    );
    await expect(roster.getByRole('button', { name: 'Inspect Rex', exact: true })).toContainText(
      'Tools missing'
    );
    await expect(roster.getByText('Readiness data unavailable', { exact: true })).toBeVisible();
    await expect(roster.getByText('Readiness verified', { exact: true })).toHaveCount(0);
    const detail = page.getByRole('region', { name: 'Selected agent' });
    await roster.getByRole('button', { name: 'Inspect Rex', exact: true }).click();
    await expect(detail.getByRole('heading', { name: 'Rex', exact: true })).toBeInViewport();
    await expect(detail.getByRole('button', { name: 'Request call' })).toBeDisabled();
    await detail.getByText('Health evidence', { exact: true }).click();
    await expect(detail.getByText('qa-review-tool', { exact: true })).toBeVisible();
    await detail.getByText('Health evidence', { exact: true }).click();

    await roster.getByRole('button', { name: 'Inspect Max', exact: true }).click();
    await detail.getByText('Health evidence', { exact: true }).click();
    await expect(detail.getByText('tools unknown', { exact: true })).toBeVisible();
    await detail.getByText('Health evidence', { exact: true }).click();

    await roster.getByRole('button', { name: 'Inspect Ava', exact: true }).click();
    await expect(detail.getByRole('heading', { name: 'Ava', exact: true })).toBeInViewport();
    await detail.getByText('Health evidence', { exact: true }).click();
    const evidence = detail.locator('.pbk-fleet-health-evidence');
    await expect(evidence.getByText('No live record yet', { exact: true })).toBeVisible();
    await expect(evidence.locator(`strong[title="${failureAt}"]`)).toBeVisible();
    await expect(evidence.getByText('6.5s p95', { exact: true })).toBeVisible();
    await expect(
      evidence.getByText('Latency: 7 samples; 2.5s budget', { exact: true })
    ).toBeVisible();
    await expect(evidence.getByText('Latency over budget', { exact: true })).toBeVisible();
    await expect(evidence).toContainText('Review the latency samples and budget');
    await expect(evidence).toContainText('No verified successful run is recorded.');
    await expect(evidence).toContainText('Fresh saved lead or call evidence is missing.');
    await expect(evidence).toContainText('The shared lead context has not passed its readiness checks.');
    await expect(evidence.getByText('Tools and health clear', { exact: true })).toHaveCount(0);
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      true
    );
    if (process.env.PBK_FLEET_SCREENSHOTS === '1') {
      await evidence.screenshot({
        path: `output/playwright/fleet-evidence-${engine.name()}-${viewport.width}.png`,
      });
    }
    if (viewport.width < 720) {
      const lastSource = evidence.locator('.pbk-agent-health-source').last();
      const scrolled = await lastSource.evaluate((element) => {
        const scrollable = [];
        for (let parent = element.parentElement; parent; parent = parent.parentElement) {
          if (
            parent === document.scrollingElement ||
            /auto|scroll/.test(getComputedStyle(parent).overflowY)
          ) {
            scrollable.push({ element: parent, before: parent.scrollTop });
          }
        }
        element.scrollIntoView({ block: 'center', behavior: 'instant' });
        return scrollable.some(({ element: parent, before }) => parent.scrollTop > before);
      });
      assert.equal(scrolled, true, 'Evidence must move through a user-scrollable container.');
      await expect
        .poll(async () =>
          evidence.locator('p').evaluateAll((paragraphs) => {
            const navTop = document
              .querySelector('.pbk-mobile-shell-nav')
              .getBoundingClientRect().top;
            return paragraphs.every((paragraph) => {
              const rect = paragraph.getBoundingClientRect();
              const hit = document.elementFromPoint(
                rect.x + rect.width / 2,
                rect.y + rect.height / 2
              );
              return rect.top >= 0 && rect.bottom <= navTop - 8 && paragraph.contains(hit);
            });
          })
        )
        .toBe(true);
      console.log(
        `Evidence blockers and final source reachable above mobile nav: ${engine.name()} ${viewport.width}px`
      );
      if (process.env.PBK_FLEET_SCREENSHOTS === '1') {
        await page.screenshot({
          path: `output/playwright/fleet-evidence-${engine.name()}-${viewport.width}-scrolled.png`,
        });
      }
    }
    await detail.getByText('Health evidence', { exact: true }).click();
    await expect(detail.getByRole('link', { name: 'Open Ava Chat' })).toHaveAttribute(
      'href',
      '/ava-chat?leadId=qa-fleet-lead'
    );
    const workflow = detail.getByRole('region', { name: 'Deal context preview' });
    await expect(workflow.getByRole('heading', { level: 4 })).toHaveText([
      'Select a lead',
      'Review the deal',
      'Request approval',
    ]);
    if (process.env.PBK_FLEET_SCREENSHOTS === '1') {
      await workflow.screenshot({
        path: `output/playwright/fleet-workflow-${engine.name()}-${viewport.width}.png`,
      });
    }
    await detail.getByRole('button', { name: 'Preview Ava' }).click();
    await expect(detail.getByText('Fixture read-only preview')).toBeVisible();
    await expect(detail.getByText('0% confidence', { exact: true })).toHaveCount(0);
    assert.equal(requests[0].params.leadId, lead.id);
    assert.equal(requests[0].params.agentId, 'ava');
    if (process.env.PBK_FLEET_SCREENSHOTS === '1') {
      await page.screenshot({
        path: `.pbk-local/agent-fleet-${engine.name()}-${viewport.width}.png`,
      });
    }

    await detail.getByRole('button', { name: 'Request call', exact: true }).click();
    await expect(workflow.getByText('Call queued for approval.', { exact: false })).toBeVisible();
    assert.equal(requests[1].params.forceApproval, true);
    assert.equal(requests[1].params.requestApproval, true);
    const skill = detail.locator('.fleet-skill-card').filter({ hasText: 'Tactical Empathy' });
    await skill.getByRole('button', { name: 'Test on lead' }).click();
    await skill
      .getByRole('textbox', { name: 'Test scenario' })
      .fill('Fixture seller asks for time.');
    await skill.getByRole('button', { name: 'Run test', exact: true }).click();
    await expect(skill.getByText('Fixture skill test result')).toBeVisible();
    await detail.getByRole('button', { name: 'Request deployment', exact: true }).click();
    await expect(detail.getByText('Deployment approval queued for Ava.')).toBeVisible();
    assert.equal(requests[3].params.agentId, 'ava');
    assert.equal(requests[3].params.requestApproval, true);
    assert.deepEqual(
      requests.map(({ action }) => action),
      ['previewAgentDealContext', 'telnyx_call', 'pbk_test_skill', 'deploy']
    );
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      true
    );
    console.log(
      `Agent roster, health evidence, manual runs and approval requests: ${engine.name()} ${viewport.width}px`
    );
    const research = detail.locator('.pbk-agent-research');
    await expect(research).not.toHaveAttribute('open');
    await research.getByText('Research tools', { exact: true }).click();
    assert.equal(requests.length, 4, 'Opening research inspection does not invoke or save');
    assert.ok(await research.getByRole('button', { name: 'Find research tools', exact: true }).evaluate(button => Number.parseFloat(getComputedStyle(button).borderTopWidth) > 0), 'Explicit discovery must have the existing PBK button affordance');
    await research.getByRole('button', { name: 'Find research tools', exact: true }).click();
    await expect(research.getByText('Catalog matched', { exact: true })).toBeVisible();
    await expect(research.locator('time')).toHaveAttribute('datetime', '2026-11-19T12:00:00Z');
    await research.getByText('Preview public web research', { exact: true }).click();
    await expect(research.getByText('COMPOSIO_SEARCH_WEB', { exact: true })).toBeVisible();
    assert.equal(requests.length, 5, 'Tool preview is local and read-only');
    await expect(research.getByRole('button')).toHaveCount(1);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    if (process.env.PBK_FLEET_SCREENSHOTS === '1' && viewport.width > 720) {
      await expect(page.locator('.ui-toast-stack')).toHaveCount(0, { timeout: 10000 });
      await research.screenshot({ path: 'output/playwright/fleet-research-desktop.png' });
    }
    catalogMode = 'bridge-failure';
    await research.getByRole('button', { name: 'Find research tools', exact: true }).click();
    await expect(research.locator('.pbk-agent-research-warning')).toContainText(/fail|unavailable/i);
    await expect(research.getByText('Catalog matched', { exact: true })).toBeVisible();
    await expect(research.locator('time')).toHaveAttribute('datetime', '2026-11-19T12:00:00Z');
    assert.equal(requests.length, 6);
    await roster.getByRole('button', { name: 'Inspect Rex', exact: true }).click();
    await research.getByText('Research tools', { exact: true }).click();
    await expect(research.getByText('Not inspected', { exact: true })).toBeVisible();
    await expect(research.locator('time')).toHaveCount(0);
    assert.equal(requests.length, 6, 'Changing agent clears old inspection without invoking');
    await roster.getByRole('button', { name: 'Inspect Ava', exact: true }).click();
    await research.getByText('Research tools', { exact: true }).click();
    catalogMode = 'not_configured';
    await research.getByRole('button', { name: 'Find research tools', exact: true }).click();
    await expect(research.getByText('Not configured', { exact: true })).toBeVisible();
    await expect(research.getByText('Never checked', { exact: true })).toBeVisible();
    await expect(research.getByText('Preview public web research', { exact: true })).toHaveCount(0);
    await expect(research.getByRole('button')).toHaveCount(1);
    console.log(`Explicit research inspection, retained metadata, identity isolation and honest setup: ${engine.name()} ${viewport.width}px`);
    measurementMode = 'newer-health';
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(roster.getByRole('button', { name: 'Inspect Ava', exact: true })).toContainText(
      'Latency over budget'
    );
    await detail.getByText('Health evidence', { exact: true }).click();
    await expect(evidence).toContainText('GET /api/agents/health (measurement)');
    await expect(evidence.locator(`span[title="${measurement.generatedAt}"]`)).toBeVisible();
    await expect(evidence.locator(`strong[title="${failureAt}"]`)).toBeVisible();
    await expect(roster.getByText('Readiness verified', { exact: true })).toHaveCount(0);
    for (const status of ['401', '403']) {
      measurementMode = status;
      await page.reload({ waitUntil: 'domcontentloaded' });
      const warning = page.getByRole('alert').filter({ hasText: 'Measurement request failed' });
      await expect(warning).toBeVisible();
      await expect(warning).toContainText('readiness is unverified');
      await expect(roster.getByRole('button', { name: 'Inspect Ava', exact: true })).toContainText(
        'Readiness data unavailable'
      );
      await expect(roster.getByText('Readiness verified', { exact: true })).toHaveCount(0);
      await detail.getByText('Health evidence', { exact: true }).click();
      await expect(evidence).toContainText('Measurement evidence unavailable');
      await expect(evidence.getByText('Readiness data unavailable', { exact: true })).toBeVisible();
      if (process.env.PBK_FLEET_SCREENSHOTS === '1' && status === '401') {
        await warning.scrollIntoViewIfNeeded();
        await page.screenshot({
          path: `output/playwright/fleet-auth-warning-${engine.name()}-${viewport.width}.png`,
        });
      }
    }
    console.log(
      `Newer snapshot provenance and visible 401/403 fail-closed warnings: ${engine.name()} ${viewport.width}px`
    );

    callResult = { status: 'approval_failed' };
    await workflow.getByRole('button', { name: 'Request call', exact: true }).click();
    const unconfirmed = workflow.getByText('Could not confirm the request was queued.', {
      exact: false,
    });
    await expect(unconfirmed).toBeVisible();
    await expect(workflow.getByText('Call queued for approval.', { exact: false })).toHaveCount(0);
    await roster.getByRole('button', { name: 'Inspect Rex', exact: true }).click();
    await expect(unconfirmed).toHaveCount(0);
    await roster.getByRole('button', { name: 'Inspect Ava', exact: true }).click();
    await expect(unconfirmed).toBeVisible();

    callResult = { ok: false, error: 'Fixture call request failed' };
    await workflow.getByRole('button', { name: 'Request call', exact: true }).click();
    await expect(page.getByText('Call request failed', { exact: true })).toBeVisible();
    await expect(unconfirmed).toBeVisible();

    const countBeforeHandoff = requests.length;
    await workflow.getByRole('link', { name: 'Open Inbox approvals' }).click();
    await expect(page).toHaveURL(/\/inbox#inbox-approvals$/);
    await expect(page.getByRole('region', { name: 'Needs your review' })).toBeFocused();

    fixtureLeads = [];
    await page.goto(`${origin}/fleet`, { waitUntil: 'domcontentloaded' });
    await expect(workflow.getByText('No CRM leads are loaded.', { exact: false })).toBeVisible();
    await expect(workflow.getByRole('button', { name: 'Preview Ava' })).toBeDisabled();
    await expect(workflow.getByRole('button', { name: 'Request call' })).toBeDisabled();
    await expect(workflow.getByRole('link', { name: 'Open general Ava Chat' })).toHaveAttribute(
      'href',
      '/ava-chat'
    );
    assert.equal(requests.length, countBeforeHandoff, 'Navigation and empty context do not invoke tools');
  } finally {
    await browser.close();
  }
}

try {
  await verify(chromium, { width: 1440, height: 900 });
  await verify(webkit, { width: 390, height: 844 }, devices['iPhone 13']);
  await verify(chromium, { width: 320, height: 844 }, {}, 'light');
} finally {
  if (built) await new Promise((resolve) => server.httpServer.close(resolve));
  else await server.close();
}
