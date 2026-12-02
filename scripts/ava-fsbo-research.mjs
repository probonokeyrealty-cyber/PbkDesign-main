import { normalizeFsboScope } from '../src/app/utils/avaFsboCommand.mjs';

const DAY = 86400000;
const MAX_ROWS = 2000;
const MAX_BYTES = 2 * 1024 * 1024;
const HOME_TYPES = new Set(['single_family', 'condo', 'townhouse']);
const CONDITIONS = new Set(['fixer', 'dated', 'maintained', 'renovated']);
const OCCUPANCY_BASES = new Set(['seller_confirmed', 'verified_occupancy_record']);
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

export const FSBO_SEARCH_SCHEMA = {
  type: 'object',
  properties: {
    country: { type: 'string', enum: ['US'] },
    state: { type: 'string', pattern: '^[A-Z]{2}$' },
    zip: { type: 'string', pattern: '^[0-9]{5}$' },
    maxAsk: { type: 'integer', minimum: 1 },
  },
  oneOf: [{ required: ['country'] }, { required: ['state'] }, { required: ['zip'] }],
  additionalProperties: false,
};

export function parseFsboToolParams(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  if (Object.keys(input).some(key => !Object.hasOwn(FSBO_SEARCH_SCHEMA.properties, key))) return null;
  const scopes = FSBO_SEARCH_SCHEMA.oneOf.map(({ required }) => required[0]).filter(key => Object.hasOwn(input, key));
  if (scopes.length !== 1) return null;
  const key = scopes[0];
  const value = input[key];
  const { pattern, enum: allowed } = FSBO_SEARCH_SCHEMA.properties[key];
  if (typeof value !== 'string' || (pattern && !new RegExp(pattern).test(value)) ||
      (allowed && !allowed.includes(value))) return null;
  const scope = normalizeFsboScope({ type: key === 'country' ? 'national' : key, value });
  if (!scope || (Object.hasOwn(input, 'maxAsk') &&
      (!Number.isSafeInteger(input.maxAsk) || input.maxAsk < FSBO_SEARCH_SCHEMA.properties.maxAsk.minimum))) return null;
  return { scope, ...(input.maxAsk ? { maxAsk: input.maxAsk } : {}) };
}

function text(input, length = 180) {
  return typeof input === 'string' || typeof input === 'number'
    ? String(input).replace(/[\p{C}]/gu, '').trim().slice(0, length)
    : '';
}

function sourceUrl(value) {
  if (typeof value !== 'string' || value.length > 700) return '';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
}

function readFeedConfig(env) {
  const endpoint = sourceUrl(env.PBK_FSBO_FEED_URL);
  const token = String(env.PBK_FSBO_FEED_TOKEN || '').trim();
  return endpoint && token && !/[?#]/.test(endpoint) ? { endpoint, token } : null;
}

export function isFsboFeedConfigured(env = process.env) {
  return Boolean(readFeedConfig(env));
}

function fresh(value, now, days) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T.*Z)?$/.test(value)) return false;
  const age = now - Date.parse(value);
  return age >= 0 && age <= days * DAY;
}

function addressKey(value) {
  return text(value).toLowerCase().replace(/[^a-z\d]/g, '');
}

function propertyKey(value) {
  return [value.state, value.zip, addressKey(value.address)].join(':');
}

function metric(property, name, min, max) {
  const value = property?.[name];
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function usableFacts(property) {
  return HOME_TYPES.has(property?.homeType) && CONDITIONS.has(property.condition) &&
    metric(property, 'lat', -90, 90) && metric(property, 'lon', -180, 180) &&
    metric(property, 'sqft', 200, 20000) && metric(property, 'beds', 0, 20) && metric(property, 'baths', 0.5, 20);
}

function miles(a, b) {
  const rad = Math.PI / 180;
  const h = Math.sin((b.lat - a.lat) * rad / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lon - a.lon) * rad / 2) ** 2;
  return 7917.5 * Math.asin(Math.sqrt(Math.min(h, 1)));
}

function comparableSales(listing, now) {
  const sales = Array.isArray(listing.comps) ? listing.comps : [];
  const ids = new Map();
  const addresses = new Map();
  for (const sale of sales) {
    const id = text(sale?.id, 80);
    const address = addressKey(sale?.address);
    ids.set(id, (ids.get(id) || 0) + 1);
    addresses.set(address, (addresses.get(address) || 0) + 1);
  }
  return sales.filter((sale) => {
    const id = text(sale?.id, 80);
    const address = addressKey(sale?.address);
    return id && address && ids.get(id) === 1 && addresses.get(address) === 1 &&
      address !== addressKey(listing.address) && sourceUrl(sale.url) && sale.status === 'closed' &&
      fresh(sale.soldAt, now, 180) && metric(sale, 'price', 1, 100000000) && usableFacts(sale) &&
      sale.state === listing.state && sale.homeType === listing.homeType && sale.condition === listing.condition &&
      Math.abs(sale.sqft / listing.sqft - 1) <= 0.2 && Math.abs(sale.beds - listing.beds) <= 1 &&
      Math.abs(sale.baths - listing.baths) <= 0.5 && miles(sale, listing) <= 0.75;
  }).sort((a, b) => a.price - b.price);
}

