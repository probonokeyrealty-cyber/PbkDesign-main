import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { connectFsboRestartHandoff } from './fsbo-render-restart-handoff.mjs';

function notificationBus() {
  const subscribers = new Set();
  return () => Object.assign(new EventEmitter(), {
    async connect() {},
    async query(sql, params) {
      if (sql.startsWith('LISTEN ')) subscribers.add(this);
      else for (const client of subscribers) client.emit('notification', { payload: params[1] });
    },
  });
}

test('staging replacement waits for the exact predecessor proof and ignores another revision', async () => {
  const client = notificationBus();
  const unrelated = await connectFsboRestartHandoff(client(), { instance: 'srv-unrelated', revision: 'older' });
  unrelated.serve(() => assert.fail('unrelated revision received the request'));
  const predecessor = await connectFsboRestartHandoff(client(), { instance: 'srv-old', revision: 'fixture' });
  const proof = { auditTip: 'fixture', reservations: [1, 3, 5, 7, 9, 11] };
  predecessor.serve(async target => { assert.equal(target, 'srv-new'); return proof; });
  const replacement = await connectFsboRestartHandoff(client(), { instance: 'srv-new', revision: 'fixture' });
  assert.deepEqual(await replacement.request(), proof);
});
