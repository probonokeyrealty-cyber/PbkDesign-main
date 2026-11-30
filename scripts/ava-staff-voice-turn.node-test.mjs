import assert from 'node:assert/strict';
import test from 'node:test';
import { isAvaStopContactRequest } from './ava-response-guard.mjs';
import { createAvaStaffVoiceTurnBuffer } from './ava-staff-voice-turn.mjs';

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
