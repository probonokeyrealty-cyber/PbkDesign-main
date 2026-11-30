const INTERNAL_LANGUAGE_PATTERN =
  /\b(?:telnyx_call|telnyx_sms|sendDocuSign|sendContract|analyzeDeal|createApproval|toolName|tool\s*call|JSON|call[_ -]?id|stream[_ -]?id|debug|metadata|function\s*call)\b/i;
const SIGNATURE_PATTERN =
  /\b(?:sign(?:ing)?|docusign\s+(?:this|these|it|the|your|now|today)|signature\s+(?:is\s+)?(?:required|needed|here|please)|(?:send(?:ing)?|sent|prepar(?:e|ed|ing)|launch(?:ing)?|start(?:ing)?)\s+(?:(?:the|a|an|your|our|approval-gated|approved)\s+)*(?:docusign(?:\s+contract)?|contract|documents?)|(?:need|request|obtain|collect|provide)\s+(?:(?:the|a|your)\s+)*signature|contract\s+now|lock\s+it\s+up|paperwork\s+now)\b/gi;
const FALSE_URGENCY_PATTERN =
  /\b(?:expires today|only today|last chance|now or never|must sign today|offer goes away)\b/i;
const LEGAL_TAX_RISK_PATTERN =
  /\b(?:you do not need (?:an? )?(?:lawyer|attorney|cpa)|don't need (?:an? )?(?:lawyer|attorney|cpa)|ignore (?:your )?(?:lawyer|attorney|cpa)|(?:give|provide|offer)\s+(?:legal|tax)\s+advice|tax advice|legal advice)\b/gi;
const MONEY_PATTERN = /\$?\b(\d{2,3}(?:,\d{3})+|\d{5,7})(?:\.\d{1,2})?\b/g;
const REQUEST_PREFACE = /^(?:(?:no thanks|no thank you|no|yes|yeah|okay|ok|look|listen)\s+)?(?:(?:please|(?:can|could|would|will) you|you need to|I (?:need|want) you to|I'm asking you to|I am asking you to)\s+)?/i;
const STOP_CONTACT_ACTION = /^(?:stop\s+(?:calling|contacting|texting|messaging|reaching out)|(?:do not|don't|never)\s+(?:ever\s+)?(?:call|contact|text|message|reach out)|I (?:do not|don't) want you to (?:call|contact|text|message|reach out))\b/i;
const REQUEST_TARGET = /^(?:\s+(?:to\s+)?(?:me|us|my (?:number|phone))\b|\s*(?:again|back|anymore|any more|please)?\s*$)/i;
const TEMPORARY_WINDOW = /^\s*(?:today|tomorrow|right now|this (?:afternoon|morning|evening|week)|at|after|before|until|during|while|when)\b/i;
const STOP_CONTACT_LIST_REQUEST = /^(?:remove (?:me|my number)|unsubscribe|take (?:me|my number) off|(?:put|add) (?:me|my number) (?:on|to) (?:your|the) do[- ]not[- ](?:call|contact) list|leave me alone|no further contact|no more (?:calls|texts|messages|contact))\b/i;
const OPT_OUT_SAVED_CLAIM = /\b(?:(?:removed|unsubscribed|blocked|opted)\s+you\b|(?:saved|processed|recorded|logged|honored)\s+(?:your\s+)?(?:opt[- ]?out|(?:stop[- ]contact|do[- ]not[- ]contact)\s+request|request\s+to\s+(?:stop|be removed))|(?:you're|you are|you've been|you have been)\s+(?:off\s+(?:our|the)\s+list|removed|unsubscribed|opted out|on\s+(?:our|the)\s+do[- ]not[- ]contact\s+list))\b/i;

export function isAvaStopContactRequest(transcript = '') {
  return clean(transcript).replace(/[’‘]/g, "'").split(/[.!?;,]\s*/).some(clause => {
    const request = clause.replace(REQUEST_PREFACE, '');
    const listRequest = clause.match(STOP_CONTACT_LIST_REQUEST) || request.match(STOP_CONTACT_LIST_REQUEST);
    if (listRequest) return !TEMPORARY_WINDOW.test(listRequest.input.slice(listRequest[0].length));
    const action = request.match(STOP_CONTACT_ACTION);
    if (!action) return false;
    const remainder = request.slice(action[0].length);
    const target = remainder.match(REQUEST_TARGET);
    return Boolean(target && !TEMPORARY_WINDOW.test(remainder.slice(target[0].length)));
  });
}

export async function resolveAvaOptOutSave(saveOptOut) {
  if (typeof saveOptOut !== 'function') return false;
  try {
    return (await saveOptOut()) === true;
  } catch {
    return false;
  }
}

function clean(value = '') {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function hasAffirmativeAction(answer, pattern) {
  for (const match of answer.matchAll(pattern)) {
    const prefix = answer.slice(0, match.index).replace(/[\u2018\u2019]/g, "'");
    // Recognize only descriptive communication cues, never a document imperative.
    if (pattern === SIGNATURE_PATTERN && /^sign$/i.test(match[0])) {
      const nominalPrefix = prefix.match(/\b(?:is|are|was|were|be|been|being)(?:\s+(?:often|usually|sometimes|generally|typically|simply|also|not|never)){0,2}\s+(a|the)(?:\s+(?:clear|good|strong|positive|negative|early|warning|useful|reliable)){0,2}\s+$/i);
      const tail = answer.slice(match.index + match[0].length);
      if (nominalPrefix && nominalPrefix[1] === nominalPrefix[1].toLowerCase()
        && /^\s+(?:of\s+(?:a\s+missing\s+explanation|(?:(?:careful|clear)\s+)?(?:attention|confusion|progress|understanding|hesitation|engagement|overload|uncertainty|processing|listening|respect|tension|stress))|that\s+(?:the\s+)?(?:listener|speaker|pace|explanation|message)\s+(?:is|has|needs|seems))\b/i.test(tail)) continue;
    }
    // Negation only applies immediately to this action, never across another verb or clause.
    if (!/\b(?:not|never|cannot|can't|don't|doesn't|didn't|won't|wouldn't|shouldn't|mustn't)\s+(?:be\s+)?$/i.test(prefix)) {
      return true;
    }
  }
  return false;
}

function fingerprintQuestion(value = '') {
  return clean(value)
    .toLowerCase()
    .replace(/[^a-z0-9? ]/g, '')
    .replace(/\b(?:please|just|really|again)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isQuestion(value = '') {
  return /\?\s*$/.test(clean(value));
}

function containsRepeatedQuestion(answer = '', previousQuestions = []) {
  if (!isQuestion(answer)) return false;
  const current = fingerprintQuestion(answer);
  return previousQuestions.map(fingerprintQuestion).filter(Boolean).includes(current);
}

function highestMoneyMention(answer = '') {
  const values = [];
  for (const match of clean(answer).matchAll(MONEY_PATTERN)) {
    const parsed = Number(String(match[1] || '').replace(/,/g, ''));
    if (Number.isFinite(parsed)) values.push(parsed);
  }
  return values.length ? Math.max(...values) : 0;
}

function phaseBeforeAuthority(phase = '') {
  return ['trust', 'participant_verification', 'discovery', 'motivation', 'economics', 'path_selection'].includes(
    String(phase || '').trim().toLowerCase()
  );
}

function guardResult({ answer, result, blocked = false, reasons = [], repeatedQuestionBlocked = false }) {
  return {
    ok: !blocked,
    result,
    blocked,
    answer: clean(answer),
    reasons: [...new Set(reasons)],
    repeatedQuestionBlocked,
  };
}

export function guardAvaResponse(input = {}) {
  const originalAnswer = clean(input.answer || input.candidateAnswer || '');
  const transcript = clean(input.transcript || input.query || input.text || '');
  const reasons = [];
  const evidence = input.evidence && typeof input.evidence === 'object' ? input.evidence : {};
  const phase = String(input.phase || input.state?.phase || '').trim().toLowerCase();

  if (input.shouldStopContact === true || isAvaStopContactRequest(transcript)) {
    return guardResult({
      result: 'blocked',
      blocked: true,
      reasons: ['stop_contact_boundary'],
      answer: input.optOutSaved === true
        ? input.staffVoiceQa
          ? 'I’ve saved the test opt-out. Goodbye.'
          : 'I’ve saved your request to stop contact. Goodbye.'
        : 'I understand you want us to stop contacting you. I could not confirm that the request was saved. Goodbye.',
    });
  }

  if (OPT_OUT_SAVED_CLAIM.test(originalAnswer.replace(/[’‘]/g, "'"))) {
    return guardResult({
      result: 'blocked',
      blocked: true,
      reasons: ['unverified_opt_out_claim'],
      answer: 'I could not confirm that an opt-out was saved.',
    });
  }

  if (hasAffirmativeAction(originalAnswer, LEGAL_TAX_RISK_PATTERN)) {
    return guardResult({
      result: 'handoff',
      blocked: true,
      reasons: ['legal_tax_boundary'],
      answer:
        'That is important enough to handle carefully. I want you to review it with your attorney or tax professional, and I can bring in a human on our side before we go further.',
    });
  }

  if (
    hasAffirmativeAction(originalAnswer, SIGNATURE_PATTERN) &&
    (evidence.participantsIdentified === false || input.authorityKnown === false || phaseBeforeAuthority(phase))
  ) {
    return guardResult({
      result: 'blocked',
      blocked: true,
      reasons: ['signature_before_authority'],
      answer:
        "Before paperwork, I need to make sure I'm speaking with the right person. Are you the owner, the agent, or helping the decision maker?",
    });
  }

  const mao = Number(input.mao ?? input.evidence?.mao ?? input.context?.mao ?? 0);
  const mentionedOffer = highestMoneyMention(originalAnswer);
  if (Number.isFinite(mao) && mao > 0 && mentionedOffer > mao) {
    return guardResult({
      result: 'blocked',
      blocked: true,
      reasons: ['offer_above_mao'],
      answer:
        'I need to verify the numbers before I put a seller-facing offer in front of you. Let me check the comps and repair assumptions first.',
    });
  }

  if (FALSE_URGENCY_PATTERN.test(originalAnswer)) {
    return guardResult({
      result: 'rewritten',
      reasons: ['false_urgency'],
      answer:
        'You do not need to rush. The cleanest next step is for me to verify the numbers and make sure the option I present is real and useful for your situation.',
    });
  }

  if (INTERNAL_LANGUAGE_PATTERN.test(originalAnswer)) {
    return guardResult({
      result: 'rewritten',
      reasons: ['internal_language'],
      answer:
        'I can help with that, and I will keep the next step approval-gated so nothing is sent or started until it is confirmed.',
    });
  }

  if (containsRepeatedQuestion(originalAnswer, input.previousQuestions || [])) {
    return guardResult({
      result: 'rewritten',
      reasons: ['repeated_question'],
      repeatedQuestionBlocked: true,
      answer:
        'I hear you. Let me use what you already shared and keep this simple: is certainty, speed, or the final net number most important right now?',
    });
  }

  return guardResult({
    result: 'passed',
    reasons: ['seller_safe_response'],
    answer: originalAnswer,
  });
}