export function screenFsboFeed(payload, { scope, maxAsk } = {}, now = new Date()) {
  scope = normalizeFsboScope(scope);
  const reportedScope = normalizeFsboScope(payload?.scope);
  if (!scope || !reportedScope || reportedScope.type !== scope.type || reportedScope.value !== scope.value) {
    return { ok: false, result: 'fsbo_feed_scope_mismatch' };
  }
  const source = text(payload.source, 60);
  if (!source || !Array.isArray(payload.listings) || payload.listings.length > MAX_ROWS) {
    return { ok: false, result: 'fsbo_feed_invalid' };
  }
  const listingIds = new Map();
  const propertyIds = new Map();
  for (const row of payload.listings) {
    if (!row || typeof row !== 'object') continue;
    const id = text(row.id, 80);
    const key = propertyKey(row);
    listingIds.set(id, (listingIds.get(id) || 0) + 1);
    propertyIds.set(key, (propertyIds.get(key) || 0) + 1);
  }
  const candidates = [];
  for (const row of payload.listings) {
    const id = text(row?.id, 80);
    if (!id || listingIds.get(id) !== 1 || propertyIds.get(propertyKey(row)) !== 1 ||
        row.listingType !== 'fsbo' || row.status !== 'active' || !fresh(row.checkedAt, now, 7) ||
        !normalizeFsboScope({ type: 'state', value: row.state }) || !/^\d{5}$/.test(row.zip || '') ||
        (scope.type === 'state' && row.state !== scope.value) || (scope.type === 'zip' && row.zip !== scope.value) ||
        !text(row.address) || !sourceUrl(row.url) || !usableFacts(row) ||
        !metric(row, 'askingPrice', 1, 100000000) || (maxAsk && row.askingPrice > maxAsk)) continue;
    const occupancy = row.occupancy;
    if (occupancy?.status !== 'owner_occupied' || !OCCUPANCY_BASES.has(occupancy.basis) ||
        !fresh(occupancy.checkedAt, now, 30) || !sourceUrl(occupancy.url)) continue;
    const sales = comparableSales(row, now);
    if (sales.length < 3) continue;
    const compFloor = sales[0].price;
    const discountPercent = Math.floor((compFloor - row.askingPrice) * 100 / compFloor);
    if (discountPercent < 10) continue;
    candidates.push({
      id, address: text(row.address), url: sourceUrl(row.url), askingPrice: row.askingPrice,
      checkedAt: row.checkedAt.slice(0, 10), compFloor, discountPercent, compCount: sales.length,
      occupancy: { basis: occupancy.basis, checkedAt: occupancy.checkedAt.slice(0, 10), url: sourceUrl(occupancy.url) },
      comps: sales.slice(0, 3).map((sale) => ({
        address: text(sale.address), url: sourceUrl(sale.url), price: sale.price, soldAt: sale.soldAt.slice(0, 10),
      })),
    });
  }
  candidates.sort((a, b) => b.discountPercent - a.discountPercent || a.askingPrice - b.askingPrice || a.id.localeCompare(b.id));
  return { ok: true, result: 'fsbo_research', source, scope, complete: payload.complete === true,
    scanned: payload.listings.length, matched: candidates.length, candidates: candidates.slice(0, 5) };
}

function validateFeed(payload) {
  if (!payload || typeof payload.source !== 'string' || !text(payload.source, 60) ||
      !payload.scope || typeof payload.complete !== 'boolean' || !Array.isArray(payload.listings)) return null;
  const received = payload.listings.length;
  const listings = payload.listings.slice(0, MAX_ROWS);
  const valid = payload.listings.every(row => row && typeof row === 'object' &&
    ['string', 'number'].includes(typeof row.id) && Boolean(text(row.id, 80)) &&
    typeof row.address === 'string' && Boolean(text(row.address)) &&
    typeof row.state === 'string' && /^[A-Z]{2}$/.test(row.state) &&
    Boolean(normalizeFsboScope({ type: 'state', value: row.state })) &&
    typeof row.zip === 'string' && /^\d{5}$/.test(row.zip) &&
    Boolean(sourceUrl(row.url)) && row.listingType === 'fsbo' && row.status === 'active');
  if (!valid) return null;
  const truncated = received > MAX_ROWS;
  return { payload: { ...payload, listings, complete: payload.complete && !truncated }, received, truncated };
}

