import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

const stateDir = await mkdtemp(join(tmpdir(), 'pbk-approval-qa-'));
const deniedLeadId = 'qa-denied-contact';
const deniedPhone = '+12025550109';
const consentedPhone = '+12025550108';
const consentedLeadId = 'qa-verified-contact';
await writeFile(join(stateDir, 'openclaw-state.json'), JSON.stringify({
  leadImports: [{
    id: deniedLeadId,
    leadId: deniedLeadId,
    seller: { name: 'Fictional seller', phone: deniedPhone, email: 'unapproved@example.invalid' },
    compliance: { dncStatus: 'clear', tcpaConsent: 'denied' },
  }, {
    id: consentedLeadId,
    leadId: consentedLeadId,
    seller: { name: 'Fictional seller', phone: consentedPhone },
    compliance: { dncStatus: 'clear', tcpaConsent: 'yes' },
  }],
}));
let providerRequests = 0;
let phoneProviderAttempts = 0;
const slackUpdates = [];
const provider = createServer(async (req, res) => {
  assert.equal(req.method, 'POST');
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const payload = JSON.parse(Buffer.concat(chunks));
  if (req.url === '/fixture/slack-update') {
    slackUpdates.push(payload);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"ok":true}');
    return;
  }
  providerRequests++;
  await delay(200);
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify(payload.name === 'Fixture missing provider receipt' ? {} : { id: 'fixture-campaign' }));
});
await new Promise((resolve) => provider.listen(0, '127.0.0.1', resolve));
const providerUrl = `http://127.0.0.1:${provider.address().port}`;
const portProbe = createServer();
await new Promise((resolve) => portProbe.listen(0, '127.0.0.1', resolve));
const port = portProbe.address().port;
await new Promise((resolve) => portProbe.close(resolve));

// No inherited provider config, Windows user hydration, or external fetches.
const guard = `
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
const execFileSync = childProcess.execFileSync;
childProcess.execFileSync = (file, ...args) => file === 'powershell.exe'
  ? '{}' : execFileSync(file, ...args);
syncBuiltinESMExports();
const realDate = Date;
let clockOffset = 0;
const fixtureNow = () => realDate.now() + clockOffset;
globalThis.Date = new Proxy(realDate, {
  construct: (target, args, newTarget) => Reflect.construct(target, args.length ? args : [fixtureNow()], newTarget),
  apply: () => new realDate(fixtureNow()).toString(),
  get: (target, key) => key === 'now' ? fixtureNow : Reflect.get(target, key),
});
process.on('message', (timestamp) => {
  clockOffset = timestamp - realDate.now();
  process.send('clock-updated');
});
const realFetch = globalThis.fetch;
globalThis.fetch = (target, options) => {
  const url = new URL(String(target));
  if (url.href === 'https://slack.com/api/chat.update') {
    return realFetch(${JSON.stringify(providerUrl + '/fixture/slack-update')}, options);
  }
  if (url.hostname === 'api.telnyx.com') process.send('phone-provider-attempt');
  if (url.origin !== ${JSON.stringify(providerUrl)}) {
    throw new Error('Non-fixture HTTP is disabled in approval QA');
  }
  return realFetch(target, options);
};
`;
const apiKey = 'isolated-approval-smoke-key';
const slackSigningKey = 'isolated-approval-slack-signature';
const child = spawn(process.execPath, [
  '--import', `data:text/javascript,${encodeURIComponent(guard)}`,
  './scripts/openclaw-local-server.mjs',
], {
  env: {
    SystemRoot: process.env.SystemRoot,
    PATH: process.env.PATH,
    TEMP: process.env.TEMP,
    PBK_OPENCLAW_STATE_DIR: stateDir,
    PBK_OPENCLAW_PORT: String(port),
    PBK_BRIDGE_API_KEY: apiKey,
    PBK_INSTANTLY_API_KEY: 'fake',
    PBK_INSTANTLY_BASE_URL: providerUrl,
    PBK_TELNYX_API_KEY: 'fixture',
    PBK_TELNYX_FROM_NUMBER: '+12025550100',
    PBK_TELNYX_CONNECTION_ID: 'fixture-connection',
    PBK_SLACK_BOT_TOKEN: 'fixture',
    PBK_SLACK_SIGNING_SECRET: slackSigningKey,
    PBK_CAMPAIGN_WORKER_ENABLED: 'true',
  },
  stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
});
const closed = once(child, 'close');
child.on('message', (message) => {
  if (message === 'phone-provider-attempt') phoneProviderAttempts++;
});
let stderr = '';
child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-3000); });
const origin = `http://127.0.0.1:${port}`;
async function request(path, method = 'GET', body) {
  const res = await fetch(origin + path, {
    method,
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(12_000),
  });
  return { status: res.status, ...(await res.json()) };
}

