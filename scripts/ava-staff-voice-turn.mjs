const QUIET_MS = 700;
const MAX_TURN_MS = 4000;

export function createAvaStaffVoiceTurnBuffer(deliver, timers = { setTimeout, clearTimeout }) {
  let fragments = [];
  let lastPacket = null;
  let quietTimer = null;
  let deadline = null;

  const clear = () => {
    if (quietTimer !== null) timers.clearTimeout(quietTimer);
    if (deadline !== null) timers.clearTimeout(deadline);
    quietTimer = deadline = null;
    fragments = [];
    lastPacket = null;
  };

  const flush = () => {
    const transcript = fragments.map(fragment => fragment.text).join(' ');
    const packet = lastPacket;
    clear();
    if (transcript) deliver(packet.data, {
      transcript, isFinal: true, speechFinal: true, capturedAt: packet.capturedAt,
    });
  };

  return {
    append(packet, normalized) {
      const text = normalized.transcript.trim();
      if (!text || (!normalized.isFinal && !normalized.speechFinal)) return false;
      const start = typeof packet.start === 'number' ? packet.start : null;
      const previous = fragments.at(-1);
      if (previous && start !== null && start === previous.start) {
        if (text.length >= previous.text.length) previous.text = text;
      } else if (!previous || text.toLowerCase() !== previous.text.toLowerCase()) {
        fragments.push({ start, text });
      }
      lastPacket = { data: packet, capturedAt: new Date().toISOString() };
      if (deadline === null) deadline = timers.setTimeout(flush, MAX_TURN_MS);
      if (quietTimer !== null) timers.clearTimeout(quietTimer);
      quietTimer = timers.setTimeout(flush, QUIET_MS);
      return true;
    },
    clear,
  };
}
