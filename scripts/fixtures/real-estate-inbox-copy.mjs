export const lead = { id: 'inbox-copy-fixture', name: 'Fixture Homeowner', phone: '+12025550142', email: 'homeowner@example.test', dnc: true };
export const thread = { id: 'inbox-copy-thread', leadId: lead.id, title: lead.name, unreadCount: 0,
  channels: ['sms', 'email'], phone: lead.phone, lastMessageAt: '2026-12-02T12:00:00Z' };
export const draft = 'Synthetic property follow-up draft. Do not send.';
const senders = ['sms', 'email'].map(channel => ({ id: `fixture-${channel}`, channel,
  provider: channel === 'sms' ? 'telnyx' : 'instantly', lifecycleStatus: 'active', status: 'active',
  address: channel === 'sms' ? '+12025550143' : 'team@example.test', eligibility: { eligible: true } }));
export function inboxFixture(path) {
  if (path === '/state') return { approvals: [], leads: [lead] };
  if (path === '/api/leads') return { ok: true, leads: [lead], items: [lead] };
  if (path === `/api/leads/${lead.id}/full`) return { ok: true, lead };
  if (path === '/api/conversations') return { ok: true, items: [thread] };
  if (path === `/api/conversations/${thread.id}`) return { ok: true, thread, recipientSummary: { phone: lead.phone, email: lead.email } };
  if (path.includes('recommend')) return { ok: true, recommended: null, reasonCodes: ['dnc_blocked'] };
  if (path === '/api/communication-identities') return { ok: true, items: senders };
  if (path === '/api/phone-numbers') return { ok: true, lines: [{ provider: 'telnyx', phoneNumber: '+12025550143', sms: { sendingAllowed: true } }] };
  return { ok: true, items: [], messages: [], approvals: [], settings: {} };
}
