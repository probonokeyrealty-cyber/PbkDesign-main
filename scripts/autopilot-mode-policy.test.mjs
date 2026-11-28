import assert from 'node:assert/strict';
import { test } from '@jest/globals';
import { getAutopilotDispatch, isEligibleOneToOneAutomation, normalizeOperatingMode } from './autopilot-mode-policy.mjs';
import { validateProviderActionSafety } from './safety-validator.mjs';

const passed = { result: 'safety_passed', providerWrite: true, approvalRequired: true };
const decide = (mode, toolName, overrides = {}) =>
  getAutopilotDispatch({ mode, toolName, safety: passed, ...overrides });

test('keeps existing mode values and rejects unknown settings', () => {
  for (const mode of ['approval', 'manual', 'autopilot', 'off', 'autopilot_no_texts', 'autopilot_full']) {
    assert.equal(normalizeOperatingMode(mode), mode);
  }
  assert.equal(normalizeOperatingMode('full-ish'), 'approval');
  assert.equal(decide('autopilot', 'telnyx_sms'), 'legacy');
});

test('Off permits explicit one-to-one manual sends but keeps calls approval-backed', () => {
  for (const name of ['telnyx_sms', 'sendColdEmail']) {
    assert.equal(decide('off', name, { operatorSend: true, verifiedSmsConsent: true }), 'execute');
    assert.equal(decide('off', name, { eligibleAutomation: true }), 'draft');
  }
  assert.equal(decide('off', 'telnyx_call', { operatorSend: true }), 'approval');
});

test('No Texts drafts both automated and operator SMS without creating a send approval', () => {
  assert.equal(decide('autopilot_no_texts', 'telnyx_sms', { eligibleAutomation: true }), 'draft');
  assert.equal(decide('autopilot_no_texts', 'send_verification_sms'), 'draft');
  assert.equal(decide('autopilot_no_texts', 'telnyx_sms', { operatorSend: true }), 'draft');
  assert.equal(decide('autopilot_no_texts', 'telnyx_sms', { forceApproval: true }), 'draft');
  assert.equal(decide('autopilot_no_texts', 'sendColdEmail', { eligibleAutomation: true }), 'execute');
});

test('Full requires a server-verified eligible one-to-one send', () => {
  assert.equal(decide('autopilot_full', 'telnyx_sms', { eligibleAutomation: true, verifiedSmsConsent: true }), 'execute');
  assert.equal(decide('autopilot_full', 'telnyx_sms'), 'approval');
  for (const name of ['telnyx_call', 'sendDocuSign', 'send_verification_sms', 'launch_campaign', 'admin_update_env_var']) {
    assert.equal(decide('autopilot_full', name, { eligibleAutomation: true, operatorSend: true }), 'approval');
  }
});

test('a signed manual text still needs approval when consent is missing or under review', () => {
  for (const consentStatus of [undefined, 'unknown', 'pending', 'needs_review', 'unverified']) {
    const safety = validateProviderActionSafety('telnyx_sms', {
      source: 'unified_conversation_manual', manual: true, manualSend: true, consentStatus,
    });
    assert.equal(safety.result, 'safety_passed');
    for (const mode of ['off', 'autopilot_full']) {
      assert.equal(decide(mode, 'telnyx_sms', { operatorSend: true, safety }), 'approval');
    }
  }
  assert.equal(decide('autopilot_full', 'telnyx_sms', { eligibleAutomation: true }), 'approval');
  assert.equal(decide('autopilot_full', 'telnyx_sms', { operatorSend: true, verifiedSmsConsent: true }), 'execute');
});

test('automation fails closed on unverified consent, DNC, or an unavailable send window', () => {
  const ready = { consentStatus: 'verified', timezone: 'America/Los_Angeles', dncBlocked: false, inSendWindow: () => true };
  assert.equal(isEligibleOneToOneAutomation(ready), true);
  for (const update of [
    { consentStatus: 'unknown' }, { consentStatus: 'revoked' }, { dncBlocked: true },
    { dncBlocked: undefined }, { timezone: '' }, { timezone: 'invalid' }, { inSendWindow: () => false },
  ]) {
    assert.equal(isEligibleOneToOneAutomation({ ...ready, ...update }), false);
  }
});

test('no mode bypasses a safety block, missing result, or forced approval', () => {
  const ready = { operatorSend: true, eligibleAutomation: true, verifiedSmsConsent: true };
  for (const mode of ['off', 'autopilot_no_texts', 'autopilot_full']) {
    assert.equal(decide(mode, 'telnyx_sms', { ...ready, safety: { blocked: true } }), 'blocked');
    for (const tool of ['sendColdEmail', ...(mode === 'autopilot_no_texts' ? [] : ['telnyx_sms'])]) {
      assert.equal(decide(mode, tool, { ...ready, safety: null }), 'approval');
      assert.equal(decide(mode, tool, { ...ready, forceApproval: true }), 'approval');
      assert.equal(decide(mode, tool, { ...ready, safety: { ...passed, warnings: ['review'] } }), 'approval');
    }
  }
});