async function readBoundedJson(response) {
  if (!/^application\/(?:json|[\w.+-]+\+json)(?:\s*;|$)/i.test(response.headers.get('content-type') || '')) {
    await response.body?.cancel();
    return { error: 'fsbo_feed_invalid' };
  }
  const reader = response.body?.getReader();
  if (!reader) return { error: 'fsbo_feed_invalid' };
  const chunks = [];
  let bytes = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > MAX_BYTES) {
      await reader.cancel();
      return { error: 'fsbo_feed_too_large' };
    }
    chunks.push(Buffer.from(value));
  }
  try { return { payload: JSON.parse(Buffer.concat(chunks).toString('utf8')) }; }
  catch { return { error: 'fsbo_feed_invalid' }; }
}

export function createFsboResearch({ env = process.env, fetchImpl = globalThis.fetch, now = () => new Date() } = {}) {
  const config = readFeedConfig(env);
  return async (criteria, signal) => {
    const scope = normalizeFsboScope(criteria?.scope);
    if (!scope) return { ok: false, result: 'fsbo_scope_required' };
    if (!config) return { ok: false, result: 'fsbo_feed_not_configured' };
    const url = new URL(config.endpoint);
    url.searchParams.set(scope.type === 'national' ? 'country' : scope.type, scope.value);
    const maxAsk = Number.isSafeInteger(criteria.maxAsk) && criteria.maxAsk > 0 ? criteria.maxAsk : undefined;
    if (maxAsk) url.searchParams.set('maxAsk', String(maxAsk));
    const deadline = AbortSignal.timeout(6000);
    try {
      const response = await fetchImpl(url, {
        method: 'GET', headers: { accept: 'application/json', authorization: 'Bearer ' + config.token },
        redirect: 'manual', signal: signal ? AbortSignal.any([deadline, signal]) : deadline,
      });
      if (!response.ok) {
        await response.body?.cancel();
        const result = response.status >= 300 && response.status < 400 ? 'fsbo_feed_redirect'
          : response.status === 429 ? 'fsbo_feed_rate_limited'
          : response.status === 401 || response.status === 403 ? 'fsbo_feed_access_denied' : 'fsbo_feed_unavailable';
        return { ok: false, result, httpStatus: response.status };
      }
      const { payload, error } = await readBoundedJson(response);
      if (error) return { ok: false, result: error, httpStatus: response.status };
      const feed = validateFeed(payload);
      if (!feed) return { ok: false, result: 'fsbo_feed_invalid', httpStatus: response.status };
      const result = screenFsboFeed(feed.payload, { scope, maxAsk }, now());
      return result.ok ? { ...result, received: feed.received, truncated: feed.truncated, httpStatus: response.status }
        : { ...result, httpStatus: response.status };
    } catch {
      return { ok: false, result: signal?.aborted ? 'fsbo_feed_cancelled'
        : deadline.aborted ? 'fsbo_feed_timeout' : 'fsbo_feed_unavailable' };
    }
  };
}

export function summarizeFsboResearch(toolResult) {
  const errors = {
    fsbo_scope_required: 'Which area? Try nationwide, a state, or a five-digit ZIP.',
    fsbo_feed_not_configured: 'There is no authorized FSBO feed connected yet. I did not search or infer any deals.',
    fsbo_governance_not_ready: 'FSBO research is not enabled yet. I did not contact the listings feed.',
    fsbo_governance_unavailable: 'FSBO research is temporarily unavailable. I cannot return an unaudited result.',
    fsbo_search_quota_exceeded: 'The FSBO search limit was reached. Try again after the wait shown by the search.',
    fsbo_search_auth_required: 'An authenticated operator session is required for FSBO research.',
    fsbo_feed_rate_limited: 'The listing feed asked me to slow down. No other source was queried.',
    fsbo_feed_access_denied: 'The listing feed denied access. I stopped without trying another source.',
    fsbo_feed_scope_mismatch: 'The listing feed did not return the requested area. I did not use its results.',
  };
  if (!toolResult.ok) return { toolResult, answer: errors[toolResult.result] || 'The listing feed could not provide usable results. This is not a finding of zero matches.' };
  const { candidates, complete, scanned, matched, scope } = toolResult;
  const area = scope.type === 'national' ? 'the U.S.' : scope.type === 'zip' ? 'ZIP ' + scope.value : scope.value;
  const summary = 'I screened ' + scanned + ' listings for ' + area + ' from ' +
    (complete ? 'the connected feed' : 'a partial feed') + ', not the whole market. ';
  if (!matched) return { toolResult, answer: summary + 'None met the active FSBO, owner-occupancy evidence, and closed-sale requirements.' };
  const lines = candidates.map((row) => row.address + ': ' + dollars.format(row.askingPrice) +
    ' ask, ' + row.discountPercent + '% below the lowest qualifying closed comp (' + dollars.format(row.compFloor) + ').');
  return { toolResult, answer: summary + 'I found ' + matched + ' candidates, showing the top ' + candidates.length +
    '.\n\n' + lines.join('\n') + '\n\nThese are screening candidates, not appraisals or offers. Verify condition, terms, and title before underwriting.' };
}
