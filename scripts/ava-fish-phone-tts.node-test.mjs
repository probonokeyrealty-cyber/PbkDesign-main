import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { synthesizeFishPhoneAudio } from './ava-fish-phone-tts.mjs';

test('passes only the approved reply and voice to Fish and reads MP3 bytes', async () => {
  const mp3 = Buffer.from([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
  let sawAudio = false;
  const result = await synthesizeFishPhoneAudio({
    text: 'Your latest asking price is $215,000.',
    apiKey: 'test-credential',
    voiceId: 'test-voice',
    onFirstAudio: () => { sawAudio = true; },
    fetchImpl: async (url, init) => {
      assert.equal(url, 'https://api.fish.audio/v1/tts');
      assert.equal(init.headers.model, 's2.1-pro');
      assert.equal(init.method, 'POST');
      assert.deepEqual(JSON.parse(init.body), {
        text: 'Your latest asking price is $215,000.',
        reference_id: 'test-voice',
        format: 'mp3',
        sample_rate: 44100,
        mp3_bitrate: 128,
        latency: 'low',
      });
      return new Response(mp3);
    },
  });
  assert.deepEqual(result, mp3);
  assert.equal(sawAudio, true);
});

test('rejects failed or invalid responses before yielding any audio for playback', async () => {
  const config = { text: 'Synthetic reply', apiKey: 'test-credential', voiceId: 'test-voice' };
  await assert.rejects(synthesizeFishPhoneAudio({
    ...config, fetchImpl: async () => new Response('provider unavailable', { status: 503 }),
  }), /503/);
  await assert.rejects(synthesizeFishPhoneAudio({
    ...config, fetchImpl: async () => new Response('not audio'),
  }), /MP3/);
});

test('only a Fish staff permit uses Fish and a synthesis failure falls back once', async () => {
  const source = readFileSync(new URL('./openclaw-local-server.mjs', import.meta.url), 'utf8');
  const start = source.indexOf('async function sendAvaPhoneReplyAudio(');
  const end = source.indexOf('async function speakAvaPhoneReplyByCallId(', start);
  const attempts = [];
  let fishFails = false;
  let stale = false;
  const runtime = vm.createContext({
    Date, WebSocket: { OPEN: 1 },
    AVA_STAFF_VOICE_QA_PHONE: 'staff-fixture', FISH_STAFF_PHONE_TTS_ENABLED: true,
    FISH_PHONE_TTS_API_KEY: 'fixture', FISH_PHONE_TTS_VOICE_ID: 'fixture',
    TELNYX_BIDIRECTIONAL_MEDIA_MODE: 'mp3', TELNYX_ELEVENLABS_MEDIA_REPLY_MIN_MS: 0,
    sanitizeAvaSpokenOutput: (text) => text,
    recordCallTrace: () => {},
    isTelnyxTtsReplyStale: () => ({ stale, result: 'stale_turn' }),
    synthesizeFishPhoneAudio: async ({ onFirstAudio }) => {
      attempts.push('fish');
      if (fishFails) throw new Error('upstream');
      onFirstAudio();
      return Buffer.from('audio');
    },
    sendElevenLabsTtsToTelnyxMediaStream: async () => {
      attempts.push('elevenlabs');
      return { ok: true };
    },
  });
  vm.runInContext(source.slice(start, end), runtime);
  const session = { streamId: 'stream', telnyxMediaSocket: { readyState: 1, send: () => attempts.push('play') } };
  const staff = { ...session, staffVoiceQa: { phone: 'staff-fixture', ttsProvider: 'fish' } };

  await runtime.sendAvaPhoneReplyAudio(session, 'Baseline');
  assert.deepEqual(attempts.splice(0), ['elevenlabs']);
  assert.equal((await runtime.sendAvaPhoneReplyAudio(staff, 'Synthetic reply')).provider, 'Fish Audio');
  assert.deepEqual(attempts.splice(0), ['fish', 'play']);
  stale = true;
  assert.equal((await runtime.sendAvaPhoneReplyAudio(staff, 'Outdated reply')).skipped, true);
  assert.deepEqual(attempts.splice(0), ['fish']);
  stale = false;
  fishFails = true;
  assert.equal((await runtime.sendAvaPhoneReplyAudio(staff, 'Fallback reply')).ok, true);
  assert.deepEqual(attempts, ['fish', 'elevenlabs']);
});
