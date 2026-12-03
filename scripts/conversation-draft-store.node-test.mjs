import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../src/app/components/inbox/conversationDraftStore.ts', import.meta.url), 'utf8');
const code = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const { createConversationDraftRegistry, conversationDraftNamespace, conversationDraftKey, createMemoryDraftNamespaces } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
const scope = { namespace: 'a'.repeat(64), threadId: 'thread-a', leadId: 'lead-a', channel: 'sms', recipient: '+12025550142' };
function storageFixture() {
  const entries = new Map([['unrelated', 'keep'], ['pbk:compose:draft', 'keep legacy']]);
  const storage = { getItem: key => entries.get(key) ?? null, setItem: (key, value) => entries.set(key, value), removeItem: key => entries.delete(key) };
  return { storage, entries, store: createConversationDraftRegistry(() => storage).get(scope) };
}

test('same-tab reload recovers exact text, subject and scheduling fields', () => {
  const { storage, store, entries } = storageFixture();
  const draft = { body: '  Property draft\nUnsent.  ', subject: 'Subject', sendLater: true, scheduledFor: '2027-01-10T10:30' };
  store.update(draft);
  assert.deepEqual(createConversationDraftRegistry(() => storage).get(scope).getSnapshot().draft, draft);
  assert.equal(entries.get('unrelated'), 'keep');
  assert.equal(entries.get('pbk:compose:draft'), 'keep legacy');
});

test('slots isolate connection, lead, thread, recipient and channel without delimiter collisions', () => {
  const { storage, store } = storageFixture();
  store.update({ body: 'Only this SMS slot.' });
  const registry = createConversationDraftRegistry(() => storage);
  for (const patch of [{ namespace: 'b'.repeat(64) }, { leadId: 'lead-b' }, { threadId: 'thread-b' }, { recipient: '+12025550199' }, { channel: 'email' }]) {
    assert.equal(registry.get({ ...scope, ...patch }).getSnapshot().draft.body, '');
  }
  assert.notEqual(conversationDraftKey({ ...scope, threadId: 'a:b', leadId: 'c' }), conversationDraftKey({ ...scope, threadId: 'a', leadId: 'b:c' }));
  assert.equal(conversationDraftKey({ ...scope, recipient: '' }), null);
  assert.equal(conversationDraftKey({ ...scope, leadId: '' }), null);
});

test('credentials only contribute to an opaque context digest, never draft storage', async () => {
  const a = await conversationDraftNamespace('https://fixture.invalid', 'synthetic-auth-a');
  const b = await conversationDraftNamespace('https://fixture.invalid', 'synthetic-auth-b');
  assert.match(a, /^[a-f0-9]{64}$/);
  assert.notEqual(a, b);
  assert.equal(await conversationDraftNamespace('https://fixture.invalid', ''), null);
  const { storage, entries } = storageFixture();
  createConversationDraftRegistry(() => storage).get({ ...scope, namespace: a }).update({ body: 'No credentials here.' });
  assert.ok(!JSON.stringify([...entries]).includes('synthetic-auth'));
});

test('a separate tab storage does not adopt drafts from another tab', () => {
  const one = storageFixture(), two = storageFixture();
  one.store.update({ body: 'First tab only.' });
  assert.equal(two.store.getSnapshot().draft.body, '');
});

test('malformed or foreign saved slots are not adopted or overwritten', () => {
  for (const raw of ['{broken', JSON.stringify({ version: 2 }), JSON.stringify({ version: 1, key: 'foreign', draft: { body: 'Foreign' } })]) {
    const { storage, entries } = storageFixture();
    const key = conversationDraftKey(scope);
    entries.set(key, raw);
    const store = createConversationDraftRegistry(() => storage).get(scope);
    assert.equal(store.getSnapshot().draft.body, '');
    assert.ok(store.getSnapshot().warning);
    store.update({ body: 'New in-memory edit.' });
    assert.equal(entries.get(key), raw);
  }
});

