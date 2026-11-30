import assert from 'node:assert/strict';
import { createPublicKey, generateKeyPairSync, sign, verify as verifySignature } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { normalizeConversationPhone } from './conversation-identity.mjs';
import { createTelnyxRecordingConsent } from './telnyx-recording-consent.mjs';

const source = readFileSync(new URL('./openclaw-local-server.mjs', import.meta.url), 'utf8');
const ast = ts.createSourceFile('bridge.mjs', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
function functionSource(name, optional = false) {
  const node = ast.statements.find(item => ts.isFunctionDeclaration(item) && item.name?.text === name);
  if (optional && !node) return '';
  assert.ok(node, `Missing bridge function: ${name}`);
  return node.getText(ast);
}

const sampleCall = 'v3:sample-inbound';
const sampleLead = {
  found: true, leadId: 'sample-lead', leadName: 'Sample Caller', address: 'Sample property',
  status: 'callback_requested', motivationScore: 3,
};
const inbound = { call_control_id: sampleCall, from: '+12025550101', to: '+12025550102' };
const stagingApp = 'fixture-staging-connection';
const keys = generateKeyPairSync('ed25519');

function fixture({ recordingEnabled = false, human = '', underwriting = '', transferOk = true,
  transferSkipped = false, streamOk = true, streamSkipped = false, lead = sampleLead,
  initialCalls = [], onTransfer, onAnswer, onStream, onDispatch, onPersist, stopOk = true } = {}) {
  const dispatches = [];
  const spoken = [];
  const streams = [];
  const notifications = [];
  const traces = [];
  const tasks = [];
  const projections = [];
  const assistants = [];
  const state = { calls: structuredClone(initialCalls), inboundCallRoutes: [], leads: [structuredClone(lead)],
    drafts: { analyzer: { notes: 'Original sample draft', comps: [{ id: 'sample-comp' }] } } };
  const preserved = JSON.stringify({ leads: state.leads, drafts: state.drafts });
  const context = vm.createContext({
    state, console: { log() {} }, Date, Buffer, AbortSignal, setTimeout,
    // No host process, provider SDK, filesystem, timers or real network is available in this context.
    process: { env: {} }, fetch: () => { throw Error('Unexpected network access'); },
    PBK_TELNYX_RECORD_INBOUND_CALLS: recordingEnabled,
    TELNYX_RECORDING_CONSENT_CONNECTION_ID: recordingEnabled ? stagingApp : '',
    TELNYX_PUBLIC_KEY: keys.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64'),
    IS_HOSTED: true, createPublicKey, verifySignature, createTelnyxRecordingConsent,
    readRawBodyBuffer: async request => Buffer.from(request.body),
    telnyxRecordingConsentRoutes: new Set(),
    getCallById: id => state.calls.find(call => call.id === id),
    HUMAN_AGENT_PHONE: human, UNDERWRITING_AGENT_PHONE: underwriting,
    INBOUND_QUALIFY_BEFORE_TRANSFER: false, INBOUND_AFTER_HOURS_VOICEMAIL_ENABLED: false,
    INBOUND_TIMEZONE: 'America/Los_Angeles', PBK_AVA_INBOUND_CALL_CONTROL_GREETING_ENABLED: false,
    DEEPGRAM_STREAM_TRACK: 'inbound_track', DEEPGRAM_STREAM_CODEC: 'PCMU',
    SLACK_UPDATES_CHANNEL_ID: '', SLACK_APPROVAL_CHANNEL_ID: '',
    normalizeConversationPhone,
    toNumber: (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback,
    fireTelnyxRequest: async (method, endpoint, payload) => {
      dispatches.push({ method, endpoint, payload });
      await onDispatch?.(endpoint, state);
      if (endpoint.endsWith('/record_stop')) return { ok: stopOk };
      if (endpoint.endsWith('/transfer')) await onTransfer?.(state);
      return endpoint.endsWith('/transfer')
        ? { ok: transferOk, skipped: transferSkipped, error: transferOk ? '' : 'Sample provider rejection' }
        : { ok: true };
    },
    recordCallTrace: (event, data) => traces.push({ event, ...data }), recordToolUse() {},
    parseTelnyxCallPayload: body => {
      const payload = body.data?.payload || body;
      return { callControlId: payload.call_control_id, from: payload.from, to: payload.to,
        callLegId: payload.call_leg_id, callSessionId: payload.call_session_id,
        direction: 'inbound', eventType: 'call.initiated' };
    },
    clearInboundLeadContextCaches: async () => {}, withTimeout: async value => value,
    findInboundLeadContext: async () => structuredClone(lead),
    ensureInboundLeadProfileContext: async value => value,
    getSpokenLeadName: value => value, maskPhoneForDiagnostics: () => '***0101',
    isInboundAfterHours: () => false,
    buildAvaInboundPromptContext: ({ route }) => `Sample prompt: ${route}`,
    slugify: value => value, randomUUID: () => 'sample-id', isoNow: () => '2026-11-25T20:30:00Z',
    upsertCall: (target, call) => {
      const index = target.calls.findIndex(item => item.id === call.id);
      if (index < 0) target.calls.push({ ...call });
      else target.calls[index] = { ...target.calls[index], ...call };
    },
    answerTelnyxCall: async () => { await onAnswer?.(state); return { ok: true }; },
    speakTelnyxCall: async (id, text) => { spoken.push({ id, text }); return { ok: true }; },
    speakAvaPhoneReplyByCallId: async (id, text) => { spoken.push({ id, text }); return { ok: true }; },
    startTelnyxMediaStream: async (id, details) => {
      await onStream?.(state);
      streams.push({ id, ...details }); return { ok: streamOk, skipped: streamSkipped };
    },
    startTelnyxAiAssistant: async id => { assistants.push(id); return { ok: true, skipped: true }; },
    persistInboundCallRoute: async () => {}, addActivity() {}, makeActivity: value => value,
    addAdminAudit() {}, persistState: async () => { await onPersist?.(state); },
    projectLiveConversationRecord: async value => { projections.push(value); },
    projectCallEvent() {},
    toolHandlers: { slackNotify: async value => { notifications.push(value); return { ok: true }; } },
    findLeadContext: () => structuredClone(lead), normalizeAgentName: value => value,
    recordAgentHandoffTask: async value => { tasks.push(value); return value; },
  });
  for (const name of ['normalizePhone', 'createCallRecord', 'normalizeTelnyxTransferTarget', 'transferTelnyxCall', 'recordTelnyxCall', 'maybeRecordInboundTelnyxCall',
    'handleAvaInboundRoute', 'requestHumanHandoffRecord', 'isTelnyxRecordingCallLive',
    'sendTelnyxRecordingConsentCommand', 'queueTelnyxRecordingConsentRoute',
    'createTelnyxPublicKeyObject', 'verifyTelnyxRequestSignature', 'readTelnyxWebhookRequest']) {
    vm.runInContext(functionSource(name, ['recordTelnyxCall', 'normalizeTelnyxTransferTarget'].includes(name)), context);
  }
  const controller = ast.statements.find(item => ts.isVariableStatement(item) &&
    item.declarationList.declarations.some(value => value.name.getText(ast) === 'telnyxRecordingConsent'));
  vm.runInContext(`${controller.getText(ast)}; globalThis.consent = telnyxRecordingConsent;`, context);
  return { context, dispatches, spoken, streams, notifications, traces, tasks, projections, assistants, state,
    assertPreserved() { assert.equal(JSON.stringify({ leads: state.leads, drafts: state.drafts }), preserved); } };
}

test('automatic inbound recording defaults off, including unknown flag values', () => {
  const declaration = ast.statements.find(item => ts.isVariableStatement(item)
    && item.declarationList.declarations.some(value => value.name.getText(ast) === 'PBK_TELNYX_RECORD_INBOUND_CALLS'));
  assert.ok(declaration);
  for (const value of [undefined, '', 'false', '0', 'garbage']) {
    const ctx = vm.createContext({ process: { env: { PBK_TELNYX_RECORD_INBOUND_CALLS: value } } });
    vm.runInContext(`${declaration.getText(ast)}; globalThis.enabled = PBK_TELNYX_RECORD_INBOUND_CALLS;`, ctx);
    assert.equal(ctx.enabled, false, `Unexpected recording enablement: ${value}`);
  }
});

test('an environment opt-in and forged consent fields cannot start a recording', async () => {
  const f = fixture({ recordingEnabled: true });
  const result = await f.context.maybeRecordInboundTelnyxCall(sampleCall, {
    consent: true, recordingConsent: { granted: true, callId: sampleCall }, approvalId: 'sample-approved',
  });
  assert.equal(f.dispatches.length, 0);
  assert.equal(result.result, 'recording_consent_required');
  assert.equal(result.skipped, true);
  assert.equal(result.ok, false);
  f.assertPreserved();
});

test('disabled recording is an explicit non-dispatching skip', async () => {
  const f = fixture();
  const result = await f.context.maybeRecordInboundTelnyxCall(sampleCall);
  assert.equal(result.result, 'recording_disabled');
  assert.equal(result.skipped, true);
  assert.equal(f.dispatches.length, 0);
});

for (const route of ['transfer_jordan', 'transfer_underwriting']) {
  test(`${route} without a valid destination keeps Ava and never promises a transfer`, async () => {
    const lead = { ...sampleLead, motivationScore: 9,
      status: route === 'transfer_underwriting' ? 'contract_sent' : 'callback_requested' };
    const f = fixture({ recordingEnabled: true, human: 'invalid', underwriting: 'invalid', lead });
    const result = await f.context.handleAvaInboundRoute({ ...inbound, recordingConsent: true });
    assert.equal(result.route, 'ava_qualify');
    assert.equal(result.call.status, 'live');
    assert.equal(result.result, 'live');
    assert.equal(f.dispatches.length, 0);
    assert.equal(f.streams.length, 1);
    assert.match(f.spoken.map(item => item.text).join(' '), /can't connect/i);
    assert.doesNotMatch(f.spoken.map(item => item.text).join(' '), /connecting you|please hold|bring in my manager/i);
    assert.doesNotMatch(JSON.stringify(f.notifications), /Inbound call routed to/);
    assert.equal(f.state.inboundCallRoutes[0].route, 'ava_qualify');
    assert.equal(f.state.calls.length, 1);
    assert.equal(f.state.calls[0].status, 'live');
    f.assertPreserved();
  });
}

test('a rejected transfer resumes Ava without marking a successful handoff', async () => {
  const f = fixture({ human: '+12025550103', transferOk: false,
    lead: { ...sampleLead, motivationScore: 9 } });
  const result = await f.context.handleAvaInboundRoute(inbound);
  assert.equal(result.route, 'ava_qualify');
  assert.equal(result.call.status, 'live');
  assert.equal(f.streams.length, 1);
  assert.equal(f.dispatches.filter(item => item.endpoint.endsWith('/transfer')).length, 1);
  assert.doesNotMatch(f.spoken.map(item => item.text).join(' '), /connecting you|please hold/i);
  assert.doesNotMatch(JSON.stringify(f.notifications), /Inbound call routed to/);
  f.assertPreserved();
});

test('a skipped transfer is not accepted even when the provider wrapper reports ok', async () => {
  const f = fixture({ human: '+12025550103', transferSkipped: true,
    lead: { ...sampleLead, motivationScore: 9 } });
  const result = await f.context.handleAvaInboundRoute(inbound);
  assert.equal(result.route, 'ava_qualify');
  assert.equal(result.call.status, 'live');
});

test('an accepted configured transfer dispatches once and does not start a second AI path', async () => {
  const f = fixture({ human: '+12025550103', lead: { ...sampleLead, motivationScore: 9 } });
  const result = await f.context.handleAvaInboundRoute(inbound);
  assert.equal(result.route, 'transfer_jordan');
  assert.equal(result.call.status, 'transferring');
  assert.equal(f.dispatches.length, 1);
  assert.equal(f.dispatches[0].payload.to, '+12025550103');
  assert.equal(f.streams.length, 0);
  assert.equal(f.state.calls.length, 1);
  assert.equal(f.state.calls[0].status, 'transferring');
  f.assertPreserved();
});

test('failed fallback media is not promoted to a live route just because answer succeeded', async () => {
  const f = fixture({ streamOk: false, lead: { ...sampleLead, motivationScore: 9 } });
  const result = await f.context.handleAvaInboundRoute(inbound);
  assert.equal(result.route, 'ava_qualify');
  assert.equal(result.result, 'provider_missing');
  assert.doesNotMatch(f.spoken.map(item => item.text).join(' '), /can keep helping|what can I help|help.*here/i);
  assert.match(f.spoken.map(item => item.text).join(' '), /trouble|unavailable|try.*again/i);
  assert.equal(f.assistants.length, 0);
  assert.doesNotMatch(JSON.stringify(f.notifications), /continuing with Ava/);
});

test('after hours cannot advertise a recorded voicemail without a consent flow', async () => {
  const f = fixture({ recordingEnabled: true });
  const result = await f.context.handleAvaInboundRoute(inbound, { forceAfterHours: true });
  assert.equal(result.route, 'ava_qualify');
  assert.equal(result.call.status, 'live');
  assert.equal(f.dispatches.length, 0);
  assert.equal(f.streams.length, 1);
  assert.doesNotMatch(f.spoken.map(item => item.text).join(' '), /leave.*(name|number|message)|call you back/i);
  assert.doesNotMatch(JSON.stringify(f.notifications), /voicemail flow started/i);
  f.assertPreserved();
});

for (const failure of ['missing', 'rejected', 'skipped', 'not-requested']) {
  test(`human-handoff ${failure} returns truthful caller copy`, async () => {
    const f = fixture({ human: failure === 'missing' ? '' : '+12025550103',
      transferOk: failure !== 'rejected', transferSkipped: failure === 'skipped' });
    const result = await f.context.requestHumanHandoffRecord({ callControlId: sampleCall,
      transfer: failure !== 'not-requested' });
    assert.equal(result.result, 'handoff_queued');
    assert.doesNotMatch(result.phrase, /bring in my manager|connecting you|one moment/i);
    assert.doesNotMatch(f.spoken.map(item => item.text).join(' '), /bring in my manager|connecting you|one moment/i);
    f.assertPreserved();
  });
}

test('an accepted human handoff is described as requested, not completed', async () => {
  const f = fixture({ human: '+12025550103' });
  const result = await f.context.requestHumanHandoffRecord({ callControlId: sampleCall });
  assert.equal(result.result, 'live_transfer');
  assert.match(result.phrase, /requested/i);
  assert.equal(f.dispatches.length, 1);
  f.assertPreserved();
});

test('a normal inbound call ignores fabricated recording consent and preserves exact sample lead context', async () => {
  const f = fixture({ recordingEnabled: true });
  const result = await f.context.handleAvaInboundRoute({ ...inbound,
    recordingConsent: { granted: true, callId: sampleCall }, recordingConsentVerified: true });
  assert.equal(result.call.leadId, sampleLead.leadId);
  assert.equal(result.call.id, sampleCall);
  assert.equal(f.dispatches.length, 0);
  assert.equal(result.actions.find(item => item.action === 'record').result.result, 'recording_consent_required');
  assert.equal(f.streams.length, 1);
  f.assertPreserved();
});

test('malformed numeric destinations fail closed in routing and the shared transfer dispatcher', async () => {
  for (const target of ['123', '+00000000000', '+1234567890123456']) {
    const f = fixture({ human: target, lead: { ...sampleLead, motivationScore: 9 } });
    const result = await f.context.handleAvaInboundRoute(inbound);
    assert.equal(result.route, 'ava_qualify', target);
    const transfer = await f.context.transferTelnyxCall(sampleCall, target);
    assert.equal(transfer.ok, false, target);
    assert.equal(f.dispatches.length, 0, target);
  }
});

const terminalSample = () => ({
  id: sampleCall, telnyxCallControlId: sampleCall, leadId: sampleLead.leadId,
  status: 'ended', endedAt: '2026-11-25T20:31:00Z',
  transcript: [{ speaker: 'Seller', text: 'Sample final words' }],
  summary: 'Sample final summary', providerReceiptId: 'sample-terminal-receipt',
  verifiedTelnyxCompletion: { callId: sampleCall, eventId: 'sample-hangup' },
});

for (const transferOk of [true, false]) {
  test(`hangup during ${transferOk ? 'accepted' : 'rejected'} transfer cannot reopen or overwrite the call`, async () => {
    const terminal = terminalSample();
    const f = fixture({ human: '+12025550103', transferOk,
      lead: { ...sampleLead, motivationScore: 9 },
      onTransfer: state => { state.calls = [structuredClone(terminal)]; } });
    const result = await f.context.handleAvaInboundRoute(inbound);
    assert.equal(result.result, 'call_already_ended');
    assert.deepEqual(f.state.calls[0], terminal);
    assert.equal(f.streams.length, 0);
    assert.equal(f.spoken.length, 0);
    assert.equal(f.projections.length, 0);
    f.assertPreserved();
  });
}

test('an intervening active-call transcript and saved summary survive transfer registration', async () => {
  const current = { ...terminalSample(), status: 'live', endedAt: '', verifiedTelnyxCompletion: undefined };
  const f = fixture({ human: '+12025550103', lead: { ...sampleLead, motivationScore: 9 },
    onTransfer: state => { state.calls = [structuredClone(current)]; } });
  const result = await f.context.handleAvaInboundRoute(inbound);
  assert.deepEqual(result.call.transcript, current.transcript);
  assert.equal(result.call.summary, current.summary);
  assert.deepEqual(f.state.calls[0].transcript, current.transcript);
  f.assertPreserved();
});

test('constructor-shaped callback defaults cannot replace the resolved lead, provider or routing prompt', async () => {
  let f;
  f = fixture({ human: '+12025550103',
    lead: { ...sampleLead, leadId: 'canonical-profile-id', motivationScore: 9 },
    onAnswer: state => {
      const callback = f.context.createCallRecord({ id: sampleCall, strictLeadContext: true,
        leadId: 'pre-resolution-id', phone: inbound.from, telnyxCallControlId: sampleCall });
      state.calls = [{ ...callback, transcript: [{ text: 'Sample callback words' }], summary: 'Saved callback summary' }];
    } });
  const result = await f.context.handleAvaInboundRoute(inbound);
  for (const call of [result.call, f.state.calls[0], f.projections[0].record]) {
    assert.equal(call.leadId, 'canonical-profile-id');
    assert.equal(call.provider, 'Telnyx');
    assert.equal(call.script, 'Sample prompt: transfer_jordan');
    assert.equal(call.summary, 'Saved callback summary');
    assert.equal(call.transcript[0].text, 'Sample callback words');
  }
  f.assertPreserved();
});

for (const boundary of ['answer', 'stream']) {
  test(`hangup during ${boundary} prevents later fallback speech and started projection`, async () => {
    const terminal = terminalSample();
    const f = fixture({ lead: { ...sampleLead, motivationScore: 9 },
      [boundary === 'answer' ? 'onAnswer' : 'onStream']: state => { state.calls = [structuredClone(terminal)]; } });
    const result = await f.context.handleAvaInboundRoute(inbound);
    assert.equal(result.result, 'call_already_ended');
    assert.deepEqual(f.state.calls[0], terminal);
    assert.equal(f.spoken.length, 0);
    assert.equal(f.projections.length, 0);
    if (boundary === 'answer') assert.equal(f.streams.length, 0);
    f.assertPreserved();
  });
}

test('an already-ended exact call is not registered, answered or projected again', async () => {
  const terminal = terminalSample();
  const f = fixture({ initialCalls: [terminal],
    onAnswer: () => { throw Error('Ended call must not be answered again'); } });
  const result = await f.context.handleAvaInboundRoute(inbound);
  assert.equal(result.result, 'call_already_ended');
  assert.deepEqual(f.state.calls, [terminal]);
  assert.equal(f.dispatches.length, 0);
  assert.equal(f.streams.length, 0);
  assert.equal(f.projections.length, 0);
  f.assertPreserved();
});

test('a terminal call sharing the phone but not the exact ID cannot block another call', async () => {
  const other = { ...terminalSample(), id: 'v3:other-sample',
    telnyxCallControlId: 'v3:other-sample', phone: inbound.from };
  const f = fixture({ initialCalls: [other] });
  const result = await f.context.handleAvaInboundRoute(inbound);
  assert.equal(result.result, 'live');
  assert.equal(result.call.id, sampleCall);
  assert.deepEqual(f.state.calls[0], other);
  assert.equal(f.streams.length, 1);
  f.assertPreserved();
});

test('a skipped fallback stream is unavailable even if its wrapper reports ok', async () => {
  const f = fixture({ streamSkipped: true, lead: { ...sampleLead, motivationScore: 9 } });
  const result = await f.context.handleAvaInboundRoute(inbound);
  assert.equal(result.result, 'provider_missing');
  assert.equal(f.assistants.length, 0);
  assert.doesNotMatch(f.spoken.map(item => item.text).join(' '), /can keep helping|what can I help/i);
});

const stagingCall = {
  ...inbound, call_leg_id: 'fixture-leg', call_session_id: 'fixture-session',
  connection_id: stagingApp, direction: 'incoming',
};

async function signedEvent(f, type, payload, { unsigned = false } = {}) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const body = JSON.stringify({ data: {
    event_type: type, id: 'fixture-' + type, occurred_at: new Date().toISOString(), payload,
  } });
  const signature = unsigned ? '' : sign(null, Buffer.from(`${timestamp}|${body}`), keys.privateKey).toString('base64');
  return f.context.readTelnyxWebhookRequest({ headers: {
    'telnyx-timestamp': timestamp, 'telnyx-signature-ed25519': signature,
  }, body });
}

async function until(assertion) {
  for (let i = 0; i < 30; i++) {
    const value = assertion();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.fail('Staging bridge did not reach expected state');
}

for (const digit of ['1', '2', '']) {
  test(`signed staging caller ${digit === '1' ? 'opts in' : digit === '2' ? 'declines' : 'times out'}; only opt-in records`, async () => {
    let receiptSaved = false;
    const f = fixture({
      recordingEnabled: true,
      onPersist: state => { receiptSaved ||= Boolean(state.calls[0]?.telnyxRecordingConsentReceipt); },
      onDispatch: endpoint => {
        if (endpoint.endsWith('/record_start')) assert.equal(receiptSaved, true);
      },
    });
    const actions = suffix => f.dispatches.filter(entry => entry.endpoint.endsWith('/' + suffix));
    const initiated = await signedEvent(f, 'call.initiated', stagingCall);
    assert.equal(initiated.ok, true);
    assert.equal(f.context.queueTelnyxRecordingConsentRoute(initiated), true);
    assert.equal(f.context.queueTelnyxRecordingConsentRoute(initiated), true);
    const notice = await until(() => actions('speak')[0]);
    assert.equal(f.streams.length, 0);
    assert.equal(actions('record_start').length, 0);
    assert.equal(f.context.consent.receive(await signedEvent(f, 'call.speak.started', {
      ...stagingCall, client_state: notice.payload.client_state,
    })), true);
    assert.equal(f.context.consent.receive(await signedEvent(f, 'call.speak.ended', {
      ...stagingCall, status: 'completed', client_state: notice.payload.client_state,
    })), true);
    const gather = await until(() => actions('gather_using_speak')[0]);
    const response = { ...stagingCall, status: digit ? 'valid' : 'timeout', digits: digit, client_state: gather.payload.client_state };
    const unsigned = await signedEvent(f, 'call.gather.ended', { ...response, status: 'valid', digits: '1' }, { unsigned: true });
    assert.equal(unsigned.status, 401);
    assert.equal(f.context.consent.receive(unsigned), false);
    assert.equal(actions('record_start').length, 0);
    const verified = await signedEvent(f, 'call.gather.ended', response);
    assert.equal(verified.signature.ok, true);
    assert.equal(f.context.consent.receive(verified), true);
    await until(() => f.state.inboundCallRoutes.length === 1);
    assert.equal(f.context.consent.receive(verified), true);
    assert.equal(f.streams.length, 1);
    assert.equal(actions('speak').length, 1);
    assert.equal(actions('record_start').length, digit === '1' ? 1 : 0);
    assert.equal(receiptSaved, digit === '1');
    if (digit === '1') {
      await f.context.transferTelnyxCall(sampleCall, '+12025550109');
      assert.deepEqual(f.dispatches.slice(-2).map(entry => entry.endpoint.split('/').at(-1)), ['record_stop', 'transfer']);
    }
    f.assertPreserved();
  });
}

test('an unconfirmed recording stop blocks transfer to a new participant', async () => {
  const f = fixture({
    recordingEnabled: true, stopOk: false,
    initialCalls: [{ id: sampleCall, telnyxCallControlId: sampleCall, provider: 'Telnyx', direction: 'inbound',
      status: 'live', telnyxRecordingConsentReceipt: { eventId: 'fixture-opt-in' } }],
  });
  const result = await f.context.transferTelnyxCall(sampleCall, '+12025550109');
  assert.equal(result.ok, false);
  assert.deepEqual(f.dispatches.map(entry => entry.endpoint.split('/').at(-1)), ['record_stop']);
});
