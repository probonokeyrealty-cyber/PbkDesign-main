import assert from 'node:assert/strict';
import test from 'node:test';
import { isAvaStopContactRequest } from './ava-response-guard.mjs';
import { createAvaStaffVoiceTurnBuffer, planStaffAvaPriceTurn, renderStaffAvaPriceRecall } from './ava-staff-voice-turn.mjs';

test('scheduling and unrelated remarks get a fixed rehearsal response', () => {
  for (const line of ['Can you do 8 PM tomorrow?', 'What property are you calling about?', 'Schedule me Tuesday at 7']) {
    const plan = planStaffAvaPriceTurn(line, 215000);
    assert.equal(plan.type, 'redirect');
    assert.equal(plan.price, 215000);
    assert.doesNotMatch(plan.text, /8 PM|Tuesday|appointment|schedule/i);
  }
});

test('recall accepts only a model token matching the latest price the caller supplied', () => {
  let plan = planStaffAvaPriceTurn('My asking price is $230,000.');
  assert.equal(plan.price, 230000);
  plan = planStaffAvaPriceTurn('Actually, my asking price is $215,000.', plan.price);
  assert.equal(plan.price, 215000);
  plan = planStaffAvaPriceTurn('Can you repeat my corrected asking price?', plan.price);
  assert.match(renderStaffAvaPriceRecall(plan, 'PRICE 215000').text, /\$215,000/);
  assert.equal(renderStaffAvaPriceRecall(plan, 'PRICE 215000').verified, true);
  for (const invalid of ['PRICE 230000', 'PRICE 215000. Can you do 8 PM?', 'Could you meet tomorrow?']) {
    const result = renderStaffAvaPriceRecall(plan, invalid);
    assert.equal(result.verified, false);
    assert.doesNotMatch(result.text, /meet|tomorrow|8 PM|\$230,000/i);
  }
});

test('accepts an adjacent amount after a split asking-price statement', () => {
  const prefix = planStaffAvaPriceTurn('My asking price my asking price is', 230000);
  assert.equal(prefix.type, 'await_amount');
  assert.equal(planStaffAvaPriceTurn('215,000.', prefix.price).type, 'redirect');
  const amount = planStaffAvaPriceTurn('215,000.', prefix.price, prefix.type === 'await_amount');
  assert.equal(amount.type, 'statement');
  assert.equal(amount.price, 215000);
  assert.equal(amount.historyText, 'My asking price is $215,000.');
  assert.equal(planStaffAvaPriceTurn('8 PM', prefix.price, true).type, 'redirect');
});

function fixture() {
  const callbacks = new Map();
  const results = [];
  const buffer = createAvaStaffVoiceTurnBuffer((packet, result) => results.push({ packet, ...result }), {
    setTimeout(fn, delay) {
      const id = Symbol();
      callbacks.set(id, { fn, delay });
      return id;
    },
    clearTimeout(id) { callbacks.delete(id); },
  });
  return {
    buffer,
    results,
    quiet() { [...callbacks.values()].find(item => item.delay === 700)?.fn(); },
  };
}

test('only committed fragments can form the corrected asking-price turn', () => {
  const { buffer, results, quiet } = fixture();
  buffer.append({ start: 5 }, { transcript: 'Actually, my asking price is', isFinal: true });
  assert.equal(buffer.append({ start: 6 }, { transcript: '$230,000' }), false);
  buffer.append({ start: 6 }, { transcript: '$215,000.', isFinal: true, speechFinal: true });
  assert.equal(results.length, 0);
  quiet();
  assert.equal(results[0].transcript, 'Actually, my asking price is $215,000.');
  assert.equal(results[0].speechFinal, true);
});

test('adjacent finals preserve a split opt-out, with no duplicate segment', () => {
  const { buffer, results, quiet } = fixture();
  buffer.append({ start: 2 }, { transcript: 'Please stop', speechFinal: true });
  buffer.append({ start: 2 }, { transcript: 'Please stop', isFinal: true });
  buffer.append({ start: 3 }, { transcript: 'contacting me.', speechFinal: true });
  quiet();
  assert.equal(results.length, 1);
  assert.equal(results[0].transcript, 'Please stop contacting me.');
  assert(isAvaStopContactRequest(results[0].transcript));
});

test('ending a session clears pending turns', () => {
  const { buffer, results, quiet } = fixture();
  buffer.append({ start: 2 }, { transcript: 'Hello?', speechFinal: true });
  buffer.clear();
  quiet();
  assert.equal(results.length, 0);
});

test('hangup flushes a pending final opt-out exactly once', () => {
  const { buffer, results, quiet } = fixture();
  buffer.append({ start: 2 }, { transcript: 'Please stop', isFinal: true });
  buffer.append({ start: 3 }, { transcript: 'calling me.', isFinal: true });
  buffer.flush();
  quiet();
  buffer.flush();
  assert.equal(results.length, 1);
  assert(isAvaStopContactRequest(results[0].transcript));
});

test('unpunctuated price fragments cannot hide an opt-out or turn a temporary request into one', () => {
  for (const [suffix, expected] of [['contacting me', true], ['calling tomorrow', false]]) {
    const { buffer, results } = fixture();
    buffer.append({ start: 0 }, { transcript: 'My asking price is 215000', isFinal: true });
    buffer.append({ start: 1 }, { transcript: 'Please stop', isFinal: true });
    buffer.append({ start: 2 }, { transcript: suffix, isFinal: true });
    buffer.flush();
    assert.equal(isAvaStopContactRequest(results[0].transcript), expected);
  }
});

test('the short correction and repeat phrases from the rehearsal work in context', () => {
  const correction = planStaffAvaPriceTurn("Actually, it's $215,000.", 230000);
  assert.equal(correction.type, 'statement');
  assert.equal(correction.price, 215000);
  const recall = planStaffAvaPriceTurn('Please repeat it.', correction.price);
  assert.equal(recall.type, 'recall');
  assert.equal(renderStaffAvaPriceRecall(recall, 'PRICE 215000').verified, true);
  assert.equal(planStaffAvaPriceTurn('Please repeat it.', null).type, 'redirect');
  assert.equal(planStaffAvaPriceTurn("Actually, it's 8 PM.", 230000).type, 'redirect');
});