test('denied or quota-limited storage warns but retains manual submission and in-memory duplicate protection', () => {
  for (const mode of ['denied', 'quota']) {
    const registry = createConversationDraftRegistry(() => {
      if (mode === 'denied') throw new Error('Denied');
      return { getItem: () => null, setItem() { throw new Error('Quota'); }, removeItem() { throw new Error('Quota'); } };
    });
    const store = registry.get(scope);
    store.update({ body: 'Keep this work in memory.' });
    assert.equal(store.getSnapshot().draft.body, 'Keep this work in memory.');
    assert.ok(store.getSnapshot().warning);
    const pending = store.beginSubmission();
    assert.ok(pending);
    assert.equal(store.isSubmissionHeld(), true);
    pending.finish(true, false);
    assert.equal(store.beginSubmission(), null);
    assert.equal(registry.get(scope).getSnapshot().draft.body, 'Keep this work in memory.');
  }
});

test('memory-only fallback namespaces never mix connection or authentication contexts', () => {
  const fallback = createMemoryDraftNamespaces();
  assert.equal(fallback.get('connection-a'), fallback.get('connection-a'));
  assert.notEqual(fallback.get('connection-a'), fallback.get('connection-b'));
  const { storage } = storageFixture();
  const registry = createConversationDraftRegistry(() => storage);
  registry.get({ ...scope, namespace: fallback.get('connection-a') }).update({ body: 'Connection A only.' });
  assert.equal(registry.get({ ...scope, namespace: fallback.get('connection-b') }).getSnapshot().draft.body, '');
});

test('uncertain, scheduled and approval-held submissions remain blocked after reload', () => {
  for (const outcome of ['uncertain', 'scheduled', 'approval']) {
    const { storage, store } = storageFixture();
    store.update({ body: `Unsent ${outcome}` });
    const pending = store.beginSubmission();
    assert.ok(pending);
    // Persisted before a response, so renderer loss cannot allow an automatic replay.
    const reloaded = createConversationDraftRegistry(() => storage).get(scope);
    assert.equal(reloaded.isSubmissionHeld(), true);
    assert.equal(reloaded.beginSubmission(), null);
    pending.finish(true, false);
    assert.equal(createConversationDraftRegistry(() => storage).get(scope).isSubmissionHeld(), true);
  }
});

test('successful completion clears exactly the submitted revision and no other slot', () => {
  const { storage, store } = storageFixture();
  const email = createConversationDraftRegistry(() => storage).get({ ...scope, channel: 'email' });
  email.update({ body: 'Email stays.', subject: 'Subject stays.' });
  store.update({ body: 'Submitted SMS' });
  const pending = store.beginSubmission();
  pending.finish(false, true);
  assert.equal(store.getSnapshot().draft.body, '');
  assert.equal(createConversationDraftRegistry(() => storage).get(scope).getSnapshot().draft.body, '');
  assert.equal(email.getSnapshot().draft.body, 'Email stays.');
  assert.equal(email.getSnapshot().draft.subject, 'Subject stays.');
});

test('asynchronous completion never clears newer edits, including an edit-away-and-back', () => {
  for (const newer of ['New revision', 'Original']) {
    const { store } = storageFixture();
    store.update({ body: 'Original' });
    const pending = store.beginSubmission();
    store.update({ body: 'Intermediate edit' });
    store.update({ body: newer });
    pending.finish(false, true);
    pending.finish(false, true);
    assert.equal(store.getSnapshot().draft.body, newer);
    assert.equal(store.isSubmissionHeld(), false);
  }
});

test('a definite non-send releases the hold but keeps text, and older unknown drafts stay held', () => {
  const { store } = storageFixture();
  store.update({ body: 'Unknown earlier submission' });
  store.beginSubmission().finish(true, false);
  store.update({ body: 'Definitely not sent' });
  store.beginSubmission().finish(false, false);
  assert.equal(store.getSnapshot().draft.body, 'Definitely not sent');
  assert.equal(store.isSubmissionHeld(), false);
  store.update({ body: 'Unknown earlier submission' });
  assert.equal(store.isSubmissionHeld(), true);
});

test('subscriptions observe draft and hold changes without emitting unrelated writes', () => {
  const { store } = storageFixture();
  let changes = 0;
  const stop = store.subscribe(() => changes++);
  store.update({ body: 'First' });
  store.beginSubmission().finish(true, false);
  assert.ok(changes >= 2);
  stop();
  const previous = changes;
  store.update({ body: 'Second' });
  assert.equal(changes, previous);
});
