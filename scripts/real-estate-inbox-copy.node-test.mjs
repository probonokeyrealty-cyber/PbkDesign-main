import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const composer = read('src/app/components/inbox/ConversationComposer.tsx');
const ast = ts.createSourceFile('composer.tsx', composer, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const names = ['getOutboxSendTone', 'buildOutboxSendOutcome', 'explainRecommendationGuard', 'ComposerOutcomeBanner'];
const functions = ast.statements.filter(node => ts.isFunctionDeclaration(node) && names.includes(node.name?.text));
assert.equal(functions.length, names.length);
const code = ts.transpileModule(functions.map(node => node.getText(ast)).join('\n'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
}).outputText;
const icon = () => React.createElement('i');
const { buildOutboxSendOutcome, explainRecommendationGuard, ComposerOutcomeBanner } =
  new Function('React', 'CheckCircle2', 'AlertTriangle', `${code}\nreturn { ${names.join(', ')} };`)(React, icon, icon);

test('acceptance source stays available in a closed, escaped receipt disclosure', () => {
  const outcome = buildOutboxSendOutcome({ channel: 'sms', outbox: { status: 'sent', provider: 'Fixture <sender>' } });
  const html = renderToStaticMarkup(React.createElement(ComposerOutcomeBanner, { outcome, label: 'send result', onDismiss() {} }));
  assert.ok(html.includes('<details><summary>Source details</summary><small>Fixture &lt;sender&gt;</small></details>'));
  assert.ok(!html.includes('<details open'));
  assert.ok(html.includes('Delivery is not confirmed.'));
});

test('accepted SMS and email remain distinct from confirmed delivery', () => {
  for (const channel of ['sms', 'email']) {
    const result = buildOutboxSendOutcome({ channel, outbox: { status: 'sent', provider: 'fixture-sender' } });
    assert.equal(result.tone, 'success');
    assert.equal(result.title, `${channel === 'sms' ? 'SMS' : 'Email'} accepted for sending`);
    assert.equal(result.detail, 'The sending service accepted the message. Delivery is not confirmed.');
    assert.equal(result.source, 'fixture-sender');
  }
});

test('missing, queued and approval evidence cannot produce a success outcome', () => {
  for (const outbox of [undefined, {}, { status: 'queued' }, { status: 'queued_for_approval' }, { status: 'scheduled' }]) {
    assert.equal(buildOutboxSendOutcome({ channel: 'sms', outbox }), null);
  }
  for (const outbox of [{ status: 'failed' }, { status: 'unknown', retryable: true }]) {
    const result = buildOutboxSendOutcome({ channel: 'sms', outbox });
    assert.equal(result.tone, outbox.status === 'failed' ? 'error' : 'warning');
    assert.equal(result.title, 'Send unconfirmed');
    assert.equal(result.detail, 'Delivery was not confirmed. Check the conversation before sending another message.');
  }
  assert.equal(buildOutboxSendOutcome({ channel: 'sms', outbox: { status: 'failed', error: 'Consent missing.' } }).detail,
    'Consent missing. Check the conversation before sending another message.');
});

test('contact and sender guards retain their reasons without exposing transport terms', () => {
  assert.equal(explainRecommendationGuard(['dnc_blocked']), 'This seller is marked do not contact.');
  assert.match(explainRecommendationGuard(['consent_missing']), /Verified SMS consent is required/);
  assert.equal(explainRecommendationGuard(['no_eligible_sender']), 'No eligible sender is connected for this channel.');
  assert.equal(explainRecommendationGuard([]), 'No sender was approved for this channel.');
  assert.equal(explainRecommendationGuard(['sender_inactive']), 'No sender was approved: sender inactive.');
});

test('draft clearing, approval holds and recipient review remain in place', () => {
  assert.ok(composer.includes('hold = approvalRequired || Boolean(response.scheduled) || !providerAccepted;'));
  assert.ok(composer.includes('submission.finish(hold, clearAcceptedRevision)'));
  assert.ok(composer.includes('draftStore.beginSubmission()'));
  const store = read('src/app/components/inbox/conversationDraftStore.ts');
  assert.ok(store.includes('snapshot.revision === revision'));
  assert.ok(composer.includes('This message will not send unless it is approved.'));
  assert.ok(composer.includes('source: outboxOutcome?.source'));
  assert.ok(composer.includes('<summary>Source details</summary>'));
  assert.ok(composer.includes('No sending confirmation was returned. Check the conversation before sending another message.'));
  assert.ok(!composer.includes('Add a canonical'));
  assert.ok(!composer.includes('The bridge sends only'));
});

test('new conversations and timeline use familiar language without claiming a send', () => {
  const dialog = read('src/app/components/inbox/NewConversationDialog.tsx');
  const timeline = read('src/app/components/inbox/ConversationTimeline.tsx');
  assert.ok(dialog.includes('Seller conversation'));
  assert.ok(dialog.includes('Opening a conversation does not send a message.'));
  assert.ok(!dialog.includes('create a canonical lead'));
  assert.ok(timeline.includes('The original record will stay with your connected account.'));
  assert.ok(timeline.includes('You can undo the'));
  assert.ok(timeline.includes('Call summary is not available yet.'));
  assert.ok(timeline.includes('No activity has been received for this conversation yet.'));
  assert.ok(!timeline.includes('No canonical phone'));
  assert.ok(timeline.includes('restoreConversationEventRequest'));
});
