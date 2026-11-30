import { readPhoneTtsAudio } from './ava-phone-latency.mjs';

export async function synthesizeFishPhoneAudio({
  text, apiKey, voiceId, onFirstAudio, fetchImpl = fetch, timeoutMs = 2300,
}) {
  const response = await fetchImpl('https://api.fish.audio/v1/tts', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      model: 's2.1-pro',
    },
    body: JSON.stringify({
      text, reference_id: voiceId, format: 'mp3', sample_rate: 44100, mp3_bitrate: 128, latency: 'low',
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error(`Fish Audio returned HTTP ${response.status}.`);
  }

  let firstAudio = false;
  const bytes = await readPhoneTtsAudio(response, () => {
    firstAudio = true;
    onFirstAudio?.();
  });
  const hasMp3Header = bytes.subarray(0, 3).toString('ascii') === 'ID3' ||
    (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
  if (!hasMp3Header) throw new Error('Fish Audio did not return MP3 audio.');
  if (!firstAudio) onFirstAudio?.();
  return bytes;
}
