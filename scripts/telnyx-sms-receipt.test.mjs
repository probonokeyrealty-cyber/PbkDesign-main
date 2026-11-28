import { expect, jest, test } from '@jest/globals';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const bridge = readFileSync(new URL('./openclaw-local-server.mjs', import.meta.url), 'utf8');
const start = bridge.indexOf('async function matchStoredOutboundTelnyxSms(');
const end = bridge.indexOf('async function searchAvailableTelnyxNumbers(', start);
const id = 'stored-telnyx-message';
const record = {
  providerMessageId: id, leadId: 'exact-saved-lead', provider: 'Telnyx',
  channel: 'sms', direction: 'outbound', body: 'QA test', fromPhone: '+12025550101', toPhone: '+12025550102',
};

test.each(['valid', 'wrong-recipient', 'duplicate-local-record', 'wrong-lead'])('SMS repair is bound to one stored message and a carrier GET (%s)', async (mode) => {
  const pool = {};
  const store = {};
  const fireTelnyxRequest = jest.fn(async () => ({
    ok: true,
    body: { data: {
      id, direction: 'outbound', from: { phone_number: record.fromPhone },
      to: [{ phone_number: mode === 'wrong-recipient' ? '+12025550103' : record.toPhone, status: 'sent' }],
    } },
  }));
  const projectTelnyxSmsReceipt = jest.fn(async () => ({
    result: 'conversation_receipt_projected', thread: { id: 'thread-1' }, event: { id: 'event-1', status: 'sent' },
  }));
  const reconcile = vm.runInNewContext(bridge.slice(start, end) + '\nreconcileStoredTelnyxSms', {
    state: {
      messages: mode === 'duplicate-local-record' ? [record, { ...record }] : [record],
      approvals: [{
        id: 'approval-1', status: 'approved', type: 'provider-action', approvalAction: 'telnyx_sms',
        leadId: mode === 'wrong-lead' ? 'different-lead' : record.leadId,
        metadata: { executionParams: record },
      }],
    },
    getPgPool: () => pool,
    createConversationStore: () => store,
    normalizePhone: (number) => number,
    fireTelnyxRequest,
    projectTelnyxSmsReceipt,
  });
  const result = await reconcile(id, 'approval-1');
  if (mode === 'duplicate-local-record') {
    expect(result.result).toBe('unique_stored_sms_required');
    expect(fireTelnyxRequest).not.toHaveBeenCalled();
    expect(projectTelnyxSmsReceipt).not.toHaveBeenCalled();
    return;
  }
  if (mode === 'wrong-lead') {
    expect(result.result).toBe('exact_sms_approval_binding_required');
    expect(fireTelnyxRequest).not.toHaveBeenCalled();
    return;
  }
  expect(fireTelnyxRequest).toHaveBeenCalledTimes(1);
  expect(fireTelnyxRequest).toHaveBeenCalledWith('GET', '/messages/' + id, undefined);
  if (mode === 'wrong-recipient') {
    expect(result.result).toBe('telnyx_receipt_identity_mismatch');
    expect(projectTelnyxSmsReceipt).not.toHaveBeenCalled();
    return;
  }
  expect(projectTelnyxSmsReceipt).toHaveBeenCalledWith(store, record, 'sent', undefined);
  expect(result).toMatchObject({ ok: true, providerMessageId: id, threadId: 'thread-1', deliveryStatus: 'sent' });
});

test('an outbound carrier webhook updates only the existing message even when the phone belongs to another lead', async () => {
  const methodStart = bridge.indexOf('  async telnyx_sms(params = {}) {');
  const methodEnd = bridge.indexOf('  async send_verification_sms(', methodStart);
  const stored = { ...record, id, status: 'sent', deliveryStatus: 'sent' };
  const persistUnifiedMessageRecord = jest.fn(async () => true);
  const findLeadContext = jest.fn(() => { throw new Error('Phone lookup must not run for outbound receipts'); });
  const ctx = vm.createContext({
    state: { messages: [stored] }, normalizePhone: (number) => number,
    persistUnifiedMessageRecord, findLeadContext, recordToolUse: () => {},
    queryPgRows: async (_sql, [messageId]) => ({
      ok: true,
      rows: messageId === 'old-message'
        ? [{ ...stored, id: messageId, status: 'delivered', payload: { deliveryStatus: 'sent' } }]
        : [],
    }),
    isoNow: () => '2026-11-28T12:00:00Z',
    upsertMessage: (state, message) => { state.messages[0] = message; },
    persistState: async () => {},
  });
  const telnyxSms = vm.runInContext(
    bridge.slice(start, end) + '\n({' + bridge.slice(methodStart, methodEnd) + '}).telnyx_sms', ctx
  );
  const webhook = { _fromTelnyxWebhook: true, direction: 'outbound', providerMessageId: id,
    from: record.fromPhone, to: record.toPhone, status: 'delivered', leadId: 'wrong-lead', body: 'other' };
  expect((await telnyxSms(webhook)).message).toMatchObject({
    leadId: record.leadId, body: record.body, deliveryStatus: 'delivered',
  });
  expect((await telnyxSms({ ...webhook, status: 'sent' })).skipped).toBe(true);
  expect((await telnyxSms({ ...webhook, providerMessageId: 'unknown' })).skipped).toBe(true);
  expect((await telnyxSms({ ...webhook, providerMessageId: 'old-message', status: 'sent' })).skipped).toBe(true);
  expect(findLeadContext).not.toHaveBeenCalled();
  expect(persistUnifiedMessageRecord).toHaveBeenCalledTimes(1);
});