async function createDraft(schedule = {}, id = `campaign-draft-${randomUUID()}`, overrides = {}) {
  const response = await request('/api/campaigns', 'POST', {
    id,
    name: 'Fixture draft',
    selectedLeads: [{ leadId: id, leadName: 'Fixture seller', email: 'qa@example.invalid' }],
    schedule,
    ...overrides,
  });
  assert.equal(response.ok, true);
  assert.equal(response.campaign.id, id);
  assert.equal(response.leads.length, 1);
  return response;
}

function decide(id) {
  return request(`/api/approvals/${id}/approve`, 'POST', { actor: 'QA operator' });
}

function runDue(options) {
  return request('/api/campaigns/run-due', 'POST', options);
}

try {
  const startupDeadline = Date.now() + 30_000;
  for (;;) {
    if (await fetch(origin + '/health', { signal: AbortSignal.timeout(2_000) })
      .then((res) => res.ok).catch(() => false)) break;
    assert(child.exitCode === null && Date.now() < startupDeadline,
      `Fixture bridge did not start (exit code: ${child.exitCode}): ${stderr}`);
    await delay(100);
  }
  const approvalId = 'qa-campaign-approval';
  const approvalPath = `/api/approvals/${approvalId}`;
  assert.equal((await request('/api/approvals', 'POST', {
    id: approvalId, type: 'campaign', leadName: 'QA Lead',
    metadata: { campaignChannel: 'email', selectedLeads: [{ leadId: 'fixture', leadName: 'QA Lead', email: 'qa@example.invalid' }] },
  })).ok, true);
  const first = request(approvalPath, 'PUT', { status: 'approved', actor: 'QA web' });
  for (let attempt = 0; providerRequests === 0; attempt++) {
    assert(attempt < 150, 'Approved campaign did not reach the fixture provider');
    await delay(20);
  }
  const concurrent = await Promise.all([
    first,
    request(`${approvalPath}/approve`, 'POST', { actor: 'QA second surface' }),
    request(`${approvalPath}/decline`, 'POST', { actor: 'QA stale decline' }),
    request('/api/campaigns/execute-approved', 'POST', { approvalId, actor: 'QA worker' }),
  ]);
  assert.equal(concurrent[0].approval.status, 'approved');
  assert.equal(concurrent[1].replayed, true);
  assert.equal(concurrent[2].status, 409);
  assert.equal(concurrent[2].approval.status, 'approved');
  assert.equal(concurrent[3].ok, true);
  assert.equal(providerRequests, 1, 'Bridge and worker must share one dispatch per approval');
  const state = await request('/state');
  assert.equal(state.approvals.find((item) => item.id === approvalId)?.status, 'approved');

  const slackBody = JSON.stringify({
    actions: [{ action_id: 'pbk_approval_modify', value: approvalId }],
    user: { username: 'fixture-slack-user' },
    channel: { id: 'fixture-channel' },
    message: { ts: '1.0' },
  });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac('sha256', slackSigningKey)
    .update(`v0:${timestamp}:${slackBody}`).digest('hex');
  const slack = await fetch(origin + '/api/slack/interactions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Slack-Request-Timestamp': timestamp,
      'X-Slack-Signature': `v0=${signature}`,
    },
    body: slackBody,
  });
  assert.equal(slack.status, 200);
  for (let attempt = 0; slackUpdates.length === 0; attempt++) {
    assert(attempt < 150, 'Slack fixture never received the canonical decision');
    await delay(20);
  }
  assert.match(slackUpdates[0].text, /^PBK approval approved:/);
  const reconciled = await request('/state');
  assert.equal(reconciled.approvals.find((item) => item.id === approvalId)?.status, 'approved');

  const nextPath = '/api/approvals/qa-contract';
  assert.equal((await request('/api/approvals', 'POST', { id: 'qa-contract', type: 'contract' })).ok, true);
  assert.equal((await request(nextPath, 'PUT', { status: 'needs-revision' })).approval.status, 'needs_revision');
  assert.equal((await request(nextPath, 'PUT', { status: 'approved' })).status, 409);
  assert.equal(providerRequests, 1);
  console.log('Approval concurrency: one provider request, replay and conflict handled, stale Slack Modify reconciled.');

  await test('A reserved draft ID returns the original campaign and leads on create replay', async () => {
    const { campaign, leads } = await createDraft();
    const replay = await request('/api/campaigns', 'POST', {
      id: campaign.id,
      name: 'Stale retry name',
      selectedLeads: [{ leadId: 'stale', email: 'stale@example.invalid' }],
    });
    assert.equal(replay.ok, true);
    assert.deepEqual(replay.campaign, campaign);
    assert.deepEqual(replay.leads, leads);
  });

  await test('Start request replays preserve one active campaign and its leads', async () => {
    const before = providerRequests;
    const { campaign, leads } = await createDraft();
    const path = `/api/campaigns/${campaign.id}`;
    const [original, concurrentReplay] = await Promise.all([
      request(`${path}/approval`, 'POST', { requestedAction: 'start_campaign' }),
      request(`${path}/actions`, 'POST', { action: 'start' }),
    ]);
    assert.equal(original.ok, true);
    assert.equal(concurrentReplay.ok, true);
    assert.equal(concurrentReplay.approval.id, original.approval.id, 'Concurrent Start aliases must share one approval');
    const { campaignResult } = await decide(original.approval.id);
    assert.equal(campaignResult.result, 'live');
    assert.deepEqual(campaignResult.execution.steps.map((step) => step.channel), ['email']);
    const replay = await request('/api/campaigns', 'POST', {
      id: campaign.id,
      name: 'Stale retry name',
      selectedLeads: [{ leadId: 'stale', email: 'stale@example.invalid' }],
    });
    assert.equal(replay.ok, true);
    assert.equal(replay.campaign.name, campaign.name);
    assert.equal(replay.campaign.status, 'active');
    assert.equal(replay.campaign.approvalId, original.approval.id);
    assert.deepEqual(replay.leads.map((lead) => lead.id), leads.map((lead) => lead.id));
    const restarted = await request(`${path}/approval`, 'POST', { requestedAction: 'start_campaign' });
    assert.equal(restarted.ok, true);
    assert.equal(restarted.campaign.status, 'active');
    const current = await request('/state');
    assert.equal(current.approvals.filter((item) => item.metadata?.campaignId === campaign.id).length, 1);
    assert.equal(providerRequests - before, 1);

    for (const [action, status] of [['pause', 'paused'], ['resume', 'active']]) {
      const lifecycle = await request(`${path}/actions`, 'POST', { action });
      assert.notEqual(lifecycle.approval.id, original.approval.id);
      const approved = await decide(lifecycle.approval.id);
      assert.equal(approved.campaignResult.campaign.status, status);
    }
    assert.equal(providerRequests - before, 1, 'Pause and resume must not create another provider campaign');
  });

  await test('Two approved cards for the same campaign share one provider dispatch', async () => {
    const before = providerRequests;
    const { campaign, leads } = await createDraft();
    const approvals = await Promise.all(['first', 'second'].map((suffix) => request('/api/approvals', 'POST', {
      id: `${campaign.id}-${suffix}`,
      type: 'campaign',
      approvalAction: 'start_campaign',
      leadName: campaign.name,
      metadata: { campaignId: campaign.id, campaignChannel: 'email', selectedLeads: leads },
    })));
    const results = await Promise.all(approvals.map(({ approval }) => decide(approval.id)));
    assert.deepEqual(results.map(({ campaignResult }) => campaignResult.ok), [true, true]);
    assert.equal(providerRequests - before, 1, 'Different approval IDs must not start the same campaign twice');
    assert.equal(new Set(results.map(({ campaignResult }) => campaignResult.execution.id)).size, 1);
  });

  await test('A scheduled approval waits for its timestamp and a write-enabled due run', async () => {
    const before = providerRequests;
    const firstSendAt = new Date(Date.now() + 86_400_000).toISOString();
    const { campaign } = await createDraft({ firstSendAt });
    const { approval } = await request(`/api/campaigns/${campaign.id}/approval`, 'POST', {});
    const decision = await decide(approval.id);
    assert.equal(decision.approval.status, 'approved');
    assert.equal(decision.campaignResult.result, 'scheduled');
    const execute = () => request('/api/campaigns/execute-approved', 'POST', { approvalId: approval.id });
    assert.equal((await execute()).result, 'scheduled');
    const replay = await request(`/api/campaigns/${campaign.id}/approval`, 'POST', {});
    assert.equal(replay.result, 'scheduled');
    assert.equal(replay.approval.id, approval.id);
    await runDue({ dryRun: false, confirmProviderWrites: true });
    assert.equal(providerRequests, before, 'No route may dispatch before the scheduled time');

    const action = (name) => request(`/api/campaigns/${campaign.id}/actions`, 'POST', { action: name });
    const cancel = await action('cancel');
    assert.equal(cancel.approval.status, 'pending');
    const advanced = once(child, 'message');
    child.send(Date.parse(firstSendAt));
    assert.equal((await advanced)[0], 'clock-updated');
    await runDue({ dryRun: false, confirmProviderWrites: true });
    assert.equal((await execute()).result, 'campaign_start_blocked');
    assert.equal(providerRequests, before, 'A pending cancel must block the scheduled start');
    const denied = await request(`/api/approvals/${cancel.approval.id}/decline`, 'POST', {});
    assert.equal(denied.approval.status, 'rejected');
    const restored = await request(`/api/campaigns/${campaign.id}`);
    assert.equal(restored.campaign.status, 'pending');
    assert.equal(restored.campaign.approvalStatus, 'approved');
    assert.equal(restored.campaign.approvalId, approval.id);
    assert.equal(restored.campaign.schedule.firstSendAt, firstSendAt);

    await runDue({ dryRun: true, confirmProviderWrites: true });
    await runDue({ dryRun: false });
    assert.equal(providerRequests, before, 'Dry-run and unconfirmed workers must not dispatch a due campaign');

    const pause = await action('pause');
    assert.equal((await decide(pause.approval.id)).campaignResult.campaign.status, 'paused');
    assert.equal((await execute()).result, 'campaign_start_blocked');
    assert.equal((await action('start')).result, 'campaign_start_blocked');
    await runDue({ dryRun: false, confirmProviderWrites: true });
    assert.equal(providerRequests, before, 'A paused campaign must not dispatch even when its start is due');

    const resume = await action('resume');
    assert.equal((await decide(resume.approval.id)).campaignResult.campaign.status, 'active');

    const runs = await Promise.all([
      runDue({ dryRun: false, confirmProviderWrites: true }),
      runDue({ dryRun: false, confirmProviderWrites: true }),
    ]);
    assert(runs.every((run) => run.ok));
    const current = await request(`/api/campaigns/${campaign.id}`);
    assert.equal(current.campaign.status, 'active');
    assert.equal((await execute()).ok, true);
    assert.equal(providerRequests - before, 1, 'Overlapping due runs and approval replays must dispatch once');
  });

  await test('Replaying an approved resume cannot restore a cancelled scheduled start', async () => {
    const before = providerRequests;
    const firstSendAt = new Date(Date.now() + 172_800_000).toISOString();
    const { campaign } = await createDraft({ firstSendAt });
    const path = `/api/campaigns/${campaign.id}`;
    const action = (name) => request(`${path}/actions`, 'POST', { action: name });
    const start = await action('start');
    assert.equal((await decide(start.approval.id)).campaignResult.result, 'scheduled');
    for (const name of ['pause', 'resume', 'cancel']) {
      const { approval } = await action(name);
      assert.equal((await decide(approval.id)).campaignResult.ok, true);
      if (name === 'resume') campaign.resumeApprovalId = approval.id;
    }
    const replay = await request('/api/campaigns/execute-approved', 'POST', { approvalId: campaign.resumeApprovalId });
    assert.equal(replay.ok, false);
    assert.equal((await request(path)).campaign.status, 'cancelled');
    const advanced = once(child, 'message');
    child.send(Date.parse(firstSendAt));
    await advanced;
    await runDue({ dryRun: false, confirmProviderWrites: true });
    assert.equal(providerRequests, before);
  });

  await test('A timezone-less legacy schedule cannot silently dispatch', async () => {
    const before = providerRequests;
    const firstSendAt = '2099-01-01T09:00';
    const { campaign } = await createDraft({ firstSendAt });
    const { approval } = await request(`/api/campaigns/${campaign.id}/approval`, 'POST', {});
    const decision = await decide(approval.id);
    assert.equal(decision.campaignResult.result, 'campaign_schedule_invalid');
    assert.equal((await request('/api/campaigns/execute-approved', 'POST', { approvalId: approval.id })).result, 'campaign_schedule_invalid');
    await runDue({ dryRun: false, confirmProviderWrites: true });
    assert.equal(providerRequests, before);
  });

  await test('Direct terminal PATCH revokes a retained resume approval before a due run', async () => {
    const before = providerRequests;
    const firstSendAt = new Date(Date.now() + 259_200_000).toISOString();
    const { campaign } = await createDraft({ firstSendAt });
    const path = `/api/campaigns/${campaign.id}`;
    const action = (name) => request(`${path}/actions`, 'POST', { action: name });
    const start = await action('start');
    assert.equal((await decide(start.approval.id)).campaignResult.result, 'scheduled');
    const pause = await action('pause');
    assert.equal((await decide(pause.approval.id)).campaignResult.campaign.status, 'paused');
    const resume = await action('resume');
    assert.equal((await decide(resume.approval.id)).campaignResult.campaign.status, 'active');
    const cancelled = await request(path, 'PATCH', { status: 'cancelled' });
    assert.equal(cancelled.campaign.approvalId, resume.approval.id);
    const replay = await request('/api/campaigns/execute-approved', 'POST', { approvalId: resume.approval.id });
    assert.equal(replay.result, 'campaign_action_stale');
    const advanced = once(child, 'message');
    child.send(Date.parse(firstSendAt));
    await advanced;
    await runDue({ dryRun: false, confirmProviderWrites: true });
    assert.equal((await request(path)).campaign.status, 'cancelled');
    assert.equal(providerRequests, before);
  });

  await test('Launch and worker honor a single approved SMS or call channel for a lead with email', async () => {
    const before = providerRequests;
    const clockUpdated = once(child, 'message');
    child.send(Date.parse('2027-05-05T17:00:00Z'));
    await clockUpdated;

    for (const [index, channel] of ['sms', 'call'].entries()) {
      const id = `campaign-draft-${randomUUID()}`;
      const { campaign } = await createDraft({ dailyCap: 1 }, id, {
        channel,
        selectedLeads: [{
          leadId: id,
          leadName: 'Fictional seller',
          email: `channel-${index}@example.invalid`,
          phone: `+1202555010${index + 1}`,
        }],
        sequence: { steps: [{ channel: 'email' }] },
      });
      const path = `/api/campaigns/${campaign.id}`;
      const { approval } = await request(`${path}/approval`, 'POST', {});
      assert.equal(approval.metadata.campaignChannel, channel);
      const premature = await request('/api/campaigns/execute-approved', 'POST', { approvalId: approval.id });
      assert.equal(premature.result, 'queued_for_approval');

      const { campaignResult } = await decide(approval.id);
      assert.equal(providerRequests, before, 'Phone launch must never enroll email leads in Instantly');
      assert.equal(campaignResult.result, 'queued_for_worker');
      assert.deepEqual(campaignResult.execution.steps.map((step) => step.channel), [channel]);
      assert.equal(campaignResult.execution.providerCampaignId, '');
      const replay = await request('/api/campaigns/execute-approved', 'POST', { approvalId: approval.id });
      assert.equal(replay.replayed, true);
      assert.equal(replay.execution.id, campaignResult.execution.id);

      const dryRun = await runDue({ dryRun: true });
      assert(dryRun.run.processed.some((step) => step.campaignId === id && step.dryRun));
      const { events } = await request(path);
      assert.deepEqual(events.filter((event) => event.eventType === 'dry_run_due').map((event) => event.channel), [channel]);

      await request(path, 'PATCH', { channel: 'email' });
      const mismatched = await runDue({ dryRun: false, confirmProviderWrites: true });
      assert(mismatched.run.skipped.some((step) => step.campaignId === id && step.result === 'campaign_channel_not_approved'));
      assert.equal(providerRequests, before);
      await request(path, 'PATCH', { status: 'paused' });
    }
  });

  await test('An approved phone campaign cannot contact a saved lead with denied consent', async () => {
    const before = phoneProviderAttempts;
    const id = `campaign-draft-${randomUUID()}`;
    const { campaign } = await createDraft({}, id, {
      channel: 'sms',
      selectedLeads: [{ leadId: deniedLeadId, leadName: 'Fictional seller', phone: deniedPhone }],
    });
    const path = `/api/campaigns/${campaign.id}`;
    const { approval } = await request(`${path}/approval`, 'POST', {});
    assert.equal((await decide(approval.id)).campaignResult.result, 'queued_for_worker');
    const { run } = await runDue({ dryRun: false, confirmProviderWrites: true });
    assert(run.processed.some((step) => step.campaignId === id && step.result === 'campaign_contact_unverified'));
    assert.equal(phoneProviderAttempts, before);
    await request(path, 'PATCH', { status: 'paused' });
  });

  await test('A phone campaign honors the kill switch and fails closed without shared phone safety storage', async () => {
    const before = phoneProviderAttempts;
    const id = `campaign-draft-${randomUUID()}`;
    await createDraft({ dailyCap: 1 }, id, {
      channel: 'sms',
      selectedLeads: [{ leadId: consentedLeadId, leadName: 'Fictional seller', phone: consentedPhone }],
      sequence: { steps: [{ channel: 'call' }] },
    });
    const path = `/api/campaigns/${id}`;
    const { approval } = await request(`${path}/approval`, 'POST', {});
    assert.equal((await decide(approval.id)).campaignResult.result, 'queued_for_worker');
    assert.equal((await request('/api/safety/kill-switch', 'POST', {})).ok, true);
    try {
      const { run } = await runDue({ dryRun: false, confirmProviderWrites: true });
      assert(run.processed.some((step) => step.campaignId === id && step.result === 'provider_writes_disabled'));
      assert.equal(phoneProviderAttempts, before);
    } finally {
      assert.equal((await request('/api/safety/kill-switch', 'POST', {
        action: 'restore', confirm: 'RESTORE_PROVIDER_WRITES',
      })).ok, true);
    }
    await runDue({ dryRun: false, confirmProviderWrites: true });
    const { events } = await request(path);
    const blocked = events.find((event) => event.campaignLeadId && event.payload?.delivery?.blocked);
    assert.equal(blocked?.channel, 'sms');
    assert.match(blocked?.payload?.delivery?.error || '', /Shared phone safety storage is unavailable/);
    assert.equal(phoneProviderAttempts, before);
    await request(path, 'PATCH', { status: 'paused' });
  });

  await test('An active campaign holds newly added leads for approval', async () => {
    const id = `campaign-draft-${randomUUID()}`;
    await createDraft({}, id, {
      channel: 'sms',
      selectedLeads: [{ leadId: id, leadName: 'Fictional first recipient', phone: '+12025550106' }],
    });
    const path = `/api/campaigns/${id}`;
    const { approval: start } = await request(`${path}/approval`, 'POST', {});
    assert.equal((await decide(start.id)).campaignResult.result, 'queued_for_worker');
    const leadId = 'qa-new-recipient';
    const { approval: addition, leads } = await request(`${path}/actions`, 'POST', {
      action: 'add_leads',
      selectedLeads: [{ leadId, leadName: 'Fictional seller', phone: '+12025550107' }],
    });
    assert.equal(addition.status, 'pending');
    assert.equal(leads.find((lead) => lead.leadId === leadId)?.status, 'pending_approval');
    assert.equal((await decide(addition.id)).campaignResult.ok, true);
    const approvedLead = (await request(path)).leads.find((lead) => lead.leadId === leadId);
    assert.equal(approvedLead.status, 'pending');
    assert.equal(approvedLead.metadata.campaignRecipientApprovalId, addition.id);
    for (const action of ['pause', 'resume']) {
      const { approval } = await request(`${path}/actions`, 'POST', { action });
      assert.equal((await decide(approval.id)).campaignResult.ok, true);
    }
    const { run } = await runDue({ dryRun: true });
    assert(run.processed.some((step) => step.campaignId === id && step.leadId === leadId && step.dryRun));
    await request(path, 'PATCH', { status: 'paused' });
  });

  await test('An invalid or changed approved channel never starts outreach', async () => {
    const before = providerRequests;
    for (const campaignChannel of [undefined, 'mixed', 'invalid', 'sms']) {
      const { campaign, leads } = await createDraft();
      const { approval } = await request('/api/approvals', 'POST', {
        type: 'campaign',
        approvalAction: 'start_campaign',
        metadata: { campaignId: campaign.id, campaignChannel, selectedLeads: leads },
      });
      const { campaignResult } = await decide(approval.id);
      assert.equal(campaignResult.result, 'campaign_channel_not_approved');
      assert.equal(campaignResult.providerAttempted, false);
    }
    assert.equal(providerRequests, before);
  });

  await test('A missing or empty approved audience never falls back to saved leads', async () => {
    const before = providerRequests;
    for (const selectedLeads of [undefined, [], [null], [{}], [{ email: 'qa@example.invalid' }, null]]) {
      const { campaign } = await createDraft();
      const { approval } = await request('/api/approvals', 'POST', {
        type: 'campaign',
        approvalAction: 'start_campaign',
        notes: 'Fictional seller',
        metadata: { campaignId: campaign.id, campaignChannel: 'email', selectedLeads },
      });
      const { campaignResult } = await decide(approval.id);
      assert.equal(campaignResult.result, 'campaign_audience_not_approved');
      assert.equal(campaignResult.providerAttempted, false);
    }
    assert.equal(providerRequests, before);
  });

  await test('The phone worker skips a campaign lead missing from its approved audience', async () => {
    const id = `campaign-draft-${randomUUID()}`;
    const approvedLead = { leadId: 'other-review', leadName: 'Fictional approved lead', phone: '+12025550104' };
    const { leads } = await request('/api/campaigns', 'POST', {
      id, name: 'Fictional audience mismatch', channel: 'sms',
      selectedLeads: [approvedLead, { leadId: id, leadName: 'Fictional attached lead', phone: '+12025550105' }],
    });
    assert.deepEqual(leads.map(lead => lead.leadId), [id, approvedLead.leadId]);
    const { approval } = await request('/api/approvals', 'POST', {
      type: 'campaign',
      approvalAction: 'start_campaign',
      metadata: {
        campaignId: id,
        campaignChannel: 'sms',
        selectedLeads: [approvedLead],
      },
    });
    assert.equal((await decide(approval.id)).campaignResult.result, 'queued_for_worker');
    const { run } = await runDue({ dryRun: true });
    assert(run.skipped.some((step) => step.campaignId === id && step.leadId === id && step.result === 'campaign_channel_not_approved'));
    assert.deepEqual(run.processed.filter(step => step.campaignId === id).map(step => step.leadId), [approvedLead.leadId]);
    await request(`/api/campaigns/${id}`, 'PATCH', { status: 'paused' });
  });

  await test('An Instantly response without a campaign ID requires reconciliation and cannot re-dispatch', async () => {
    const before = providerRequests;
    const { campaign } = await createDraft({}, undefined, {
      name: 'Fixture missing provider receipt',
      selectedLeads: [{ leadId: 'receipt-lead', leadName: 'Fictional receipt lead', email: 'receipt@example.invalid' }],
    });
    const path = `/api/campaigns/${campaign.id}`;
    const { approval } = await request(`${path}/approval`, 'POST', {});
    const { campaignResult } = await decide(approval.id);
    assert.equal(campaignResult.result, 'campaign_dispatch_unconfirmed');
    assert.equal(campaignResult.reconciliationRequired, true);
    assert.equal((await request(path)).campaign.status, 'provider_missing');
    const retry = await request('/api/campaigns/execute-approved', 'POST', { approvalId: approval.id });
    assert.equal(retry.result, 'campaign_dispatch_unconfirmed');
    assert.equal(retry.reconciliationRequired, true);
    assert.equal(retry.replayed, true);
    assert.equal((await request(`${path}/approval`, 'POST', {})).result, 'campaign_dispatch_unconfirmed');
    // Simulate a legacy row that was marked active despite the unconfirmed receipt.
    assert.equal((await request(path, 'PATCH', { status: 'active' })).ok, true);
    const { run } = await runDue({ dryRun: false, confirmProviderWrites: true });
    assert(run.skipped.some((step) => step.campaignId === campaign.id && step.result === 'campaign_channel_not_approved'));
    assert.equal(providerRequests - before, 1);
  });

  await test('Ambiguous legacy start cards block without creating a provider dispatch', async () => {
    const before = providerRequests;
    const { campaign, leads } = await createDraft({}, 'legacy-fixture-campaign');
    const cards = [];
    for (const suffix of ['first', 'second']) {
      const { approval } = await request('/api/approvals', 'POST', {
        id: `${campaign.id}-${suffix}`,
        type: 'campaign',
        approvalAction: 'start_campaign',
        metadata: { campaignId: campaign.id, campaignChannel: 'email', selectedLeads: leads },
      });
      assert.equal(approval.metadata.campaignStartDispatchVersion, undefined);
      cards.push(approval);
    }
    for (const card of cards) {
      const decision = await decide(card.id);
      assert.equal(decision.campaignResult.result, 'campaign_legacy_approval_conflict');
      assert.equal(decision.campaignResult.providerAttempted, false);
    }
    assert.equal(providerRequests, before);
  });
} finally {
  child.kill();
  await closed;
  await new Promise((resolve) => provider.close(resolve));
  await rm(stateDir, { recursive: true, force: true });
}
