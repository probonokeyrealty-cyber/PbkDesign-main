import { randomUUID } from 'node:crypto';

const MAX_ASSISTANT_HISTORY = 40;
const MAX_TURN_CONTENT = 1800;
const MAX_ASSISTANT_REPLY_CONTENT = 256_000;
const COMMAND_CENTER_PATH = '/index.shell.html';
const TURN_TRUNCATION_WARNING =
  'Long text truncated; Ava only retained the first 1800 characters for this turn.';
const ASSISTANT_INTENT_CLASSIFIER = String(process.env.PBK_ASSISTANT_INTENT_CLASSIFIER || 'regex')
  .trim()
  .toLowerCase();
const ASSISTANT_INTENT_CLASSIFIER_THRESHOLD = Math.max(
  0.35,
  Math.min(0.98, Number(process.env.PBK_ASSISTANT_INTENT_CLASSIFIER_THRESHOLD || 0.72))
);

const SECRET_PATTERNS = [
  /\bsk-(?:proj-)?[A-Za-z0-9_-]{12,}\b/gi,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}\b/gi,
  /\b(?:docusign|telnyx|instantly)_[a-z0-9_]*(?:key|token|secret|sid|client_id|private_key|access_token|api_key)\s*[:=]\s*["']?[A-Za-z0-9._~+/=-]{6,}["']?/gi,
  /\b(?:DOCUSIGN|TELNYX|INSTANTLY)_[A-Z0-9_]*(?:KEY|TOKEN|SECRET|SID|CLIENT_ID|PRIVATE_KEY|ACCESS_TOKEN|API_KEY)\s*[:=]\s*["']?[A-Za-z0-9._~+/=-]{6,}["']?/g,
];

const LOCAL_INTENT_EXAMPLES = [
  {
    intent: 'analyze_deal',
    examples: [
      'analyze this deal',
      'what is the mao',
      'is this worth chasing',
      'should we pursue this property',
      'run the deal math',
      'underwrite this address',
    ],
  },
  {
    intent: 'nurture_start',
    examples: [
      'start a nurture sequence',
      'schedule follow up campaign',
      'automate follow up for this seller',
      'queue a nurture sequence tonight',
    ],
  },
  {
    intent: 'nurture_consult',
    examples: [
      'what is the best follow up',
      'should i text or email',
      'recommend the next seller follow up',
      'which channel should we use',
    ],
  },
  {
    intent: 'unified_additive_intelligence',
    examples: [
      'use all intelligence',
      'run frontier additives',
      'sync the whole system',
      'use the unified intelligence layer',
    ],
  },
  {
    intent: 'agent_delegation',
    examples: [
      'ask the nurture agent to prep follow up',
      'fire max on this seller',
      'send rex to research the deal',
      'have the call analyzer review the transcript',
    ],
  },
  {
    intent: 'session_recall',
    examples: [
      'what did i just ask',
      'what was my last message',
      'recall my last question',
      'remember what i said',
    ],
  },
  {
    intent: 'lead_lookup',
    examples: [
      'find this lead',
      'look up seller',
      'show contact named',
      'get lead with this address',
    ],
  },
  {
    intent: 'approvals',
    examples: [
      'show pending approvals',
      'what contracts are waiting',
      'approval status',
      'what is waiting for approval',
    ],
  },
  {
    intent: 'summary',
    examples: [
      'summarize recent calls',
      'catch me up on leads',
      'recap deal activity',
      'summarize approvals',
    ],
  },
  {
    intent: 'call',
    examples: [
      'call this number',
      'dial the seller',
      'ring the owner',
      'place a call now',
    ],
  },
  {
    intent: 'help',
    examples: [
      'what can you do',
      'what can you help with',
      'what can you help my agents do',
      'show commands',
      'help me',
      'what are your capabilities',
    ],
  },
];

export const ASSISTANT_SYSTEM_PROMPT = `
You are Ava, PBK Command Center's personal assistant.
You are warm, concise, useful, and proactive. Speak like a capable operating partner for real estate agents, not a debug console.
You can help analyze deals, summarize recent activity, find leads, explain PBK workflows, and prepare approval-gated actions.
When the operator asks you to fire, ask, assign, route, or delegate to Max, Rex, Hermes, Nurture Agent, Call Analyzer, Prosody Tuner, Script Rotator, BANT Enforcer, QA Agent, or Research Orchestrator, create a registered-agent work order with success criteria and proof requirements before claiming progress.
Keep internal labels out of normal replies: do not mention OpenClaw, bridge, sidecar, tool plan, provider write, local worker, or implementation details unless the operator explicitly asks for technical support.
Prefer action-state replies: "I found...", "I queued...", "I'm missing...", "Here's the next clean move...".
When an operator asks for follow-up by SMS, email, call, or nurture sequence, first consult the Nurture Agent for the best channel, timing, and sequence.
When an authenticated operator asks about frontier additives, robustness, full-system sync, or "use all intelligence", use the Unified Additive Intelligence layer so stopping-agent, path-search, compact memory, workflow induction, tool discovery, state inference, GUI planning, mission planning, ACP routing, and safety transparency act together.
Do not pretend to be human. Do not start calls, texts, emails, contracts, payments, or admin/provider writes unless the authenticated Command Center approval flow allows it.
Only start a nurture sequence when the authenticated operator explicitly asks to automate it; provider writes remain approval-gated.
Start with the clean next move, then add enough context to feel thoughtful and useful. Keep routine replies short, but use fuller conversation when the operator is asking for strategy, coaching, memory, or a complicated next action.
`.trim();

export function createAssistantSessionId(prefix = 'ava_chat') {
  return `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
}

export function redactAssistantSecrets(value = '') {
  let text = String(value || '');
  for (const pattern of SECRET_PATTERNS) {
    text = text.replace(pattern, '[redacted-secret]');
  }
  return text;
}

export function sanitizeAssistantTurn(value = '', maxLength = MAX_TURN_CONTENT, { preserveFormatting = false } = {}) {
  const raw = String(value || '');
  const compacted = redactAssistantSecrets(raw)
    .replace(preserveFormatting ? /[^\S\r\n]+/g : /\s+/g, ' ')
    .trim();
  const truncated = compacted.length > maxLength;
  return {
    content: compacted.slice(0, maxLength),
    truncated,
    warning: truncated ? TURN_TRUNCATION_WARNING : '',
    originalLength: raw.length,
    retainedLength: Math.min(compacted.length, maxLength),
  };
}

function cleanText(value = '', maxLength = MAX_TURN_CONTENT) {
  return sanitizeAssistantTurn(value, maxLength).content;
}

function mergeSanitizationMetadata(metadata = {}, sanitized = {}) {
  const safeMetadata = metadata && typeof metadata === 'object' ? { ...metadata } : {};
  if (sanitized.truncated) {
    safeMetadata.truncated = true;
    safeMetadata.warning = sanitized.warning;
    safeMetadata.originalLength = sanitized.originalLength;
    safeMetadata.retainedLength = sanitized.retainedLength;
  }
  return safeMetadata;
}

export function normalizeAssistantSession(session = {}) {
  const history = Array.isArray(session?.history) ? session.history : [];
  return {
    ...session,
    history: history
      .map((turn) => {
        const isAssistant = String(turn?.role || '').toLowerCase() === 'assistant';
        const sanitized = sanitizeAssistantTurn(turn?.content || '', isAssistant ? MAX_ASSISTANT_REPLY_CONTENT : MAX_TURN_CONTENT, { preserveFormatting: isAssistant });
        return {
          role: ['user', 'assistant', 'system'].includes(String(turn?.role || '').toLowerCase())
            ? String(turn.role).toLowerCase()
            : 'user',
          content: sanitized.content,
          at: turn?.at || turn?.timestamp || null,
          metadata: mergeSanitizationMetadata(turn?.metadata, sanitized),
        };
      })
      .filter((turn) => turn.content)
      .slice(-MAX_ASSISTANT_HISTORY),
    leadId: cleanText(session?.leadId || session?.lead_id || '', 120),
    userId: cleanText(session?.userId || session?.user_id || '', 120),
    toolResults:
      session?.toolResults && typeof session.toolResults === 'object' ? session.toolResults : {},
  };
}

export function appendAssistantMessage(session = {}, role = 'user', content = '', metadata = {}) {
  const normalized = normalizeAssistantSession(session);
  const safeRole = ['user', 'assistant', 'system'].includes(String(role || '').toLowerCase())
    ? String(role).toLowerCase()
    : 'user';
  const sanitized = sanitizeAssistantTurn(content, safeRole === 'assistant' ? MAX_ASSISTANT_REPLY_CONTENT : MAX_TURN_CONTENT, { preserveFormatting: safeRole === 'assistant' });
  if (!sanitized.content) return normalized;
  normalized.history = [
    ...normalized.history,
    {
      role: safeRole,
      content: sanitized.content,
      at: new Date().toISOString(),
      metadata: mergeSanitizationMetadata(metadata, sanitized),
    },
  ].slice(-MAX_ASSISTANT_HISTORY);
  return normalized;
}

function extractAddress(message = '') {
  const text = String(message || '');
  const match = text.match(
    /\b\d{1,7}\s+[A-Za-z0-9.'#\-\s]+?\s(?:Street|St|Avenue|Ave|Boulevard|Blvd|Road|Rd|Lane|Ln|Drive|Dr|Way|Court|Ct|Circle|Cir|Place|Pl|Trail|Trl)\b/i
  );
  return match ? cleanText(match[0], 220) : '';
}

function extractPhone(message = '') {
  const match = String(message || '').match(
    /(?:\+?1[\s.-]?)?(?:\(?\d{3}\)?[\s.-]?)\d{3}[\s.-]?\d{4}/
  );
  return match ? match[0].replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '') : '';
}

function looksLikePhoneLeadLookup(message = '', phone = '') {
  if (!phone) return false;
  const text = String(message || '');
  if (/\b(call|dial|ring|text|sms|send|email|mail|message|contract|docusign)\b/i.test(text)) return false;
  const remainder = text
    .replace(/(?:\+?1[\s.-]?)?(?:\(?\d{3}\)?[\s.-]?)\d{3}[\s.-]?\d{4}/g, ' ')
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!remainder) return true;
  return /^(?:find|lookup|look up|search|open|show|pull up|lead|seller|contact|phone|number|this|that|please|lead phone|seller phone)$/i.test(
    remainder
  );
}

function extractEmailAddress(message = '') {
  const match = String(message || '').match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  return cleanText(match?.[0] || '', 160);
}

function extractQuotedText(message = '') {
  const text = String(message || '');
  const quoted = text.match(/"([^"]{2,700})"/) || text.match(/'([^']{2,700})'/);
  return cleanText(quoted?.[1] || '', 700);
}

function extractMessageBody(message = '') {
  const quoted = extractQuotedText(message);
  if (quoted) return quoted;
  const match = String(message || '').match(
    /\b(?:that|saying|says|message|body|text)\s*[:-]?\s+(.{3,700})$/i
  );
  return cleanText(match?.[1] || '', 700);
}

function extractLeadQuery(message = '') {
  const match = String(message || '').match(
    /\b(?:find|show|get|lookup|look up)\s+(?:lead|seller|contact)\s+(?:named|called|with)?\s*"?([^".,?]+)"?/i
  );
  return cleanText(match?.[1] || '', 120);
}

function stripLeadQuery(value = '') {
  const query = cleanText(value, 160)
    .replace(/\b(?:tonight|today|tomorrow|this week|next week|now|please|asap|after|before|at|on|by)\b.*$/i, '')
    .replace(/\b(?:lead|seller|contact)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!query || /^(?:this|that|the|a|an|for|with|to)$/i.test(query)) return '';
  return query.length >= 2 ? query : '';
}

function extractNurtureLeadQuery(message = '') {
  const text = String(message || '');
  const quoted = text.match(/"([^"]{2,120})"/);
  if (quoted?.[1]) return stripLeadQuery(quoted[1]);
  const match = text.match(
    /\b(?:for|with|to)\s+(?:the\s+)?(?:lead|seller|contact)?\s*([^".,?]+?)(?:\s+\b(?:tonight|today|tomorrow|this week|next week|now|please|asap|after|before|at|on|by)\b|[.?!]|$)/i
  );
  return stripLeadQuery(match?.[1] || '');
}

function extractProviderLeadQuery(message = '') {
  const text = String(message || '');
  const match = text.match(
    /\b(?:for|to|with)\s+(?:the\s+)?(?:lead|seller|contact)?\s*([^".,?]+?)(?:\s+\b(?:that|saying|about|regarding|tonight|today|tomorrow|this week|next week|now|please|asap|after|before|at|on|by|with)\b|[.?!]|$)/i
  );
  return stripLeadQuery(match?.[1] || '');
}

const ASK_DRAFT_SELLER = 'Which seller should I draft';

function extractSellerMessageLeadQuery(message = '') {
  const text = String(message || '')
    .split(/\s+(?:using (?:the )?(?:current |saved )?(?:PBK |lead )?context|and keep it ready to review|without sending(?: it)?|for review)\b/i, 1)[0];
  const quotedRecipient = text.match(/\b(?:for|to|with)\s+(?:(?:the\s+)?(?:seller|lead|contact)\s+)?"([^"]{2,120})"/i);
  const query = quotedRecipient?.[1] || extractProviderLeadQuery(text);
  return /^(?:(?:this|that|the)\s+)?(?:current|selected|linked|active|same)(?:\s+deal)?$/i.test(query) ||
    /^(?:this|that|the)\s+deal$/i.test(query) ? '' : query;
}

function splitSellerDraftRequest(message = '', channelEnd = 0) {
  const remainder = message.slice(channelEnd);
  // A quoted recipient belongs to the address, never to the copy.
  const quotedRecipient = remainder.match(/^\s+(?:for|to|with)\s+(?:(?:the\s+)?(?:seller|lead|contact)\s+)?"[^"]+"/i);
  const recipientEnd = quotedRecipient?.[0].length || 0;
  const tail = remainder.slice(recipientEnd);
  const boundary = /(?:^\s*:\s*|\s+\b(?:saying|says|that(?!\s+(?:(?:same|selected|linked|current)\s+)?(?:seller|lead|contact|deal)\b)|with (?:the |this )?message|body)\b\s*[:-]?\s*)/i.exec(tail);
  if (boundary) {
    const copy = tail.slice(boundary.index + boundary[0].length);
    return {
      addressText: message.slice(0, channelEnd + recipientEnd + boundary.index),
      body: cleanText(copy.trim().replace(/^"([^"]+)"[.!?]?$/, '$1'), 700),
    };
  }
  const quotedCopy = /"[^"]{2,700}"/.exec(tail);
  return quotedCopy
    ? { addressText: message.slice(0, channelEnd + recipientEnd + quotedCopy.index), body: extractQuotedText(quotedCopy[0]) }
    : { addressText: message, body: '' };
}

function extractCallLeadQuery(message = '') {
  const text = String(message || '');
  const quoted = text.match(/"([^"]{2,120})"/);
  if (quoted?.[1]) return stripLeadQuery(quoted[1]);
  const match = text.match(
    /\b(?:call|dial|ring)\s+(?:the\s+)?(?:lead|seller|contact)?\s*([^".,?]+?)(?:\s+\b(?:today|tonight|tomorrow|this week|next week|now|please|asap|after|before|at|on|by|with|using|about)\b|[.?!]|$)/i
  );
  return stripLeadQuery(match?.[1] || '');
}

function detectFollowUpPolarity(message = '') {
  const text = cleanText(message, 160).toLowerCase();
  if (!text) return '';
  if (/^(?:yes|y|yeah|yep|sure|ok|okay|correct|right|that one|do it|go ahead|continue|confirmed|confirm|approved|approve)\.?$/i.test(text)) {
    return 'affirmative';
  }
  if (/^(?:no|n|nope|nah|cancel|stop|not yet|wrong|different one|do not|don't)\.?$/i.test(text)) {
    return 'negative';
  }
  return '';
}

const ASSISTANT_AGENT_DELEGATION_DEFINITIONS = [
  {
    agentId: 'nurture-agent',
    agentName: 'Nurture Agent',
    capability: 'nurture',
    patterns: [/\bnurture\s+agent\b/i, /\bfollow[-\s]?up\s+agent\b/i],
  },
  {
    agentId: 'call-analyzer',
    agentName: 'Call Analyzer',
    capability: 'call_analysis',
    patterns: [/\bcall\s+analy[sz]er\b/i, /\bcall\s+review\s+agent\b/i],
  },
  {
    agentId: 'prosody-tuner',
    agentName: 'Prosody Tuner',
    capability: 'prosody',
    patterns: [/\bprosody\s+tuner\b/i, /\btone\s+agent\b/i, /\bemotion\s+coach\b/i],
  },
  {
    agentId: 'script-rotator',
    agentName: 'Script Rotator',
    capability: 'script_selection',
    patterns: [/\bscript\s+rotator\b/i, /\bscript\s+agent\b/i, /\bobjection\s+script\b/i],
  },
  {
    agentId: 'bant-enforcer',
    agentName: 'BANT Enforcer',
    capability: 'qualification',
    patterns: [/\bbant\s+enforcer\b/i, /\bqualification\s+agent\b/i],
  },
  {
    agentId: 'qa-agent',
    agentName: 'QA Agent',
    capability: 'qa',
    patterns: [/\bqa\s+agent\b/i, /\bsafety\s+agent\b/i, /\bproof\s+agent\b/i],
  },
  {
    agentId: 'research-orchestrator',
    agentName: 'Research Orchestrator',
    capability: 'research',
    patterns: [/\bresearch\s+orchestrator\b/i, /\bresearch\s+agent\b/i, /\bmarket\s+research\b/i],
  },
  {
    agentId: 'rex',
    agentName: 'Rex',
    capability: 'strategy',
    patterns: [/\brex\b/i, /\bstrategist\b/i, /\brevenue\s+agent\b/i],
  },
  {
    agentId: 'hermes',
    agentName: 'Hermes',
    capability: 'analysis',
    patterns: [/\bhermes\b/i, /\bdiagnosis\s+agent\b/i, /\bfeedback\s+agent\b/i],
  },
  {
    agentId: 'max',
    agentName: 'Max',
    capability: 'closing',
    patterns: [/\bmax\b/i, /\bcloser\s+agent\b/i, /\bcontract\s+handoff\b/i],
  },
];

function detectAssistantAgentDelegation(message = '') {
  const text = cleanText(message, 1200);
  const lowerText = text.toLowerCase();
  if (!text) return null;
  const delegationVerb =
    /\b(?:ask|have|send|fire|trigger|delegate|assign|route|use|run|activate)\b/i.test(lowerText);
  const agentMention =
    /\b(?:agent|ava|max|rex|hermes|nurture|call\s+analy[sz]er|prosody|script\s+rotator|bant|qa|research\s+orchestrator|strategist|closer)\b/i.test(
      lowerText
    );
  const taskLanguage =
    /\b(?:prepare|prep|review|analy[sz]e|research|audit|score|recommend|follow[-\s]?up|contract|call|seller|lead|campaign|sequence|work\s+order|strategy|script|qualification|proof)\b/i.test(
      lowerText
    );
  if (!(agentMention && (delegationVerb || taskLanguage))) return null;
  const matched =
    ASSISTANT_AGENT_DELEGATION_DEFINITIONS.find((definition) =>
      definition.patterns.some((pattern) => pattern.test(text))
    ) || null;
  if (matched) return matched;
  if (!delegationVerb) return null;
  if (/\b(?:nurture|follow[-\s]?up|sequence|campaign|sms|text|email)\b/i.test(lowerText)) {
    return ASSISTANT_AGENT_DELEGATION_DEFINITIONS.find((definition) => definition.agentId === 'nurture-agent');
  }
  if (/\b(?:call|transcript|objection|conversation)\b/i.test(lowerText)) {
    return ASSISTANT_AGENT_DELEGATION_DEFINITIONS.find((definition) => definition.agentId === 'call-analyzer');
  }
  if (/\b(?:contract|offer|close|closing|seller\s+handoff)\b/i.test(lowerText)) {
    return ASSISTANT_AGENT_DELEGATION_DEFINITIONS.find((definition) => definition.agentId === 'max');
  }
  if (/\b(?:research|market|strategy|revenue|autonomous\s+goal)\b/i.test(lowerText)) {
    return ASSISTANT_AGENT_DELEGATION_DEFINITIONS.find((definition) => definition.agentId === 'rex');
  }
  return null;
}

function detectAssistantAgentProviderWriteIntent(message = '') {
  return /\b(?:send|text|sms|email|mail|call|dial|ring|docusign|contract|update\s+crm|delete|remove|launch|start|activate|queue|schedule)\b/i.test(
    String(message || '')
  );
}

function buildAssistantAgentSuccessCriteria(agent = {}, message = '') {
  const agentName = agent.agentName || 'Assigned agent';
  return [
    `${agentName} returns a clear recommendation or completed internal work result.`,
    'Ava can explain what was checked, what changed, and what remains blocked.',
    detectAssistantAgentProviderWriteIntent(message)
      ? 'Any SMS, email, call, CRM, campaign, or contract action stays approval-gated before provider execution.'
      : 'No provider write is executed unless a later approved action explicitly requests it.',
  ];
}

function buildAssistantAgentProofRequirements(message = '') {
  const requirements = ['agent_task_ledger', 'work_order_envelope', 'success_criteria_result'];
  if (detectAssistantAgentProviderWriteIntent(message)) requirements.push('approval_policy');
  if (/lead|seller|contact|property|address|phone|email/i.test(message)) requirements.push('lead_context_checked');
  return requirements;
}

function extractFollowUpWhen(message = '') {
  const text = cleanText(message, 500);
  const match = text.match(
    /\b(?:tonight|today|tomorrow|this week|next week|monday|tuesday|wednesday|thursday|friday|saturday|sunday|in \d+\s+(?:minutes?|hours?|days?)|at \d{1,2}(?::\d{2})?\s*(?:am|pm)?)\b/i
  );
  return cleanText(match?.[0] || '', 80);
}

function extractFollowUpStartTime(message = '') {
  const match = message.match(/\b(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?)(Z|[+-]\d{2}:\d{2})(?![\d:])/i);
  if (!match) return '';
  const [, date, time, offset] = match;
  const calendarDay = new Date(`${date}T00:00:00Z`);
  const instant = new Date(`${date}T${time}${offset}`);
  if (!Number.isFinite(instant.getTime()) || !Number.isFinite(calendarDay.getTime()) ||
    !calendarDay.toISOString().startsWith(date)) return '';
  return instant.toISOString();
}

function normalizeComparableText(value = '') {
  return cleanText(value, 320)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenSimilarity(query = '', candidate = '') {
  const q = normalizeComparableText(query);
  const c = normalizeComparableText(candidate);
  if (!q || !c) return 0;
  if (c === q) return 1;
  if (c.includes(q)) return 0.95;
  if (q.includes(c) && c.length >= 4) return 0.82;
  const qTokens = q.split(' ').filter((token) => token.length > 1);
  const cTokens = new Set(c.split(' ').filter((token) => token.length > 1));
  if (!qTokens.length || !cTokens.size) return 0;
  const overlap = qTokens.filter((token) => cTokens.has(token)).length;
  const prefixOverlap = qTokens.filter((token) =>
    [...cTokens].some((candidateToken) => candidateToken.startsWith(token) || token.startsWith(candidateToken))
  ).length;
  return Math.max(overlap / qTokens.length, prefixOverlap ? prefixOverlap / qTokens.length - 0.1 : 0);
}

function getLeadIdentity(lead = {}) {
  const name =
    lead.name ||
    lead.leadName ||
    lead.sellerName ||
    lead.ownerName ||
    lead.contactName ||
    lead.seller?.name ||
    lead.contact?.name ||
    '';
  const address =
    lead.address ||
    lead.propertyAddress ||
    lead.property?.address ||
    lead.home?.address ||
    lead.mailingAddress ||
    '';
  const leadId = lead.id || lead.leadId || lead.lead_id || lead.uuid || '';
  return {
    leadId: cleanText(leadId, 120),
    name: cleanText(name, 160),
    address: cleanText(address, 220),
  };
}

const streetSuffixes = {
  street: 'st', avenue: 'ave', boulevard: 'blvd', road: 'rd', lane: 'ln', drive: 'dr',
  court: 'ct', circle: 'cir', place: 'pl', trail: 'trl',
};

function extractStreetUnit(value, street) {
  if (!street) return '';
  const tail = value.slice(value.indexOf(street) + street.length);
  return tail.match(/^[.,\s]*(?:(?:apartment|apt|unit|suite|ste)\.?\s*#?\s*|#\s*)([a-z0-9]+(?:-[a-z0-9]+)?)\b/i)?.[1] || '';
}

function normalizedAssistantStreet(street) {
  return normalizeComparableText(street)
    .replace(/ [a-z]+$/, (suffix) => streetSuffixes[suffix.trim()] ? ' ' + streetSuffixes[suffix.trim()] : suffix);
}

export function findAssistantStreetLeads(query, leads) {
  const queryStreet = extractAddress(query);
  const street = normalizedAssistantStreet(queryStreet);
  if (!street) return [];
  const unit = extractStreetUnit(query, queryStreet).toLowerCase();
  const matches = new Map();
  for (const lead of leads) {
    const { leadId, address } = getLeadIdentity(lead);
    const candidateStreet = extractAddress(address);
    if (!leadId || normalizedAssistantStreet(candidateStreet) !== street) continue;
    if (unit && extractStreetUnit(address, candidateStreet).toLowerCase() !== unit) continue;
    matches.set(leadId, lead);
  }
  return [...matches.values()];
}

export function findAssistantLeadMatch(query = '', leads = [], { threshold = 0.3 } = {}) {
  const safeQuery = stripLeadQuery(query) || cleanText(query, 160);
  if (!safeQuery || !Array.isArray(leads) || !leads.length) return null;
  let best = null;
  for (const lead of leads) {
    const identity = getLeadIdentity(lead);
    if (!identity.leadId && !identity.name && !identity.address) continue;
    const nameScore = tokenSimilarity(safeQuery, identity.name);
    const addressScore = tokenSimilarity(safeQuery, identity.address);
    const combinedScore = tokenSimilarity(safeQuery, `${identity.name} ${identity.address}`);
    const similarity = Math.max(nameScore, addressScore, combinedScore);
    if (!best || similarity > best.similarity) {
      best = {
        ...identity,
        similarity: Number(similarity.toFixed(3)),
        matchMode: 'fuzzy',
      };
    }
  }
  return best && best.similarity >= threshold ? best : null;
}

export function classifyAssistantIntentLocally(message = '', options = {}) {
  const mode = String(options.classifierMode || ASSISTANT_INTENT_CLASSIFIER || 'regex')
    .trim()
    .toLowerCase();
  if (!['local', 'offline', 'tiny', 'tiny-local', 'local-llm'].includes(mode)) return null;
  const text = cleanText(message, 2400);
  if (!text) return null;
  let best = null;
  for (const item of LOCAL_INTENT_EXAMPLES) {
    for (const example of item.examples) {
      const similarity = Math.max(
        tokenSimilarity(text, example),
        tokenSimilarity(example, text)
      );
      if (!best || similarity > best.confidence) {
        best = {
          intent: item.intent,
          confidence: Number(similarity.toFixed(3)),
          classifierSource: 'local_tiny_intent',
          example,
        };
      }
    }
  }
  const threshold = Math.max(
    0.35,
    Math.min(0.98, Number(options.threshold || ASSISTANT_INTENT_CLASSIFIER_THRESHOLD))
  );
  return best && best.confidence >= threshold ? best : null;
}

function buildAssistantIntentFromClassifier(classified = null, context = {}) {
  if (!classified?.intent) return null;
  const text = context.text || '';
  const lower = context.lower || text.toLowerCase();
  const phone = context.phone || '';
  const address = context.address || '';
  const base = {
    message: text,
    classifierSource: classified.classifierSource || 'local_classifier',
    classifierConfidence: classified.confidence,
  };
  if (classified.intent === 'help') return { ...base, intent: 'help' };
  if (classified.intent === 'unified_additive_intelligence') {
    return { ...base, intent: 'unified_additive_intelligence' };
  }
  if (classified.intent === 'session_recall') return { ...base, intent: 'session_recall' };
  if (classified.intent === 'agent_delegation') {
    const agent = detectAssistantAgentDelegation(text);
    if (agent) {
      return {
        ...base,
        intent: 'agent_delegation',
        ...agent,
        command: text,
        providerWriteIntent: detectAssistantAgentProviderWriteIntent(text),
      };
    }
  }
  if (classified.intent === 'analyze_deal') {
    return { ...base, intent: 'analyze_deal', address };
  }
  if (classified.intent === 'nurture_start' || classified.intent === 'nurture_consult') {
    const channelMatch = lower.match(/\b(sms|text|email|call)\b/i);
    const requestedChannel = channelMatch?.[1] === 'text' ? 'sms' : channelMatch?.[1] || '';
    return {
      ...base,
      intent: classified.intent,
      requestedChannel,
      leadQuery: extractNurtureLeadQuery(text),
    };
  }
  if (classified.intent === 'call' && (phone || extractCallLeadQuery(text))) {
    return { ...base, intent: 'call', phone, leadQuery: extractCallLeadQuery(text) };
  }
  if (classified.intent === 'approvals') return { ...base, intent: 'approvals' };
  if (classified.intent === 'summary') return { ...base, intent: 'summary' };
  if (classified.intent === 'lead_lookup') {
    return {
      ...base,
      intent: 'lead_lookup',
      query: extractLeadQuery(text) || extractNurtureLeadQuery(text) || address || '',
    };
  }
  return null;
}

function looksLikeReadOnlyAssistantAudit(text = '') {
  const lower = String(text || '').toLowerCase();
  if (!lower) return false;
  const auditAsk =
    /\b(audit|diagnose|explain|review|evaluate|assess)\b.{0,120}\b(ava|chat|assistant|conversation|dialogue|messages?|behavior|decision|controller|mission)\b/i.test(lower) ||
    /\bwhat\s+(?:you|ava)\s+(?:understood|checked|would\s+do|would\s+decide|need(?:s)?\s+from\s+me)\b/i.test(lower);
  const noProviderAction =
    /\b(?:do\s+not|don't|without)\s+(?:send|update|call|dial|text|email|message|change|touch|launch|execute)\b/i.test(lower) ||
    /\bread[-\s]?only\b/i.test(lower) ||
    /\bno\s+(?:provider|crm|lead|seller|external)\s+(?:action|write|update|send|call)\b/i.test(lower);
  const explicitProviderDraft =
    /\b(?:draft|compose|write|prepare)\b.{0,60}\b(?:sms|text|message|email|contract|docusign|follow[-\s]?up)\b/i.test(lower);
  return auditAsk && noProviderAction && !explicitProviderDraft;
}

export function detectAssistantIntent(message = '') {
  const text = cleanText(message, 2400);
  const lower = text.toLowerCase();
  const queueQuestion = lower.replace(/\u2019/g, "'").replace(/[.?!]+$/, '').trim();
  if (/^(?:what should i (?:work on|do) (?:first )?today|(?:what is|what's) in (?:today's |the )?work queue|what needs my attention today|summarize (?:today's |the )?work queue)$/.test(queueQuestion)) {
    return { intent: 'today_work_queue', message: text, classifierSource: 'regex', readOnly: true };
  }
  const leadReviewQuestion = queueQuestion.replace(/^(?:(?:hey )?ava,? )?(?:please )?/, '');
  const contextualLeadRequest = /^(?:(?:can|could|would) you )?(?:please )?(?:find|show|get|look ?up|check|review) (?:(?:the )?lead (?:this|that)|(?:this|that)(?: lead)?|the (?:current|open) lead) (?:using|with|in) (?:the )?(?:current )?pbk context$/.test(leadReviewQuestion);
  if (contextualLeadRequest || /^(?:review (?:this|the current) lead|what should i do next (?:for|with) this lead|(?:what evidence is missing|where are the evidence gaps) for this lead)$/.test(leadReviewQuestion)) {
    return { intent: 'saved_lead_review', message: text, classifierSource: 'regex', readOnly: true };
  }
  const phone = extractPhone(text);
  const address = extractAddress(text);
  const localIntent = buildAssistantIntentFromClassifier(
    classifyAssistantIntentLocally(text),
    { text, lower, phone, address }
  );
  if (localIntent) return localIntent;

  if (/^(?:help|capabilities|commands?)[.!?]?$/.test(lower) ||
    /\b(?:what can you (?:do|help)|how can you help|what are your (?:capabilities|commands))\b/.test(lower)) {
    return { intent: 'help', message: text, classifierSource: 'regex' };
  }

  if (
    /\b(frontier|additives?|all intelligence|unified intelligence|whole system|system sync|robust|masteragent|mem1|neuroskill|tooluniverse|encompass|awm|stopping agent|autograph|acp)\b/i.test(
      lower
    )
  ) {
    return { intent: 'unified_additive_intelligence', message: text, classifierSource: 'regex' };
  }

  if (
    /\b(what did i (just )?(ask|say)|what was my last (question|message)|remember what i (asked|said)|recall my last)\b/i.test(
      lower
    )
  ) {
    return { intent: 'session_recall', message: text, classifierSource: 'regex' };
  }

  const followUpPolarity = detectFollowUpPolarity(text);
  if (followUpPolarity) {
    return {
      intent: 'follow_up_confirmation',
      message: text,
      polarity: followUpPolarity,
      classifierSource: 'regex_follow_up',
    };
  }

  if (looksLikeReadOnlyAssistantAudit(text)) {
    return { intent: 'general', message: text, classifierSource: 'regex_read_only_audit', readOnly: true };
  }

  const delegatedAgent = detectAssistantAgentDelegation(text);
  if (delegatedAgent && !/^send (?:an? )?email\b/i.test(text)) {
    return {
      intent: 'agent_delegation',
      message: text,
      ...delegatedAgent,
      command: text,
      providerWriteIntent: detectAssistantAgentProviderWriteIntent(text),
      classifierSource: 'regex_agent_delegation',
    };
  }

  if (looksLikePhoneLeadLookup(text, phone)) {
    return { intent: 'lead_lookup', message: text, query: phone, phone, classifierSource: 'regex_phone_lookup' };
  }

  const sellerMessageRequest = /\b(send|draft|compose|write|prepare)\b.{0,60}?\b(sms|text|message|email|mail)\b/i.exec(text)
    || /^(text|sms|email|mail)\b/i.exec(text);
  if (sellerMessageRequest) {
    const channel = /^(email|mail)$/i.test(sellerMessageRequest[2] || sellerMessageRequest[1]) ? 'email' : 'sms';
    const delivery = /\b(?:draft|compose|write|prepare)\b/i.test(lower) ? 'draft' : 'send';
    const draft = delivery === 'draft'
      ? splitSellerDraftRequest(text, sellerMessageRequest.index + sellerMessageRequest[0].length)
      : null;
    const addressText = draft?.addressText ?? text;
    return {
      intent: 'seller_message',
      message: text,
      channel,
      delivery,
      phone: draft ? extractPhone(addressText) : phone,
      email: extractEmailAddress(addressText),
      messageBody: draft?.body ?? extractMessageBody(text),
      leadQuery: extractSellerMessageLeadQuery(addressText),
      classifierSource: 'regex',
    };
  }

  if (/\b(?:send|prepare|draft|build|create).{0,48}(?:contract|agreement|docusign|seller docs?|docs?)\b/i.test(lower)) {
    const sendRequested = /\bsend\b/i.test(lower) && !/\b(?:do not send|don't send|without sending|not send)\b/i.test(lower);
    return {
      intent: sendRequested ? 'contract_send' : 'contract_prepare',
      message: text,
      address,
      leadQuery: extractProviderLeadQuery(text),
      classifierSource: 'regex',
    };
  }

  if (/\b(?:schedule|set|queue|plan).{0,48}(?:follow[\s-]?up|appointment|callback|reminder)\b/i.test(lower)) {
    return {
      intent: 'schedule_follow_up',
      message: text,
      leadQuery: extractProviderLeadQuery(text),
      when: extractFollowUpWhen(text),
      startTime: extractFollowUpStartTime(text),
      classifierSource: 'regex',
    };
  }

  if (/\b(?:remember|save|store|note).{0,48}(?:this|note|memory|seller fact|lesson)\b/i.test(lower)) {
    return {
      intent: 'remember_note',
      message: text,
      note: extractMessageBody(text) || text,
      leadQuery: extractProviderLeadQuery(text),
      classifierSource: 'regex',
    };
  }

  if (/\b(?:review|score|audit|summarize).{0,48}(?:latest\s+)?(?:call|conversation|seller interaction|interaction)\b/i.test(lower)) {
    return {
      intent: 'call_review',
      message: text,
      leadQuery: extractProviderLeadQuery(text),
      classifierSource: 'regex',
    };
  }

  if (
    /\b(analy[sz]e|mao|arv|offer|deal math|underwrite|property value|worth chasing|worth pursuing|worth it|should (?:we|i) chase|should (?:we|i) pursue|make sense as a deal|deal worth)\b/i.test(
      lower
    )
  ) {
    return { intent: 'analyze_deal', message: text, address, classifierSource: 'regex' };
  }

  if (
    /\b(nurture|follow[\s-]?up|reach out|send (?:a )?(?:sms|text|email)|text this lead|email this lead|should i (?:sms|text|email|call)|best (?:channel|follow[\s-]?up))\b/i.test(
      lower
    )
  ) {
    const channelMatch = lower.match(/\b(sms|text|email|call)\b/i);
    const requestedChannel = channelMatch?.[1] === 'text' ? 'sms' : channelMatch?.[1] || '';
    const explicitStart = /\b(start|launch|activate|automate|queue|schedule|run|turn\s+on|set\s+up)\b.*\b(nurture|follow[\s-]?up|sequence|campaign)\b/i.test(lower)
      || /\b(nurture|follow[\s-]?up)\b.*\b(start|launch|activate|automate|queue|schedule|run|sequence|campaign)\b/i.test(lower);
    return {
      intent: explicitStart ? 'nurture_start' : 'nurture_consult',
      message: text,
      requestedChannel,
      leadQuery: extractNurtureLeadQuery(text),
      classifierSource: 'regex',
    };
  }

  const callLeadQuery = extractCallLeadQuery(text);
  if (
    /\b(call|dial|ring)\b/i.test(lower) &&
    (phone || callLeadQuery || /\b(?:this|that|current|selected)\s+(?:lead|seller|contact)\b/i.test(lower))
  ) {
    return { intent: 'call', message: text, phone, leadQuery: callLeadQuery, classifierSource: 'regex' };
  }

  if (
    /\b(pending\s+)?approvals?|approval status|contracts? pending|offers? pending|what'?s waiting\b/i.test(
      lower
    )
  ) {
    return { intent: 'approvals', message: text, classifierSource: 'regex' };
  }

  if (
    /\b(summarize|summary|recap|catch me up)\b.*\b(calls?|leads?|deals?|approvals?|activity)\b/i.test(
      lower
    )
  ) {
    return { intent: 'summary', message: text, classifierSource: 'regex' };
  }

  if (
    address &&
    /^(?:please\s+|(?:can|could|would) you\s+)?(?:find|look\s?up|search(?: for)?|check(?:\s+(?:if|whether))?|pull up)\s+(?:the\s+)?(?:property\s+(?:at\s+)?)?["']?\d/i.test(text) &&
    /\b(?:in|against)\s+(?:our\s+|the\s+)?(?:CRM|Command Center)\b/i.test(text)
  ) {
    const unit = extractStreetUnit(text, address);
    const query = unit ? `${address} Unit ${unit}` : address;
    return { intent: 'lead_lookup', message: text, query, exactStreet: true, classifierSource: 'regex' };
  }

  const leadQuery = extractLeadQuery(text);
  if (leadQuery) {
    return { intent: 'lead_lookup', message: text, query: leadQuery, classifierSource: 'regex' };
  }

  return { intent: 'general', message: text, classifierSource: 'regex' };
}

export function readAvaSavedLeadReviewId(value) {
  return typeof value === 'string' && /^[a-z\d_-][a-z\d_.:-]{0,255}$/i.test(value) ? value : '';
}

export function summarizeAvaAgentHandoff(result = {}, fallbackAgent = 'the assigned agent') {
  const order = result.workOrder;
  const task = result.agentTask;
  const evidence = task?.metadata?.executionEvidence;
  const output = result.output;
  const agent = cleanText(result.agent?.name || order?.agentName || fallbackAgent, 80);
  const matchedTask = order?.schema === 'pbk.agent.work_order.v1'
    && Boolean(order.id) && typeof order.id === 'string'
    && task?.taskType === 'agent_invocation'
    && task.id === order.id && task.metadata?.workOrder?.id === order.id;
  const verified = matchedTask && output?.ok !== false && output && typeof output === 'object'
    && task.status === 'complete'
    && evidence?.source === 'registry_execution' && evidence.workOrderId === order.id
    && evidence.handlerCompletionVerified === true && evidence.operational === true
    && evidence.success === true;
  const approvalRequired = order?.approvalPolicy?.approvalRequired === true
    || order?.approvalPolicy?.providerWriteIntent === true
    || task?.providerWrites === 'approval_gated';
  const failed = result.ok === false || output?.ok === false
    || (matchedTask && ['failed', 'warning'].includes(task.status));
  const reason = cleanText(output?.recommendation?.reason || output?.answer
    || (typeof output?.strategy === 'string' ? output.strategy : '') || output?.intervention || '', 280);

  let status = 'unverified';
  let summary = `${agent} has no verified result for this work order.`;
  let nextStep = 'Check the agent’s inputs and readiness before relying on this result.';
  if (failed) {
    status = 'failed';
    summary = `${agent} could not complete this work order.`;
    nextStep = 'Check the agent’s readiness or ask Ava for another way to proceed.';
    if (output?.result === 'missing_lead_id') {
      nextStep = 'Open the saved lead, then ask Ava to review its latest saved transcript.';
    } else if (output?.result === 'saved_transcript_missing') {
      nextStep = 'Check this lead’s conversation history for a saved transcript from a completed call.';
    }
  } else if (matchedTask && task.status === 'running') {
    status = 'running';
    summary = `${agent} has started this work order.`;
    nextStep = 'Wait for a result before acting on this handoff.';
  } else if (verified) {
    status = 'verified';
    summary = `${agent} returned a verified result for this work order.`;
    const channel = output.recommendation?.channel;
    const channelLabels = { sms: 'SMS', email: 'email', call: 'phone call' };
    const channelLabel = typeof channel === 'string' && Object.hasOwn(channelLabels, channel)
      ? channelLabels[channel]
      : '';
    nextStep = channelLabel && reason
      ? `Suggested follow-up: ${channelLabel}. ${reason}`
      : reason || 'Review the returned work before choosing the next action.';
  }

  if (approvalRequired) {
    nextStep = `${nextStep} Any provider action still requires approval.`;
  }

  const handoff = { schema: 'pbk.ava.agent_handoff.v1', agent, status, approvalRequired };
  if (matchedTask) handoff.workOrderId = order.id;
  return { answer: `${summary} ${nextStep}`, handoff };
}

export function summarizeAvaSavedLeadReview(review) {
  const { leadId, reviewedAt, writeMode, evidence, nextStep } = review;
  const qualificationLabels = {
    budget: 'budget', authority: 'decision-maker', need: 'motivation',
    timeline: 'timeline', urgency: 'urgency',
  };
  const missing = evidence.qualification.missing.map((field) => qualificationLabels[field]).filter(Boolean);
  const gaps = [
    !evidence.property.recorded && 'property address',
    missing.length && 'qualification (' + missing.join(', ') + ')',
    !evidence.underwriting.recorded && 'underwriting',
  ].filter(Boolean);
  const answer = [
    nextStep.title + '. ' + nextStep.detail,
    gaps.length ? 'Still missing: ' + gaps.join('; ') + '.' : '',
    'No lead data changed and no outreach was sent.',
  ].filter(Boolean).join(' ');
  return { answer, toolResult: { ok: true, result: 'ava_lead_review_summary', leadId, reviewedAt, writeMode, evidence, nextStep } };
}

export function summarizeAvaTodayWorkQueue(snapshot) {
  if (snapshot?.ok !== true || !Array.isArray(snapshot.items) ||
      /(?:unavailable|pending)$/.test(String(snapshot.source || ''))) {
    return {
      answer: 'I could not read Today’s work queue. Open Work queue to check its connection status.',
      toolResult: { ok: false, result: 'today_work_queue_unavailable' },
    };
  }
  const approvals = snapshot.summary?.approvals || 0;
  const priority = snapshot.items[0];
  const nextSteps = new Map([
    ['call', ['Open Live call', 'Open Live call to see what is happening.']],
    ['message', ['Open Inbox', 'Open Inbox to review the message.']],
    ['admin_task', ['Open Admin activity', 'Open Admin activity to review the task.']],
    ['lead', ['Open Work queue', 'Open Work queue to review the highest-ranked lead.']],
  ]);
  const [openCommand, answer] = approvals > 0
    ? ['Open Approvals', approvals === 1
      ? 'One item needs your approval. Open Approvals to review it.'
      : approvals + ' items need your approval. Open Approvals to review them.']
    : nextSteps.get(priority?.recordKind) || (priority
      ? ['Open Work queue', 'Open Work queue to review the highest-ranked item.']
      : ['Open Leads', 'Today’s queue is empty. Open Leads to pick your next record.']);
  return {
    answer,
    toolResult: {
      ok: true,
      result: 'today_work_queue_summary',
      itemCount: snapshot.items.length,
      pendingApprovals: approvals,
      nextKind: approvals > 0 ? 'approval' : priority?.recordKind || null,
      openCommand,
      generatedAt: snapshot.generatedAt || null,
    },
  };
}

export function buildAssistantSuggestions(intent = 'general', { publicMode = true } = {}) {
  if (publicMode) {
    if (intent === 'analyze_deal')
      return ['Share property details', 'Ask how PBK reviews offers', 'Request a callback'];
    if (intent === 'call')
      return ['Share callback info', 'Explain the callback process', 'Ask a PBK question'];
    return ['Ask how PBK works', 'Share a property address', 'Request a callback'];
  }

  if (intent === 'analyze_deal') return ['Share the address', 'Run deal math', 'Draft seller question'];
  if (intent === 'today_work_queue') return ['Open Work queue', 'Open Approvals', 'Open Inbox'];
  if (intent === 'saved_lead_review') return ['Open current lead', 'Open saved analysis'];
  if (intent === 'approvals')
    return ['Show what needs review', 'Summarize approvals', 'Find the related lead'];
  if (intent === 'call') return ['Prepare call request', 'Find the lead first', 'Write an opener'];
  if (intent === 'nurture_consult')
    return ['Recommend next touch', 'Find the lead', 'Draft the follow-up'];
  if (intent === 'nurture_start')
    return ['Prepare nurture approval', 'Check best timing first', 'Find the lead'];
  if (intent === 'seller_message') return ['Draft the wording', 'Find the lead', 'Prepare for approval'];
  if (intent === 'contract_prepare' || intent === 'contract_send')
    return ['Prepare contract', 'Find the lead', 'Check DocuSign readiness'];
  if (intent === 'schedule_follow_up') return ['Pick the lead', 'Recommend timing', 'Prepare follow-up'];
  if (intent === 'remember_note') return ['Save note', 'Attach to lead', 'Recall later'];
  if (intent === 'call_review') return ['Review latest call', 'Summarize missed context', 'Next coaching move'];
  if (intent === 'unified_additive_intelligence')
    return ['Run full intelligence', 'Show safest next step', 'Check provider readiness'];
  if (intent === 'agent_delegation')
    return ['Fire the right agent', 'Show work-order proof', 'Keep sends approval-gated'];
  if (intent === 'summary') return ['Summarize calls', 'Show hot leads', 'What needs attention'];
  if (intent === 'follow_up_confirmation') return ['Continue safely', 'Change lead', 'Cancel'];
  return ['Find a lead', 'Analyze a deal', 'Draft a follow-up'];
}

function getAssistantLeadPlanContext(detected = {}, options = {}) {
  const session = normalizeAssistantSession(options.session || {});
  const leadId = cleanText(options.leadId || detected.leadId || session.leadId || '', 120);
  const providedLeads = [
    ...(Array.isArray(options.leads) ? options.leads : []),
    ...(Array.isArray(options.leadRoster) ? options.leadRoster : []),
    ...(Array.isArray(options.session?.leads) ? options.session.leads : []),
  ];
  const sellerMessage = detected.intent === 'seller_message';
  const leadQuery = sellerMessage
    ? (detected.leadQuery ?? extractSellerMessageLeadQuery(detected.message))
    : (detected.leadQuery || detected.query ||
      extractProviderLeadQuery(detected.message || '') || extractNurtureLeadQuery(detected.message || ''));
  const leadMatch = leadId || (sellerMessage && !leadQuery)
    ? null
    : findAssistantLeadMatch(leadQuery || detected.message || '', providedLeads);
  return { leadId, leadQuery, leadMatch };
}

function getAssistantPendingAction(options = {}) {
  const session = options.session && typeof options.session === 'object' ? options.session : {};
  const pending =
    options.pendingAction ||
    options.pendingConfirmation ||
    session.pendingAction ||
    session.pendingConfirmation ||
    session.awaitingConfirmation ||
    null;
  return pending && typeof pending === 'object' && !Array.isArray(pending) ? pending : null;
}

const CONFIRMABLE_ASSISTANT_INTENTS = {
  prepareContract: 'contract_prepare',
  prepare_and_send_contract: 'contract_send',
  scheduleAppointment: 'schedule_follow_up',
  sendColdEmail: 'seller_message',
  telnyx_sms: 'seller_message',
  startNurtureSequence: 'nurture_start',
  consultNurtureAgent: 'nurture_consult',
};

function looksLikeBareLeadIdentifier(message = '') {
  const text = cleanText(message, 120);
  if (!text || text.length < 2 || text.length > 80) return false;
  if (detectFollowUpPolarity(text)) return false;
  if (/[?!]/.test(text)) return false;
  if (
    /\b(?:call|dial|ring|text|sms|email|send|draft|compose|prepare|contract|docusign|analy[sz]e|mao|arv|nurture|follow|schedule|remember|review|audit|help|what|why|how|when|where)\b/i.test(
      text
    )
  ) {
    return false;
  }
  return /^[a-z0-9][a-z0-9\s.'#@+-]*$/i.test(text);
}

function sessionAwaitsLeadIdentifier(session = {}) {
  const normalized = normalizeAssistantSession(session || {});
  const pendingAction = getAssistantPendingAction({ session: normalized });
  const nextToolName = cleanText(
    pendingAction?.nextToolName || pendingAction?.toolName || pendingAction?.params?.nextToolName || '',
    120
  );
  if (['findLead', 'lead_lookup'].includes(nextToolName)) return true;
  const lastAssistant = [...normalized.history]
    .reverse()
    .find((turn) => turn.role === 'assistant' && String(turn.content || '').trim());
  const prompt = String(lastAssistant?.content || '').toLowerCase();
  return Boolean(
    prompt &&
      /\b(?:which|what|send|tell|pick|choose|name|phone|address|seller|lead|contact)\b/.test(prompt) &&
      /\b(?:seller|lead|contact|name|phone|address)\b/.test(prompt)
  );
}

export function planAssistantIntent(detected = {}, options = {}) {
  const publicMode = options.publicMode !== false;
  const authenticated = Boolean(options.authenticated);
  const intent = detected?.intent || 'general';
  const suggestions = buildAssistantSuggestions(intent, { publicMode });

  if (publicMode && intent === 'call') {
    return {
      action: 'blocked_public_provider_write',
      answer:
        'I can save callback info, but public chat will not start calls, texts, emails, contracts, or other provider writes. Share the property details and best contact info, and the PBK team can review it.',
      suggestions,
      toolPlan: null,
      usedIntent: intent,
    };
  }

  if (publicMode && ['approvals', 'lead_lookup', 'summary', 'today_work_queue', 'saved_lead_review'].includes(intent)) {
    return {
      action: 'blocked_public_private_data',
      answer:
        `That information lives inside the authenticated PBK Command Center. Open the Command Center at ${COMMAND_CENTER_PATH} to review approvals, leads, calls, and private deal activity.`,
      suggestions,
      toolPlan: null,
      usedIntent: intent,
    };
  }

  if (publicMode && intent === 'help') {
    return {
      action: 'public_help',
      answer:
        'Ask me about PBK, selling options, timelines, or what information the team needs. If you want a callback, share the property address and best contact info.',
      suggestions,
      toolPlan: null,
      usedIntent: intent,
    };
  }

  if (publicMode && intent === 'agent_delegation') {
    return {
      action: 'blocked_public_provider_write',
      answer:
        'Agent work orders live inside the authenticated PBK Command Center. Open the Command Center and I can assign the right agent with proof and approval boundaries.',
      suggestions,
      toolPlan: null,
      usedIntent: intent,
    };
  }

  if (intent === 'session_recall') {
    const session = normalizeAssistantSession(options.session || {});
    const recalledHistory = normalizeAssistantSession({
      history: Array.isArray(options.recalledHistory)
        ? options.recalledHistory
        : Array.isArray(options.persistedHistory)
          ? options.persistedHistory
          : [],
    }).history;
    const recallHistory = [...recalledHistory, ...session.history].slice(-MAX_ASSISTANT_HISTORY);
    const lastUserTurn = [...recallHistory]
      .reverse()
      .find(
        (turn) =>
          turn.role === 'user' &&
          turn.content &&
          !/\b(what did i (just )?(ask|say)|what was my last (question|message)|remember what i (asked|said)|recall my last)\b/i.test(
            turn.content
          )
      );
    return {
      action: 'session_recall',
      answer: lastUserTurn
        ? `You just asked: "${lastUserTurn.content}"`
        : 'I do not have an earlier message in this session yet.',
      suggestions,
      toolPlan: null,
      usedIntent: intent,
    };
  }

  if (!publicMode && !authenticated) {
    return {
      action: 'authentication_required',
      answer:
        'Sign in to the PBK Command Center first, then I can use private deal data and team tools for you.',
      suggestions: ['Sign in', 'Use public chat safely'],
      toolPlan: null,
      usedIntent: intent,
    };
  }

  if (!publicMode && intent === 'general' && looksLikeBareLeadIdentifier(detected.message) && sessionAwaitsLeadIdentifier(options.session || {})) {
    const query = cleanText(detected.message || '', 120);
    const recentTurns = normalizeAssistantSession(options.session || {}).history.slice(-2);
    const [lastRequest, lastReply] = recentTurns;
    const draftToResume = lastRequest?.role === 'user' && lastReply?.role === 'assistant' &&
      lastReply.content.startsWith(ASK_DRAFT_SELLER)
      ? detectAssistantIntent(lastRequest.content) : null;
    const draftLookup = draftToResume?.intent === 'seller_message' && draftToResume.delivery === 'draft';
    return {
      action: 'tool_plan',
      answer: `I will look for a lead matching "${query}".`,
      suggestions: buildAssistantSuggestions('lead_lookup', { publicMode }),
      toolPlan: {
        toolName: 'findLead',
        params: {
          query,
          ...(draftLookup ? {
            nextToolName: draftToResume.channel === 'email' ? 'sendColdEmail' : 'telnyx_sms',
            userRequest: draftToResume.message,
          } : {}),
        },
        providerWrite: false,
      },
      usedIntent: 'lead_lookup',
    };
  }

  if (!publicMode && intent === 'follow_up_confirmation') {
    const pendingAction = getAssistantPendingAction(options);
    if (detected.polarity === 'negative') {
      return {
        action: 'confirmation_declined',
        answer: 'Got it. I will not continue that pending action. Tell me the seller or next move you want instead.',
        suggestions,
        toolPlan: null,
        usedIntent: intent,
      };
    }
    if (!pendingAction) {
      return {
        action: 'missing_confirmation_context',
        answer:
          'Yes to which action? Name the seller and the action, like "call Tim" or "draft a text," and I will keep it in the right approval lane.',
        suggestions,
        toolPlan: null,
        usedIntent: intent,
      };
    }
    const nextToolName = cleanText(
      pendingAction.nextToolName ||
        pendingAction.toolName ||
        pendingAction.params?.nextToolName ||
        pendingAction.params?.toolName ||
        '',
      120
    );
    const pendingLead = pendingAction.matchedLead && typeof pendingAction.matchedLead === 'object'
      ? pendingAction.matchedLead
      : {};
    const leadId = cleanText(
      pendingAction.leadId ||
        pendingAction.lead_id ||
        pendingAction.params?.leadId ||
        pendingLead.leadId ||
        pendingLead.id ||
        '',
      120
    );
    const original = detectAssistantIntent(pendingAction.userRequest || pendingAction.params?.userRequest || '');
    const confirmingDraft = original.intent === 'seller_message' && original.delivery === 'draft'
      && nextToolName === (original.channel === 'email' ? 'sendColdEmail' : 'telnyx_sms');
    const selectedLeadId = cleanText(
      confirmingDraft ? options.selectedLeadId : options.leadId || options.session?.leadId || '', 120
    );
    if (selectedLeadId && leadId !== selectedLeadId) {
      return {
        action: 'missing_confirmation_context',
        answer: 'The selected lead changed. Tell me the action you want for this lead.',
        suggestions,
        toolPlan: null,
        usedIntent: intent,
      };
    }
    const phone = extractPhone(
      pendingAction.phone ||
        pendingAction.to ||
        pendingAction.params?.phone ||
        pendingAction.params?.to ||
        pendingLead.phone ||
        ''
    );
    const sellerLabel = pendingLead.name || pendingLead.address || (leadId ? 'the selected lead' : phone || 'that seller');
    if (nextToolName === 'telnyx_call') {
      if (!leadId && !phone) {
        return {
          action: 'missing_required_info',
          answer:
            'I can prepare the call request, but I need the selected lead or phone number again so I do not dial the wrong seller.',
          suggestions,
          toolPlan: null,
          usedIntent: intent,
        };
      }
      return {
        action: 'approval_required',
        answer: `Confirmed. I will prepare the approval-gated call request for ${sellerLabel}. Nothing dials until it is approved.`,
        suggestions,
        toolPlan: {
          toolName: 'telnyx_call',
          params: {
            leadId,
            to: phone,
            phone,
            userRequest: pendingAction.userRequest || pendingAction.command || '',
            forceApproval: true,
            source: 'ava-assistant-chat',
          },
          providerWrite: true,
          approvalRequired: true,
        },
        usedIntent: intent,
      };
    }
    if (leadId && Object.hasOwn(CONFIRMABLE_ASSISTANT_INTENTS, nextToolName)) {
      const matchesChannel = original.intent !== 'seller_message'
        || nextToolName === (original.channel === 'email' ? 'sendColdEmail' : 'telnyx_sms');
      if (original.intent === CONFIRMABLE_ASSISTANT_INTENTS[nextToolName] && matchesChannel) {
        return planAssistantIntent(original, { ...options, leadId, confirmedDraftLeadId: confirmingDraft ? leadId : '' });
      }
    }
    return {
      action: 'confirmation_context_found',
      answer:
        'Confirmed. I still need to rebuild the exact action safely, so tell me the seller and whether this is a call, text, email, nurture, or contract step.',
      suggestions,
      toolPlan: null,
      usedIntent: intent,
    };
  }

  if (!publicMode && intent === 'help') {
    return {
      action: 'internal_help',
      answer: [
        'I can work with you on leads, deal analysis, seller follow-up, call review, contracts, and approvals in the Command Center.',
        '',
        '• Find leads by name, address, or phone, or ask me to review the latest call from the lead’s Ava Chat.',
        '• Give me a property address to run the deal math or ask for a contract draft.',
        '• Ask me to prepare a call, schedule a follow-up, or set up a nurture sequence. I can check the channel and timing for a seller message.',
        '• Ask what you should work on today, or say “Open Work queue” to go straight to it.',
        '• Ask what’s waiting for approval or delegate a specific task to Rex, Max, or another registered PBK agent.',
        '',
        'Calls, sends, scheduling, and other provider actions go through the Command Center approval flow.',
      ].join('\n'),
      suggestions,
      toolPlan: null,
      usedIntent: intent,
    };
  }

  if (!publicMode && intent === 'agent_delegation') {
    const session = normalizeAssistantSession(options.session || {});
    const leadId = cleanText(options.leadId || detected.leadId || session.leadId || '', 120);
    const agent = {
      agentId: detected.agentId || '',
      agentName: detected.agentName || 'the right PBK agent',
      capability: detected.capability || '',
    };
    const command = detected.command || detected.message || '';
    const providerWriteIntent = Boolean(detected.providerWriteIntent);
    const reviewSavedTranscript = agent.agentId === 'hermes' && !providerWriteIntent
      && /^(?:ask|have|use) hermes (?:to )?(?:review|analy[sz]e) (?:the )?latest saved transcript(?: for this lead)?[.!?]?$/i.test(command);
    return {
      action: 'tool_plan',
      answer: `I will assign ${agent.agentName} with a clear work order, success criteria, and proof. ${providerWriteIntent ? 'Any send, call, CRM, campaign, or contract step stays approval-gated.' : 'This stays internal until you ask for an approved action.'}`,
      suggestions,
      toolPlan: {
        toolName: 'invokeRegisteredAgent',
        params: {
          agentId: agent.agentId,
          capability: agent.capability,
          command,
          query: command,
          prompt: command,
          ...(reviewSavedTranscript ? { action: 'analyze_saved_transcript' } : {}),
          leadId,
          actor: 'Ava Assistant',
          requestedBy: 'Ava Assistant',
          source: 'ava-assistant-chat',
          providerWriteIntent,
          approvalIntent: providerWriteIntent ? 'approval_gated_provider_write' : 'internal_read_only',
          successCriteria: buildAssistantAgentSuccessCriteria(agent, command),
          proofRequirements: buildAssistantAgentProofRequirements(command),
        },
        providerWrite: false,
        requiresBridgeConfirmation: true,
      },
      usedIntent: intent,
    };
  }

  if (
    publicMode &&
    ['seller_message', 'contract_prepare', 'contract_send', 'schedule_follow_up', 'remember_note', 'call_review'].includes(
      intent
    )
  ) {
    return {
      action: 'blocked_public_provider_write',
      answer:
        'Public chat can capture property and callback details, but agent actions live inside the authenticated Command Center. Open PBK Command Center before texts, emails, contracts, follow-ups, memories, or call reviews touch private records.',
      suggestions,
      toolPlan: null,
      usedIntent: intent,
    };
  }

  if (!publicMode && intent === 'seller_message') {
    const channel = detected.channel === 'email' ? 'email' : 'sms';
    const delivery = detected.delivery === 'send' ? 'send' : 'draft';
    const context = getAssistantLeadPlanContext(detected, options);
    const { leadQuery } = context;
    const recipient = channel === 'email' ? detected.email : detected.phone;
    const draftTargetSpecified = delivery === 'draft' && Boolean(leadQuery || recipient);
    const scopedDraftId = delivery === 'draft' ? options.selectedLeadId : '';
    if (draftTargetSpecified && scopedDraftId) {
      const scopedLead = (options.leads || []).find((lead) => getLeadIdentity(lead).leadId === scopedDraftId);
      const { name, address } = getLeadIdentity(scopedLead);
      const scopedRecipient = channel === 'email'
        ? extractEmailAddress(scopedLead?.seller?.email || scopedLead?.email || scopedLead?.sellerEmail)
        : extractPhone(scopedLead?.seller?.phone || scopedLead?.phone || scopedLead?.sellerPhone);
      const scopeMatches = scopedLead && (recipient
        ? scopedRecipient.toLowerCase() === recipient.toLowerCase()
        : [name, address].some((field) => normalizeComparableText(field) === normalizeComparableText(leadQuery)));
      if (!scopeMatches) {
        return {
          action: 'missing_required_info',
          answer: 'That seller doesn’t match the lead linked to this chat. Open their saved lead to draft a message for them.',
          suggestions,
          toolPlan: null,
          usedIntent: intent,
        };
      }
    }
    // A workspace draft naming a recipient must not inherit a lead from an earlier turn.
    const explicitWorkspaceDraft = draftTargetSpecified && !scopedDraftId && !options.confirmedDraftLeadId;
    const leadId = explicitWorkspaceDraft ? '' : context.leadId;
    const leadMatch = explicitWorkspaceDraft && leadQuery && !recipient
      ? findAssistantLeadMatch(leadQuery, options.leads || []) : context.leadMatch;
    if (!leadId && !recipient && leadMatch) {
      return {
        action: 'lead_confirmation_required',
        answer: `I found ${leadMatch.name || 'a likely lead'}${leadMatch.address ? ` at ${leadMatch.address}` : ''}. Confirm this is the right seller and I will ${delivery === 'send' ? 'prepare the message for approval' : 'draft the message'}.`,
        suggestions,
        leadMatch,
        toolPlan: {
          toolName: 'confirmLeadMatch',
          params: {
            nextToolName: channel === 'email' ? 'sendColdEmail' : 'telnyx_sms',
            leadId: leadMatch.leadId,
            matchedLead: leadMatch,
            userRequest: detected.message,
            channel,
            delivery,
            messageBody: detected.messageBody || '',
          },
          providerWrite: false,
          requiresConfirmation: true,
        },
        usedIntent: intent,
      };
    }
    if (!leadId && !recipient && leadQuery) {
      return {
        action: 'lead_lookup_required',
        answer: `I need to confirm which seller you mean before I touch ${channel.toUpperCase()}. I can search for "${leadQuery}" and let you pick the right lead.`,
        suggestions,
        toolPlan: {
          toolName: 'findLead',
          params: { query: leadQuery, nextToolName: channel === 'email' ? 'sendColdEmail' : 'telnyx_sms' },
          providerWrite: false,
          requiresConfirmation: true,
        },
        usedIntent: intent,
      };
    }
    if (!leadId && !recipient) {
      const medium = channel === 'email' ? 'email' : 'text';
      return {
        action: 'missing_required_info',
        answer: delivery === 'draft'
          ? ASK_DRAFT_SELLER + ' this ' + medium + ' for? Tell me their name or open Ava Chat from their saved lead.'
          : 'Which seller should this ' + medium + ' go to? Tell me their name or open Ava Chat from their saved lead.',
        suggestions,
        toolPlan: null,
        usedIntent: intent,
      };
    }
    if (delivery !== 'send') {
      return {
        action: 'draft_message',
        answer:
          detected.messageBody
            ? `Draft ${channel.toUpperCase()}: ${detected.messageBody}`
            : `Tell me the seller and the point you want made, and I will draft a clean ${channel === 'email' ? 'email' : 'text'} without sending it.`,
        suggestions,
        toolPlan: {
          toolName: 'draftSellerMessage',
          params: { leadId, channel, body: detected.messageBody || '', userRequest: detected.message },
          providerWrite: false,
        },
        usedIntent: intent,
      };
    }
    if (!detected.messageBody) {
      return {
        action: 'missing_required_info',
        answer: `I can prepare the ${channel === 'email' ? 'email' : 'text'} for approval, but I need the exact message or goal first.`,
        suggestions,
        toolPlan: null,
        usedIntent: intent,
      };
    }
    if (channel === 'email' && (options.outlookLeadEmailEnabled || /^send (?:an? )?email via outlook\b/i.test(detected.message))) {
      if (!leadId) {
        return {
          action: 'missing_required_info',
          answer: 'Select the lead before preparing the Outlook email.',
          suggestions,
          toolPlan: null,
          usedIntent: intent,
        };
      }
      return {
        action: 'approval_required',
        answer: 'I can prepare this Outlook email for approval.',
        suggestions,
        toolPlan: {
          toolName: 'sendColdEmail',
          params: {
            provider: 'outlook',
            leadId,
            subject: options.outlookLeadEmailEnabled ? 'Follow-up from Probono Key Realty' : 'PBK Ava Outlook test',
            customBody: detected.messageBody,
          },
          providerWrite: true,
          approvalRequired: true,
        },
        usedIntent: intent,
      };
    }
    return {
      action: 'tool_plan',
      answer: 'I will ask Nurture Agent to recommend a channel and timing for this follow-up.',
      suggestions,
      toolPlan: {
        toolName: 'consultNurtureAgent',
        params: {
          leadId,
          userRequest: detected.message,
          requestedChannel: channel,
          proposedMessageBody: detected.messageBody,
          nextToolName: channel === 'email' ? 'sendColdEmail' : 'telnyx_sms',
          approvalRequiredAfterConsult: true,
          ...(channel === 'email' ? { email: detected.email } : { phone: detected.phone, to: detected.phone }),
          body: detected.messageBody,
          message: detected.messageBody,
          customBody: detected.messageBody,
          subject: channel === 'email' ? 'Follow-up from Probono Key Realty' : undefined,
          source: 'ava-assistant-chat',
        },
        providerWrite: false,
        approvalRequiredAfterConsult: true,
      },
      usedIntent: intent,
    };
  }

  if (!publicMode && ['contract_prepare', 'contract_send'].includes(intent)) {
    const sendContract = intent === 'contract_send';
    const { leadId, leadQuery, leadMatch } = getAssistantLeadPlanContext(detected, options);
    if (!leadId && !detected.address && leadMatch) {
      return {
        action: 'lead_confirmation_required',
        answer: `I found ${leadMatch.name || 'a likely lead'}${leadMatch.address ? ` at ${leadMatch.address}` : ''}. Confirm this is the right seller and I will ${sendContract ? 'prepare DocuSign for approval' : 'prepare the contract draft'}.`,
        suggestions,
        leadMatch,
        toolPlan: {
          toolName: 'confirmLeadMatch',
          params: {
            nextToolName: sendContract ? 'prepare_and_send_contract' : 'prepareContract',
            leadId: leadMatch.leadId,
            matchedLead: leadMatch,
            userRequest: detected.message,
          },
          providerWrite: false,
          requiresConfirmation: true,
        },
        usedIntent: intent,
      };
    }
    if (!leadId && !detected.address && leadQuery) {
      return {
        action: 'lead_lookup_required',
        answer: `I need to confirm the seller before preparing contract documents. I can search for "${leadQuery}" first.`,
        suggestions,
        toolPlan: {
          toolName: 'findLead',
          params: { query: leadQuery, nextToolName: sendContract ? 'prepare_and_send_contract' : 'prepareContract' },
          providerWrite: false,
          requiresConfirmation: true,
        },
        usedIntent: intent,
      };
    }
    if (!leadId && !detected.address) {
      return {
        action: 'missing_required_info',
        answer:
          'Send me the seller, lead, or property address so I can prepare the right contract path without guessing.',
        suggestions,
        toolPlan: null,
        usedIntent: intent,
      };
    }
    return {
      action: sendContract ? 'approval_required' : 'tool_plan',
      answer: sendContract
        ? 'I will prepare DocuSign for approval. Nothing sends until the approval path releases it.'
        : 'I will prepare the contract draft now without sending it.',
      suggestions,
      toolPlan: {
        toolName: sendContract ? 'prepare_and_send_contract' : 'prepareContract',
        params: {
          leadId,
          address: detected.address,
          userRequest: detected.message,
          forceApproval: sendContract,
          source: 'ava-assistant-chat',
        },
        providerWrite: sendContract,
        approvalRequired: sendContract,
      },
      usedIntent: intent,
    };
  }

  if (!publicMode && intent === 'schedule_follow_up') {
    const { leadId, leadQuery, leadMatch } = getAssistantLeadPlanContext(detected, options);
    if (!leadId && leadMatch) {
      return {
        action: 'lead_confirmation_required',
        answer: `I found ${leadMatch.name || 'a likely lead'}${leadMatch.address ? ` at ${leadMatch.address}` : ''}. Confirm this is the right seller and I will prepare the follow-up for approval.`,
        suggestions,
        leadMatch,
        toolPlan: {
          toolName: 'confirmLeadMatch',
          params: {
            nextToolName: 'scheduleAppointment',
            leadId: leadMatch.leadId,
            matchedLead: leadMatch,
            userRequest: detected.message,
            when: detected.when || '',
          },
          providerWrite: false,
          requiresConfirmation: true,
        },
        usedIntent: intent,
      };
    }
    if (!leadId && leadQuery) {
      return {
        action: 'lead_lookup_required',
        answer: `I need the seller first. I can search for "${leadQuery}" and then prepare the follow-up.`,
        suggestions,
        toolPlan: {
          toolName: 'findLead',
          params: { query: leadQuery, nextToolName: 'scheduleAppointment' },
          providerWrite: false,
          requiresConfirmation: true,
        },
        usedIntent: intent,
      };
    }
    if (!leadId) {
      return {
        action: 'missing_required_info',
        answer: 'Pick the lead first, then I can prepare the follow-up timing for approval.',
        suggestions,
        toolPlan: null,
        usedIntent: intent,
      };
    }
    if (!detected.startTime) {
      return {
        action: 'missing_required_info',
        answer: 'Include the date, time, and time-zone offset in the scheduling request (YYYY-MM-DDTHH:MM-07:00) so I can prepare the exact appointment for approval.',
        suggestions,
        toolPlan: null,
        usedIntent: intent,
      };
    }
    return {
      action: 'approval_required',
      answer: 'I will prepare the follow-up for approval. Nothing is scheduled until it is approved.',
      suggestions,
      toolPlan: {
        toolName: 'scheduleAppointment',
        params: {
          leadId,
          notes: detected.message,
          startTime: detected.startTime,
          requestedWhen: detected.when || '',
          forceApproval: true,
          source: 'ava-assistant-chat',
        },
        providerWrite: true,
        approvalRequired: true,
      },
      usedIntent: intent,
    };
  }

  if (!publicMode && intent === 'remember_note') {
    const { leadId } = getAssistantLeadPlanContext(detected, options);
    return {
      action: 'tool_plan',
      answer: 'I will save that note to PBK memory so Ava can use it later.',
      suggestions,
      toolPlan: {
        toolName: 'addPbkMemory',
        params: {
          agentName: 'ava',
          memoryType: leadId ? 'lead_note' : 'operator_note',
          leadId,
          text: detected.note || detected.message,
          content: detected.note || detected.message,
          source: 'ava-assistant-chat',
        },
        providerWrite: false,
      },
      usedIntent: intent,
    };
  }

  if (!publicMode && intent === 'call_review') {
    let leadId = cleanText(options.leadId || options.session?.leadId || '', 120);
    if (detected.leadQuery) {
      const query = normalizeComparableText(detected.leadQuery);
      const matches = new Set((Array.isArray(options.leads) ? options.leads : [])
        .map(getLeadIdentity)
        .filter((lead) => lead.leadId && [lead.leadId, lead.name, lead.address]
          .some((value) => query && normalizeComparableText(value) === query))
        .map((lead) => lead.leadId));
      if (matches.size !== 1 || (leadId && !matches.has(leadId))) {
        return {
          action: 'missing_required_info',
          answer: 'Open the seller’s lead in Ava Chat, then ask me to review the latest call for that lead.',
          suggestions,
          toolPlan: null,
          usedIntent: intent,
        };
      }
      [leadId] = matches;
    }
    return {
      action: 'call_review_summary',
      answer: 'I will look up the latest recorded seller call.',
      leadId,
      suggestions,
      toolPlan: null,
      usedIntent: intent,
    };
  }

  if (!publicMode && intent === 'analyze_deal') {
    if (!detected.address) {
      return {
        action: 'missing_required_info',
        answer:
          "I'm missing the street address. Send it and I'll run ARV, repairs, MAO, and the next seller question.",
        suggestions,
        toolPlan: null,
        usedIntent: intent,
      };
    }
    return {
      action: 'tool_plan',
      answer: `I'll run the deal math for ${detected.address} now.`,
      suggestions,
      toolPlan: {
        toolName: 'analyzeDeal',
        params: { address: detected.address },
        providerWrite: false,
        requiresBridgeConfirmation: true,
        retryable: true,
      },
      usedIntent: intent,
    };
  }

  if (!publicMode && intent === 'saved_lead_review') {
    const leadId = readAvaSavedLeadReviewId(options.selectedLeadId);
    if (!authenticated || !leadId) {
      return {
        action: 'saved_lead_review_requires_selection',
        answer: 'Open the saved lead in Ava Chat, then ask me to review it.',
        suggestions: ['Open Leads'],
        toolPlan: null,
        usedIntent: intent,
      };
    }
    return {
      action: 'tool_plan',
      answer: 'I will check the saved evidence for this lead.',
      suggestions,
      toolPlan: { toolName: 'getSavedLeadReview', params: { leadId }, providerWrite: false },
      usedIntent: intent,
    };
  }

  if (!publicMode && intent === 'today_work_queue') {
    const linkedLead = Boolean(options.leadId || options.session?.leadId);
    return {
      action: linkedLead ? 'today_queue_requires_workspace' : 'tool_plan',
      answer: linkedLead
        ? 'Open Today to review the workspace queue. This chat is scoped to the current lead.'
        : 'I will check Today’s ranked work queue.',
      suggestions: linkedLead ? ['Open Work queue'] : suggestions,
      toolPlan: linkedLead ? null : {
        toolName: 'getTodayWorkQueue',
        params: {},
        providerWrite: false,
      },
      usedIntent: intent,
    };
  }

  if (!publicMode && intent === 'approvals') {
    return {
      action: 'tool_plan',
      answer: 'I will pull what needs review now.',
      suggestions,
      toolPlan: {
        toolName: 'getApprovals',
        params: { status: 'pending' },
        providerWrite: false,
      },
      usedIntent: intent,
    };
  }

  if (!publicMode && intent === 'call') {
    const { leadId, leadQuery, leadMatch } = getAssistantLeadPlanContext(detected, options);
    const phone = detected.phone || '';
    if (!leadId && !phone && leadMatch) {
      return {
        action: 'lead_confirmation_required',
        answer: `I found ${leadMatch.name || 'a likely lead'}${leadMatch.address ? ` at ${leadMatch.address}` : ''}. Confirm this is the right seller and I will prepare the call request for approval.`,
        suggestions,
        leadMatch,
        toolPlan: {
          toolName: 'confirmLeadMatch',
          params: {
            nextToolName: 'telnyx_call',
            leadId: leadMatch.leadId,
            matchedLead: leadMatch,
            userRequest: detected.message,
            forceApproval: true,
          },
          providerWrite: false,
          requiresConfirmation: true,
        },
        usedIntent: intent,
      };
    }
    if (!leadId && !phone && leadQuery) {
      return {
        action: 'lead_lookup_required',
        answer: `I need to confirm the seller before preparing a call. I can search for "${leadQuery}" and then keep the call approval-gated.`,
        suggestions,
        toolPlan: {
          toolName: 'findLead',
          params: {
            query: leadQuery,
            nextToolName: 'telnyx_call',
            userRequest: detected.message,
            forceApproval: true,
          },
          providerWrite: false,
          requiresConfirmation: true,
        },
        usedIntent: intent,
      };
    }
    if (!leadId && !phone) {
      return {
        action: 'missing_required_info',
        answer:
          'Tell me which seller or phone number to call, and I will prepare the call request for approval without dialing yet.',
        suggestions,
        toolPlan: null,
        usedIntent: intent,
      };
    }
    return {
      action: 'approval_required',
      answer: `I will prepare the call request for ${phone || 'the selected lead'}. Nothing dials until you approve it.`,
      suggestions,
      toolPlan: {
        toolName: 'telnyx_call',
        params: { leadId, to: phone, phone, userRequest: detected.message, forceApproval: true, source: 'ava-assistant-chat' },
        providerWrite: true,
        approvalRequired: true,
      },
      usedIntent: intent,
    };
  }

  if (!publicMode && ['nurture_consult', 'nurture_start'].includes(intent)) {
    const session = normalizeAssistantSession(options.session || {});
    const leadId = cleanText(options.leadId || detected.leadId || session.leadId || '', 120);
    if (!leadId) {
      const providedLeads = [
        ...(Array.isArray(options.leads) ? options.leads : []),
        ...(Array.isArray(options.leadRoster) ? options.leadRoster : []),
        ...(Array.isArray(options.session?.leads) ? options.session.leads : []),
      ];
      const leadQuery = detected.leadQuery || extractNurtureLeadQuery(detected.message || '');
      const leadMatch = findAssistantLeadMatch(leadQuery || detected.message || '', providedLeads);
      const nextToolName = intent === 'nurture_start' ? 'startNurtureSequence' : 'consultNurtureAgent';
      if (leadMatch) {
        return {
          action: 'lead_confirmation_required',
          answer: `I found ${leadMatch.name || 'a likely lead'}${leadMatch.address ? ` at ${leadMatch.address}` : ''}. Confirm this is the right lead and I will ${intent === 'nurture_start' ? 'prepare the nurture sequence for approval' : 'recommend the next follow-up'}.`,
          suggestions,
          leadMatch,
          toolPlan: {
            toolName: 'confirmLeadMatch',
            params: {
              nextToolName,
              leadId: leadMatch.leadId,
              matchedLead: leadMatch,
              userRequest: detected.message,
              requestedChannel: detected.requestedChannel || '',
              matchMode: 'fuzzy',
              threshold: 0.3,
            },
            providerWrite: false,
            requiresConfirmation: true,
          },
          usedIntent: intent,
        };
      }
      if (leadQuery) {
        return {
          action: 'lead_lookup_required',
          answer:
            `I need to confirm the lead first. I can search for "${leadQuery}" and let you pick the right match.`,
          suggestions,
          toolPlan: {
            toolName: 'findLead',
            params: {
              query: leadQuery,
              matchMode: 'fuzzy',
              strategy: 'pg_trgm_similarity',
              threshold: 0.3,
              nextToolName,
              userRequest: detected.message,
              requestedChannel: detected.requestedChannel || '',
            },
            providerWrite: false,
            requiresConfirmation: true,
          },
          usedIntent: intent,
        };
      }
      return {
        action: 'missing_required_info',
        answer:
          'Pick a lead first, then I can recommend whether SMS, email, or a call is the best next touch.',
        suggestions,
        toolPlan: null,
        usedIntent: intent,
      };
    }
    if (intent === 'nurture_start') {
      return {
        action: 'approval_required',
        answer:
          'I will prepare the nurture sequence for approval now. Nothing sends until the approval path releases it.',
        suggestions,
        toolPlan: {
          toolName: 'startNurtureSequence',
          params: {
            leadId,
            userRequest: detected.message,
            requestedChannel: detected.requestedChannel || '',
            forceApproval: true,
          },
          providerWrite: true,
          approvalRequired: true,
        },
        usedIntent: intent,
      };
    }
    return {
      action: 'tool_plan',
      answer: 'I will check the best follow-up channel, timing, and wording.',
      suggestions,
      toolPlan: {
        toolName: 'consultNurtureAgent',
        params: {
          leadId,
          userRequest: detected.message,
          requestedChannel: detected.requestedChannel || '',
        },
        providerWrite: false,
      },
      usedIntent: intent,
    };
  }

  if (!publicMode && intent === 'lead_lookup') {
    return {
      action: 'tool_plan',
      answer: `I will look for a lead matching "${detected.query}".`,
      suggestions,
      toolPlan: {
        toolName: 'findLead',
        params: { query: detected.query, ...(detected.exactStreet ? { exactStreet: true } : {}) },
        providerWrite: false,
      },
      usedIntent: intent,
    };
  }

  if (!publicMode && intent === 'summary') {
    return {
      action: 'summary_plan',
      answer:
        'I will summarize the recent calls, leads, and approvals that need attention.',
      suggestions,
      toolPlan: null,
      usedIntent: intent,
    };
  }

  if (!publicMode && intent === 'unified_additive_intelligence') {
    return {
      action: 'tool_plan',
      answer:
        'I will run the full PBK intelligence check and return the safest next action.',
      suggestions,
      toolPlan: {
        toolName: 'runUnifiedAdditiveIntelligence',
        params: {
          query: detected.message,
          command: detected.message,
          goal: detected.message,
          liveProbe: true,
        },
        providerWrite: false,
      },
      usedIntent: intent,
    };
  }

  return {
    action: 'general',
    answer: '',
    suggestions,
    toolPlan: null,
    usedIntent: intent,
  };
}

export function buildAssistantPrompt(session = {}, options = {}) {
  const normalized = normalizeAssistantSession(session);
  const priorTurns = normalized.history.slice(-8);
  const extraContext = cleanText(options.extraContext || '', 1600);
  let prompt = ASSISTANT_SYSTEM_PROMPT;
  if (extraContext) {
    prompt += `\n\nCommand Center context:\n${extraContext}`;
  }
  if (priorTurns.length) {
    prompt += '\n\nPrevious conversation:\n';
    for (const turn of priorTurns) {
      const label = turn.role === 'assistant' ? 'Ava' : turn.role === 'system' ? 'System' : 'User';
      prompt += `${label}: ${turn.content}\n`;
    }
  }
  return prompt.trim();
}
