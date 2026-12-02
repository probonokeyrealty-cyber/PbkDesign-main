import assert from 'node:assert/strict';
import test from 'node:test';
import { assertInterruptedAudit } from './fsbo-render-replica-crash.mjs';

test('an interrupted reservation reaches the existing audit tip without a fabricated outcome', () => {
  const baseline = { auditRows: 1, auditTip: 'prior-tip' };
  const prior = { id: '1', event_hash: 'prior-tip' };
  const start = { id: '2', phase: 'started', event: { type: 'fsbo.search.started' },
    previous_hash: 'prior-tip', event_hash: 'start-tip' };
  assert.deepEqual(assertInterruptedAudit(baseline, { rows: [prior, start], tip: 'start-tip' }),
    { auditRows: 2, auditTip: 'start-tip', reservationId: '2', phase: 'started' });
  assert.throws(() => assertInterruptedAudit(baseline, { rows: [prior, start, { phase: 'finished' }], tip: 'extra' }));
  assert.throws(() => assertInterruptedAudit(baseline, {
    rows: [prior, { ...start, previous_hash: 'wrong' }], tip: 'start-tip',
  }));
});
