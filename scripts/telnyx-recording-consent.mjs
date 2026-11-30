import { randomUUID } from 'node:crypto';

const disclosure = 'This is Probono Key Realty. With your permission, we would record the rest of this call so our team can review it and follow up. You can continue without a recording.';
const statePrefix = 'pbk-recording-consent:';

export function createTelnyxRecordingConsent({
  connectionId, send, save, isLive, now = Date.now, timeoutMs = 30_000,
}) {
  const pending = new Map();
  const keys = ['call_control_id', 'call_leg_id', 'call_session_id', 'connection_id'];
  const eligible = payload => Boolean(connectionId && payload?.connection_id === connectionId &&
    keys.every(key => typeof payload[key] === 'string' && payload[key]));
  const skipped = result => ({ ok: false, skipped: true, result });

  async function collect(attempt, action, eventType, body) {
    const stage = { eventType, state: Buffer.from(statePrefix + randomUUID()).toString('base64'), startedAt: now() };
    const callback = new Promise(resolve => { stage.finish = resolve; });
    attempt.stage = stage;
    const timer = setTimeout(() => stage.finish(null), Math.max(0, attempt.deadline - now()));
    try {
      const sent = await send(attempt.callId, action, { ...body, client_state: stage.state, command_id: randomUUID() });
      if (!sent?.ok || sent.skipped) return null;
      return await callback;
    } finally {
      clearTimeout(timer);
      attempt.stage = null;
    }
  }

  const active = attempt => !attempt.closed && now() < attempt.deadline && isLive(attempt.callId);

  async function run(attempt, { voice = 'female', language = 'en-US' } = {}) {
    try {
      const notice = await collect(attempt, 'speak', 'call.speak.ended', { payload: disclosure, voice, language });
      if (notice?.payload.status !== 'completed' || !active(attempt)) return skipped('recording_disclosure_unverified');
      const answer = await collect(attempt, 'gather_using_speak', 'call.gather.ended', {
        payload: 'Press 1 to agree to recording, or press 2 to continue without recording.',
        voice, language, minimum_digits: 1, maximum_digits: 1, maximum_tries: 1,
        valid_digits: '12', timeout_millis: 8_000,
      });
      if (answer?.payload.status !== 'valid' || answer.payload.digits !== '1' || !active(attempt)) {
        return skipped('recording_consent_not_granted');
      }

      const commandId = randomUUID();
      await save(attempt.callId, {
        version: 'pbk-voice-keypad-v1', eventId: answer.id, disclosureEventId: notice.id,
        consentedAt: answer.occurred_at, callLegId: attempt.binding.call_leg_id,
        callSessionId: attempt.binding.call_session_id, commandId,
      });
      if (!active(attempt)) return skipped('recording_call_ended_or_expired');
      const started = await send(attempt.callId, 'record_start', {
        command_id: commandId, format: 'mp3', channels: 'single',
      });
      return started?.ok && !started.skipped
        ? { ok: true, result: 'recording_started' }
        : skipped('recording_start_unconfirmed');
    } catch {
      return skipped('recording_consent_flow_failed');
    } finally {
      pending.delete(attempt.callId);
    }
  }

  return {
    eligible,
    request(payload, speechOptions) {
      if (!eligible(payload) || !isLive(payload.call_control_id)) {
        return Promise.resolve(skipped('recording_consent_required'));
      }
      const callId = payload.call_control_id;
      if (pending.has(callId)) return Promise.resolve(skipped('recording_consent_in_progress'));
      const attempt = {
        callId, binding: Object.fromEntries(keys.map(key => [key, payload[key]])),
        deadline: now() + timeoutMs, closed: false,
      };
      pending.set(callId, attempt);
      attempt.done = run(attempt, speechOptions);
      return attempt.done;
    },
    receive(request) {
      const data = request?.payload?.data;
      const payload = data?.payload;
      if (!request?.signature?.ok || request.signature.skipped || !data?.id) return false;
      const attempt = pending.get(payload?.call_control_id);
      if (data.event_type === 'call.hangup') {
        if (attempt && keys.every(key => attempt.binding[key] === payload[key])) {
          attempt.closed = true;
          attempt.stage?.finish(null);
        }
        return false; // The ordinary hangup handler must still run.
      }
      if (!['call.speak.started', 'call.speak.ended', 'call.gather.started', 'call.gather.ended', 'call.dtmf.received'].includes(data.event_type) ||
          typeof payload?.client_state !== 'string' || payload.client_state.length > 128 ||
          !Buffer.from(payload.client_state, 'base64').toString().startsWith(statePrefix)) return false;
      if (!attempt || !keys.every(key => attempt.binding[key] === payload[key])) return true;
      const stage = attempt.stage;
      const time = Date.parse(data.occurred_at);
      if (!stage || data.event_type !== stage.eventType || payload.client_state !== stage.state) return true;
      if (active(attempt) && Number.isFinite(time) && time >= stage.startedAt - 1000 && time < attempt.deadline) {
        stage.finish(data);
      }
      return true;
    },
    async cancel(callId) {
      const attempt = pending.get(callId);
      if (!attempt) return;
      attempt.closed = true;
      attempt.stage?.finish(null);
      await attempt.done;
    },
  };
}
