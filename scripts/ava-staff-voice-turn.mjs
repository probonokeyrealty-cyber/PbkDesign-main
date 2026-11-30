import { isAvaStopContactRequest } from './ava-response-guard.mjs';

const QUIET_MS = 700;
const MAX_TURN_MS = 4000;
const PRICE_IN_CONTEXT = /\b(?:asking price|ask(?:ing)?|price|want|take|make that|correction|meant)\s*(?:is|was|of|to|:)?\s*\$?\s*(\d{2,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(k|thousand|grand|m|million)?\b/gi;
const PRICE_RECALL = /\b(?:repeat|recall|remind|summari[sz]e|what(?:'s| is| was| did)|tell me)\b.{0,65}\b(?:price|number|say|tell|said)\b/i;
const OPEN_PRICE_STATEMENT = /\b(?:asking price|price|make that|correction|meant)\s*(?:is|was|of|to)?[\s.,:]*$/i;
const AMOUNT_ONLY = /^\s*\$?\s*(\d{2,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(k|thousand|grand|m|million)?\s*(?:dollars?)?\s*[.!]?\s*$/i;
const SHORT_RECALL = /^(?:please\s+)?repeat (?:it|that)(?:\s+please)?[.!?]?$/i;
const SHORT_CORRECTION = /^actually,?\s+(?:it['’]s|it is)\s+/i;
const REDIRECT = 'This is a staff price rehearsal. Please say your asking price, correct it, or ask me to repeat it.';

function staffPriceAmount(match) {
  if (!match) return null;
  const amount = Number(match[1].replace(/,/g, '')) *
    (/^(m|million)$/i.test(match[2] || '') ? 1_000_000 : match[2] ? 1000 : 1);
  return Number.isSafeInteger(amount) && amount >= 10_000 && amount <= 100_000_000 ? amount : null;
}

export function planStaffAvaPriceTurn(transcript, knownPrice = null, waitingForAmount = false) {
  const callerText = String(transcript || '').trim();
  if (PRICE_RECALL.test(callerText) || (knownPrice && SHORT_RECALL.test(callerText))) {
    return { type: 'recall', price: knownPrice, text: 'I could not confirm the asking price. Please say it again.' };
  }
  const stated = [...callerText.matchAll(PRICE_IN_CONTEXT)]
    .map(staffPriceAmount).filter(Boolean).at(-1)
    ?? (waitingForAmount ? staffPriceAmount(callerText.match(AMOUNT_ONLY)) : null)
    ?? (knownPrice && SHORT_CORRECTION.test(callerText)
      ? staffPriceAmount(callerText.replace(SHORT_CORRECTION, '').match(AMOUNT_ONLY))
      : null);
  if (!stated && OPEN_PRICE_STATEMENT.test(callerText)) {
    return { type: 'await_amount', price: knownPrice, text: 'I heard the asking-price statement. Please say just the amount.' };
  }
  if (!stated) return { type: 'redirect', price: knownPrice, text: REDIRECT };
  return {
    type: 'statement',
    price: stated,
    historyText: `My asking price is $${stated.toLocaleString('en-US')}.`,
    text: `I heard your asking price is $${stated.toLocaleString('en-US')}. You can correct it or ask me to repeat it.`,
  };
}

export function renderStaffAvaPriceRecall(plan, modelOutput) {
  const match = String(modelOutput || '').trim().match(/^PRICE (\d+)$/);
  if (plan.type !== 'recall' || !match || !plan.price || Number(match[1]) !== plan.price) {
    return { text: plan.text, verified: false };
  }
  return { text: `Your latest asking price is $${plan.price.toLocaleString('en-US')}.`, verified: true };
}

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
    const texts = fragments.map(fragment => fragment.text);
    const assembled = texts.join(' ');
    const optOut = texts.slice(1).some((_text, index) => isAvaStopContactRequest(texts.slice(index + 1).join(' ')));
    const transcript = optOut ? 'Please stop contacting me.' : assembled;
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
    flush,
    clear,
  };
}
