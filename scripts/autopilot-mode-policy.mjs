export const OPERATING_MODES = [
  'manual', 'approval', 'autopilot',
  'off', 'autopilot_no_texts', 'autopilot_full',
];

export function normalizeOperatingMode(value) {
  const mode = String(value ?? '').trim().toLowerCase();
  return OPERATING_MODES.includes(mode) ? mode : 'approval';
}

export function hasVerifiedConversationConsent(status) {
  return ['true', 'yes', 'valid', 'granted', 'consented', 'opted_in', 'verified'].includes(status);
}

export function isEligibleOneToOneAutomation({ consentStatus, timezone, dncBlocked, inSendWindow }) {
  if (dncBlocked !== false || !timezone || !hasVerifiedConversationConsent(consentStatus)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
    return inSendWindow() === true;
  } catch {
    return false;
  }
}

export function getAutopilotDispatch({ mode, toolName, safety, forceApproval, operatorSend, eligibleAutomation, verifiedSmsConsent }) {
  if (!['off', 'autopilot_no_texts', 'autopilot_full'].includes(mode)) return 'legacy';
  if (safety?.blocked) return 'blocked';

  const sms = toolName === 'telnyx_sms' || toolName === 'send_verification_sms';
  const email = toolName === 'sendColdEmail';
  if ((sms && mode === 'autopilot_no_texts') || (mode === 'off' && !operatorSend && (sms || email))) {
    return 'draft';
  }
  if (safety?.result !== 'safety_passed' || forceApproval || safety.warnings?.length) return 'approval';
  if (toolName === 'telnyx_sms' && verifiedSmsConsent !== true) return 'approval';
  const oneToOne = toolName === 'telnyx_sms' || email;
  if (oneToOne && (operatorSend || (mode !== 'off' && eligibleAutomation))) return 'execute';
  return 'approval';
}
