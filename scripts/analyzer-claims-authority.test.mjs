import { expect, test } from '@jest/globals';
import { validateProviderActionAuthorization, createProviderActionBinding, validateNegotiationApproval } from './provider-action-authorization.mjs';
import { reviewSavedAnalyzer } from './saved-analyzer-review.mjs';
import { hashAnalyzerContext } from './agent-context-resolver.mjs';
import { profile, scope, asOf } from './fixtures/analyzer-claims.mjs';
test('real review proof is neither provider-action approval nor negotiation authority', async () => {
  const result = await reviewSavedAnalyzer({ staffScope: scope, enabled: true, leadId: 'lead-fixture', asOf }, {
    now: () => 0, store: { readProfile: async () => profile(), recordSnapshot: async c => ({ contextId: c.contextId, contextHash: hashAnalyzerContext(c) }) },
  });
  const params = { leadId: 'lead-fixture', body: 'Synthetic only' }, now = Date.parse(asOf);
  for (const approval of [null, result.verification, { ...result.verification, status: 'approved', type: 'provider-action', approvalAction: 'telnyx_sms' }]) {
    expect(validateProviderActionAuthorization({ approval, toolName: 'telnyx_sms', params, now })).toMatchObject({ ok: false, providerAttempted: false });
    expect(validateNegotiationApproval({ approval, leadId: 'lead-fixture', finalOffer: 1, now })).toBe(false);
  }
  const approval = { id: 'fixture-approval', createdAt: asOf, type: 'provider-action', status: 'approved', approvalAction: 'telnyx_sms', metadata: { executionParams: params } };
  approval.metadata.actionBinding = createProviderActionBinding({ approvalId: approval.id, createdAt: asOf, toolName: 'telnyx_sms', params, contextHash: 'original-context' });
  for (const patch of [{ contextHash: result.verification.contextHash }, { toolName: 'telnyx_call' }, { params: { ...params, body: 'Different' } }]) {
    expect(validateProviderActionAuthorization({ approval, toolName: 'telnyx_sms', params, now, contextHash: 'original-context', ...patch })).toMatchObject({ ok: false, providerAttempted: false });
  }
});
