const STATES = new Map([
  ['AL','Alabama'], ['AK','Alaska'], ['AZ','Arizona'], ['AR','Arkansas'], ['CA','California'],
  ['CO','Colorado'], ['CT','Connecticut'], ['DE','Delaware'], ['DC','District of Columbia'],
  ['FL','Florida'], ['GA','Georgia'], ['HI','Hawaii'], ['ID','Idaho'], ['IL','Illinois'],
  ['IN','Indiana'], ['IA','Iowa'], ['KS','Kansas'], ['KY','Kentucky'], ['LA','Louisiana'],
  ['ME','Maine'], ['MD','Maryland'], ['MA','Massachusetts'], ['MI','Michigan'], ['MN','Minnesota'],
  ['MS','Mississippi'], ['MO','Missouri'], ['MT','Montana'], ['NE','Nebraska'], ['NV','Nevada'],
  ['NH','New Hampshire'], ['NJ','New Jersey'], ['NM','New Mexico'], ['NY','New York'],
  ['NC','North Carolina'], ['ND','North Dakota'], ['OH','Ohio'], ['OK','Oklahoma'], ['OR','Oregon'],
  ['PA','Pennsylvania'], ['RI','Rhode Island'], ['SC','South Carolina'], ['SD','South Dakota'],
  ['TN','Tennessee'], ['TX','Texas'], ['UT','Utah'], ['VT','Vermont'], ['VA','Virginia'],
  ['WA','Washington'], ['WV','West Virginia'], ['WI','Wisconsin'], ['WY','Wyoming'],
]);

export function normalizeFsboScope(scope) {
  const value = String(scope?.value || '').trim().toUpperCase();
  if (scope?.type === 'national' && value === 'US') return { type: 'national', value };
  if (scope?.type === 'state' && STATES.has(value)) return { type: 'state', value };
  if (scope?.type === 'zip' && /^\d{5}$/.test(value)) return { type: 'zip', value };
  return null;
}

export function parseFsboCommand(input) {
  if (typeof input !== 'string' || input.length > 600 || /[\r\n]/.test(input)) return null;
  const text = input.trim().replace(/[.?!]+$/, '')
    .replace(/^(?:(?:hey\s+)?ava,?\s+)?(?:please\s+)?/i, '');
  if (!/^(?:(?:find|search(?: for)?|show(?: me)?|look for|list|get)\s+|fsbo\b)/i.test(text) ||
      !/\b(?:fsbo|for sale by owner)\b/i.test(text) ||
      /\b(?:and|then|also|to)\s+(?:(?:then|also)\s+)*(?:call|dial|contact|text|email|message|send|buy|bid|save|import|enroll|update|schedule)\b|[;!?\n]/i.test(text)) return null;
  const budget = /\b(?:under|below|up to|at most)\s*(\$?\s*\d[\d,]*(?:\.\d+)?)\s*([km])?\b/i.exec(text);
  const cap = budget ? Number(budget[1].replace(/[$,\s]/g, '')) * ({ k: 1000, m: 1000000 }[budget[2]?.toLowerCase()] || 1) : 0;
  const maxAsk = Number.isSafeInteger(cap) && cap > 0 ? cap : undefined;
  const locationText = text
    .replace(/\b(?:under|below|less than)\s+(?:(?:fair\s+)?market(?:\s+value)?|comps)\b/gi, '')
    .replace(/\b(?:under|below|up to|at most)\s*\$?\s*\d[\d,]*(?:\.\d+)?\s*[km]?\b/gi, '')
    .replace(/\s+/g, ' ').trim();
  const region = /\b(?:fsbo|for sale by owner)\s+(?:(?:listings?|homes?|properties)\s+)?(.+)$/i.exec(locationText)?.[1]?.trim();
  const location = /(?:\bin\s+|\bacross\s+|\bnear\s+)(.+)$/i.exec(locationText)?.[1]?.trim();
  const raw = location || region;
  const pick = raw?.replace(/\b(?:only|please)$/i, '').trim() || '';
  let scope = null;
  if (/^(?:nationwide|nationally|(?:the )?u\.?s\.?(?:a\.?)?|united states)$/i.test(pick) ||
      (!location && /\bnationwide$/i.test(locationText))) {
    scope = { type: 'national', value: 'US' };
  } else {
    const zip = /^(?:zip(?: code)?\s+)?(\d{5})$/i.exec(pick)?.[1];
    const state = [...STATES].find(([abbr, name]) => pick.toLowerCase() === name.toLowerCase() ||
      pick.toUpperCase() === abbr)?.[0];
    if (zip) scope = { type: 'zip', value: zip };
    else if (state) scope = { type: 'state', value: state };
  }
  return { scope, ...(maxAsk ? { maxAsk } : {}) };
}
