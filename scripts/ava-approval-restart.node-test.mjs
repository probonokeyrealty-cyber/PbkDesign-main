import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { buildSmokeEnv, startIsolatedBridge } from './bridge-smoke-isolation.mjs';
import { getRetentionPostgresLease, withRetentionPostgres } from './fixtures/recording-retention-postgres.mjs';
import { retentionStorageFixtureFlag } from './fixtures/recording-retention-storage-contract.mjs';

test('Ava approval survives a lost client response and restart, with one matched carrier receipt', { timeout: 220_000 }, () => withRetentionPostgres(async ({ pool, binding }) => {
  const leadId = 'fixture-exact-lead';
  const phone = '+12025550108';
  const from = '+12025550100';
  const callId = 'v3:' + randomUUID();
  const eventId = randomUUID();
  const address = '1 Example Lane';
  const parent = await realpath(tmpdir());
  const stateDir = await mkdtemp(path.join(parent, 'pbk-bridge-smoke-ava-restart-'));
  const apiKey = randomUUID();
  const guard = new URL('./bridge-smoke-guard.mjs', import.meta.url).href;
  const entry = fileURLToPath(new URL('./openclaw-local-server.mjs', import.meta.url));
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const attempts = [];
  let child, closed, origin, nonce;
  let onDispatch = () => {};
  let stderr = '';

  async function start() {
    const probe = createServer();
    probe.listen(0, '127.0.0.1');
    await once(probe, 'listening');
    const port = probe.address().port;
    await new Promise(resolve => probe.close(resolve));
    origin = `http://127.0.0.1:${port}`;
    nonce = randomUUID();
    const preload = `
      // Keep the calling-hours validator active without depending on the runner's wall clock.
      Date.prototype.getHours = () => 13;
      const denied = globalThis.fetch;
      globalThis.fetch = async (url, options) => {
        if (String(url) !== 'https://api.telnyx.com/v2/calls' || options?.method !== 'POST') return denied();
        const payload = JSON.parse(options.body);
        process.send({ nonce: ${JSON.stringify(nonce)}, type: 'fixture-dispatch', payload });
        // No network request is made. Hold the response until the client has timed out.
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('Fixture response was not released')), 8000);
          function release(message) {
            if (message?.nonce !== ${JSON.stringify(nonce)} || message.type !== 'fixture-return') return;
            clearTimeout(timer);
            process.off('message', release);
            resolve();
          }
          process.on('message', release);
        });
        return Response.json({data:{call_control_id:${JSON.stringify(callId)},call_leg_id:'fixture-leg',is_alive:true}});
      };
    `;
    child = spawn(process.execPath, [
      '--permission', '--no-experimental-sqlite', '--allow-fs-read=*', `--allow-fs-write=${stateDir}`,
      '--import', guard, '--import', `data:text/javascript;base64,${Buffer.from(preload).toString('base64')}`, entry,
      retentionStorageFixtureFlag,
    ], {
      cwd: stateDir, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      env: {
        ...buildSmokeEnv(stateDir, port, apiKey, nonce), PBK_TELNYX_API_KEY: randomUUID(),
        PBK_TEAM_PASSCODE: randomUUID(),
        PBK_TELNYX_CONNECTION_ID: 'fixture-connection', PBK_TELNYX_FROM_NUMBER: from,
        PBK_TELNYX_PUBLIC_KEY: publicKey.export({ type: 'spki', format: 'pem' }),
        PBK_AGENT_REGISTRY_HEALTH_ENABLED: 'false', PBK_EMOTIONAL_LEARNING_AUTO_IMPROVE: 'false',
      },
    });
    closed = new Promise(resolve => { child.once('close', resolve); child.once('error', resolve); });
    const capture = chunk => { stderr = (stderr + chunk).slice(-2500); };
    child.stdout.on('data', capture);
    child.stderr.on('data', capture);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Fixture bridge startup timed out: ${stderr}`)), 75_000);
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.once('close', code => { clearTimeout(timer); reject(new Error(`Fixture bridge stopped (${code}): ${stderr}`)); });
      child.on('message', message => {
        if (message?.nonce !== nonce) return;
        if (message.type === 'smoke-request-postgres') {
          child.send({ type: 'smoke-postgres-target', nonce, url: getRetentionPostgresLease(binding) },
            error => { if (error) reject(error); });
        }
        if (message.type === 'fixture-dispatch') {
          attempts.push(message.payload);
          onDispatch();
        }
        if (message.type === 'smoke-listening' && message.port === port && message.host === '127.0.0.1') {
          clearTimeout(timer);
          resolve();
        }
      });
    });
  }

  async function stop() {
    if (!child) return;
    const timer = setTimeout(() => child.kill('SIGKILL'), 1500);
    child.kill('SIGTERM');
    try { await closed; } finally { clearTimeout(timer); child = null; }
  }
  async function request(endpoint, body, { signal, headers = {} } = {}) {
    const res = await fetch(origin + endpoint, {
      method: body === undefined ? 'GET' : 'POST', redirect: 'error',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body), signal: signal || AbortSignal.timeout(15_000),
    });
    return { status: res.status, body: await res.json() };
  }
  async function persistedApproval(id, predicate) {
    for (let i = 0; i < 100; i++) {
      const { rows: [snapshot] } = await pool.query("SELECT data FROM public.bridge_state WHERE id = 'singleton'");
      const approval = snapshot?.data?.approvals?.find(row => row.id === id);
      if (approval && predicate(approval)) return approval;
      await delay(100);
    }
    assert.fail(`Approval did not reach the expected durable state: ${stderr}`);
  }

  try {
    await start();
    const intake = { eventType: 'lead-intake', payload: {
      eventId: 'fixture-ava-intake', leadId, source: 'isolated-ava-workflow-fixture',
      seller: { name: 'Exact fixture seller', phone, email: 'operator@example.invalid' }, property: { address, state: 'PA' },
      compliance: { dncStatus: 'clear', tcpaConsent: 'yes' },
    } };
    const received = await request('/events', intake);
    assert.equal(received.body.ok, true, JSON.stringify(received.body).slice(0, 500));
    assert.equal((await request('/events', intake)).body.replayed, true);
    const initialState = (await request('/state')).body;
    const saved = initialState.leadImports.filter(row => row.leadId === leadId || row.id === leadId);
    assert.equal(saved.length, 1);
    const missing = await request('/api/assistant/chat', { text: 'call this lead', leadId: 'fixture-missing' });
    assert.equal(missing.body.mission?.status, 'blocked');
    assert.equal(missing.body.toolResult?.result, 'ava_control_lead_unresolved');
    const conflicting = await request('/api/assistant/chat', { text: 'call this lead', leadId, lead_id: 'fixture-other-lead' });
    assert.equal(conflicting.status, 400);
    assert.equal(conflicting.body.code, 'ava_conflicting_lead_ids');
    const wrongPhone = await request('/api/assistant/chat', { text: 'call +12025550109', leadId });
    assert.equal(wrongPhone.body.mission?.status, 'blocked');
    assert.equal(wrongPhone.body.toolResult?.result, 'ava_control_lead_unresolved');
    const unrelatedSearch = await request('/api/assistant/chat', { text: 'find lead for unrelated fixture seller', leadId });
    assert.equal(unrelatedSearch.body.toolResult?.result, 'lead_outside_chat_scope');
    assert.deepEqual((await request('/state')).body.approvals.map(row => row.id), initialState.approvals.map(row => row.id),
      'Unbound targets must not create approvals');
    const plan = await request('/api/assistant/chat', { text: 'call this lead', leadId });
    assert.equal(plan.status, 200);
    assert.equal(plan.body.mission?.leadId, leadId);
    assert.equal(plan.body.mission?.status, 'waiting_on_approval');
    const approvalId = plan.body.toolResult?.approval?.id || plan.body.toolResult?.approvalId;
    assert.ok(approvalId, JSON.stringify(plan.body.toolResult));
    const queued = await persistedApproval(approvalId, row => row.status === 'pending');
    assert.equal(queued.leadId, leadId);
    assert.equal(attempts.length, 0);

    const decide = signal => request(`/api/approvals/${approvalId}/approve`, { actor: 'Staging operator fixture' }, { signal });
    const controller = new AbortController();
    const observedDispatch = new Promise(resolve => { onDispatch = resolve; });
    const decision = decide(AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]));
    await Promise.race([observedDispatch, decision.then(result => {
      assert.fail(`Approval did not reach the fixture provider (HTTP ${result.status}): ${JSON.stringify(result.body).slice(0, 1800)}`);
    })]);
    AbortSignal.timeout(50).addEventListener('abort',
      () => controller.abort(new DOMException('Staging operator request timed out', 'TimeoutError')), { once: true });
    await assert.rejects(decision, { name: 'TimeoutError' });
    child.send({ type: 'fixture-return', nonce });
    const beforeRestart = await persistedApproval(approvalId,
      row => row.metadata?.providerActionResult?.callId === callId && row.metadata?.providerProof?.attempt?.providerAttemptId);
    assert.equal(attempts.length, 1);
    assert.equal(attempts[0].to, phone);
    assert.equal(JSON.parse(Buffer.from(attempts[0].client_state, 'base64').toString()).leadId, leadId);
    assert.equal(beforeRestart.metadata.providerProof.proofStatus, 'sent_waiting_for_receipt');
    const attemptId = beforeRestart.metadata.providerProof.attempt.providerAttemptId;
    await stop();
    await start();
    await decide();
    assert.equal(attempts.length, 1, 'Replaying human approval after restart must not call again');

    const occurredAt = new Date().toISOString();
    async function submitReceipt(providerId, receiptEventId) {
      const raw = JSON.stringify({ data: {
        id: receiptEventId, event_type: 'call.hangup', occurred_at: occurredAt,
        payload: { call_control_id: providerId, call_leg_id: 'fixture-leg', direction: 'outgoing', from, to: phone,
          client_state: attempts[0].client_state, hangup_cause: 'normal_clearing' },
      } });
      const ts = String(Math.floor(Date.now() / 1000));
      const headers = { 'telnyx-timestamp': ts, 'telnyx-signature-ed25519': sign(null, Buffer.from(`${ts}|${raw}`), privateKey).toString('base64') };
      return request('/api/webhooks/telnyx', raw, { headers });
    }
    await submitReceipt('v3:' + randomUUID(), randomUUID());
    const stillPending = await persistedApproval(approvalId, row => row.status === 'approved');
    assert.equal(stillPending.metadata.providerProof.proofStatus, 'sent_waiting_for_receipt');
    const accepted = await submitReceipt(callId, eventId);
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body).slice(0, 800));
    const receiptId = `telnyx:call.hangup:${callId}`;
    const matched = await persistedApproval(approvalId, row =>
      row.metadata?.providerProof?.receipts?.some(receipt => receipt.receiptId === receiptId));
    const receipt = matched.metadata.providerProof.receipts.find(item => item.receiptId === receiptId);
    assert.equal(receipt.providerAttemptId, attemptId);
    assert.equal(receipt.providerMessageId, callId);
    assert.equal(receipt.deliveryState, 'confirmed');
    assert.equal(matched.metadata.providerProof.proofStatus, 'confirmed');
    assert.equal(matched.leadId, leadId);
    await submitReceipt(callId, eventId);
    const replayed = await persistedApproval(approvalId, row => row.metadata?.providerProof?.receipts?.some(item => item.receiptId === receiptId));
    assert.equal(replayed.metadata.providerProof.receipts.filter(item => item.receiptId === receiptId).length, 1);

    assert.equal(attempts.length, 1);
  } finally {
    await stop();
    const resolved = await realpath(stateDir);
    assert.equal(path.dirname(resolved), parent);
    assert(path.basename(resolved).startsWith('pbk-bridge-smoke-ava-restart-'));
    await rm(resolved, { recursive: true, force: true });
  }
}));

test('contract approval binds the exact seller when a case-variant lead sorts first', { timeout: 90_000 }, async () => {
  const bridge = await startIsolatedBridge({ startupMs: 30_000 });
  const request = async (endpoint, body) => (await bridge.fetch(bridge.origin + endpoint, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${bridge.apiKey}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })).json();
  const leadId = 'fixture-exact-contract';
  const caseTwinId = leadId.toUpperCase();
  const expectedEmail = 'contract0@example.invalid';
  try {
    for (const [i, id] of [leadId, caseTwinId].entries()) {
      const intake = await request('/events', { eventType: 'lead-intake', payload: {
        eventId: `fixture-contract-intake-${i}`, leadId: id, source: 'fixture',
        seller: { name: `Fixture seller ${i}`, phone: `+1202555010${i + 4}`, email: `contract${i}@example.invalid` },
        property: { address: `${i + 1} Example Lane`, state: 'PA' },
        compliance: { dncStatus: 'clear', tcpaConsent: 'yes' },
      } });
      assert.equal(intake.ok, true);
    }
    const state = await request('/state');
    assert.deepEqual(state.leadImports.map(row => row.leadId || row.id)
      .filter(id => id?.toLowerCase() === leadId), [caseTwinId, leadId]);
    const queued = await request('/api/contract/send', {
      leadId, forceApproval: true,
      bant: { budget: '80000', authority: 'sole owner', need: 'move houses', timeline: '30 days', urgency: 'this month' },
    });
    assert.equal(queued.result, 'queued_for_approval');
    assert.equal(queued.approval.status, 'pending');
    assert.equal(queued.approval.leadId, leadId);
    assert.equal(queued.approval.email, expectedEmail);
    assert.equal(queued.approval.metadata.executionParams.seller1Email, expectedEmail);
    assert.equal(queued.approval.metadata.providerProof?.attempt ?? null, null);
  } finally {
    await bridge.stop();
  }
});
