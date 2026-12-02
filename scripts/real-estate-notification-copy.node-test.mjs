import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
function loadFunctions(path, names) {
  const source = read(path);
  const ast = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const functions = ast.statements.filter(node => ts.isFunctionDeclaration(node) && names.includes(node.name?.text));
  assert.equal(functions.length, names.length);
  const code = ts.transpileModule(functions.map(node => node.getText(ast)).join('\n'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return new Function(`${code}\nreturn { ${names.join(', ')} };`)();
}
const { formatRuntimeStatus, formatApprovalLabel } = loadFunctions('src/app/routes/Inbox.tsx', ['formatRuntimeStatus', 'formatApprovalLabel']);
const { getCampaignHoldAction } = loadFunctions('src/app/routes/Campaigns.tsx', ['getCampaignHoldAction']);

test('missing delivery evidence never implies the message was sent', () => {
  for (const value of [undefined, null, '', '   ']) {
    assert.equal(formatRuntimeStatus(value), 'Delivery not confirmed');
  }
});

test('known message states retain their distinct meaning', () => {
  for (const [value, label] of Object.entries({
    provider_missing: 'Sending needs setup', queued: 'Queued to send',
    queued_for_approval: 'Queued for approval', scheduled: 'Scheduled', sent: 'Sent',
    received: 'New reply', unread: 'New reply', failed: 'Delivery failed',
    approved: 'Approved', rejected: 'Declined', pending: 'In progress',
  })) assert.equal(formatRuntimeStatus(value), label, value);
  assert.equal(formatApprovalLabel('provider_action'), 'Connected account action');
  assert.equal(formatApprovalLabel('updateCRM'), 'Update lead details');
});

test('campaign pause and resume remain approval requests rather than completed actions', () => {
  const pause = getCampaignHoldAction('active'), resume = getCampaignHoldAction('paused');
  assert.equal(pause.action, 'campaign_pause');
  assert.equal(resume.action, 'campaign_resume');
  assert.equal(pause.label, 'Request pause');
  assert.equal(resume.label, 'Request restart');
  assert.equal(pause.toastDesc, 'The pause request needs approval before outreach can be paused.');
  assert.equal(resume.toastDesc, 'The restart request needs approval before outreach can resume.');
});

test('callback notices distinguish PBK reminders from confirmed calendar bookings', () => {
  const panel = read('src/app/components/CallFloorPanel.tsx');
  assert.ok(panel.includes('Callback added to PBK'));
  assert.ok(panel.includes('A calendar booking has not been confirmed.'));
  for (const old of ['bridge appointment queue', 'existing lead snapshot', 'does not expose notifications']) {
    assert.ok(!panel.includes(old), old);
  }
  assert.ok(panel.includes('undo: () => restoreScheduledCall(item)'));
  assert.ok(panel.includes('Notification.requestPermission()'));
});

test('campaign instructions are business-first and retain approval and billing caveats', () => {
  const campaign = read('src/app/routes/Campaigns.tsx');
  for (const old of ['approval-gated through the bridge', 'bridge campaign and approval',
    'not from prototype samples', 'campaign bridge using channel', 'bridge may begin outreach',
    'selected bridge lead-source count']) assert.ok(!campaign.includes(old), old);
  assert.ok(campaign.includes('Outreach still requires approval.'));
  assert.ok(campaign.includes('Actual charges are determined by your connected account when outreach is sent.'));
  const calendar = read('src/app/routes/CalendarWorkspace.tsx');
  assert.ok(calendar.includes('Check Source details before relying on overlap checks.'));
  assert.ok(calendar.includes("confirmed: 'Confirmed', proposed: 'Proposed'"));
  assert.ok(calendar.includes("practice: 'Practice'"));
});
