import { createHmac } from 'node:crypto';
import { canonicalJson, withPgTransaction } from './skill-governance-store.mjs';
import { readHighLevelContactBindings } from './highlevel-lead-tasks.mjs';

const identifier = /^[a-zA-Z0-9_-]{1,120}$/;
const isId = (value) => typeof value === 'string' && identifier.test(value);
const clean = (value) => typeof value === 'string' ? value.trim() : '';
const label = (value) => clean(value).toLowerCase().replace(/[-_\s]+/g, ' ');
const phoneKey = (value) => clean(value).replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
const emailKey = (value) => clean(value).toLowerCase();
const jvTags = new Set(['jv partner', 'jv partners', 'joint venture partner', 'joint venture partners']);
const rolesByPipeline = new Map([['realtor partners', 'realtors'], ['cash investor buyers', 'investors']]);
const isFixture = (value) => /^(?:\[PBK QA\]|PBK QA\b|QA NO OUTREACH\b|\(Example\))/i.test(clean(value));
const isFixtureContact = (contact) => isFixture(contact.contactName || contact.name) ||
  (Array.isArray(contact.tags) && contact.tags.some((tag) => ['pbk qa', 'pbk internal qa', 'internal qa'].includes(label(tag))));

export async function readGhlRevenueSnapshot({ locationId, token, fetchImpl = fetch }) {
  if (!isId(locationId) || !token) throw new Error('HighLevel read access is not configured.');
  const request = async (path, body) => {
    const response = await fetchImpl(`https://services.leadconnectorhq.com${path}`, {
      method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
      headers: { Authorization: `Bearer ${token}`, Version: 'v3', 'Content-Type': 'application/json' },
      redirect: 'error', signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) throw new Error(`HighLevel read failed (${response.status}).`);
    return response.json();
  };
  const readPages = async (path, field, limitField, sortField, cursorField) => {
    const result = [];
    let searchAfter;
    for (let page = 0; page < 50; page += 1) {
      const body = { locationId, [limitField]: 200, sort: [{ field: sortField, direction: 'asc' }], searchAfter };
      const items = (await request(path, body))[field];
      if (!Array.isArray(items)) throw new Error(`Invalid HighLevel ${field} response.`);
      result.push(...items);
      if (items.length < 200) return result;
      const next = items.at(-1)?.[cursorField];
      if (!Array.isArray(next) || !next.length || canonicalJson(next) === canonicalJson(searchAfter)) break;
      searchAfter = next;
    }
    throw new Error(`HighLevel ${field} pagination is incomplete.`);
  };
  const [catalog, opportunities, contacts] = await Promise.all([
    request(`/opportunities/pipelines?locationId=${encodeURIComponent(locationId)}`),
    readPages('/opportunities/search', 'opportunities', 'limit', 'date_added', 'sort'),
    readPages('/contacts/search', 'contacts', 'pageLimit', 'dateAdded', 'searchAfter'),
  ]);
  return { locationId, pipelines: catalog.pipelines, opportunities, contacts };
}

export function planGhlRevenueSync(snapshot, profiles, bindings = {}, holds = {}) {
  const { locationId, pipelines, opportunities, contacts } = snapshot;
  if (!isId(locationId) || ![pipelines, opportunities, contacts].every(Array.isArray) ||
    [...pipelines, ...opportunities, ...contacts].some((row) => !isId(row?.id) || row.locationId !== locationId)) {
    throw new Error('HighLevel response contains invalid or cross-location records.');
  }
  for (const records of [pipelines, opportunities, contacts]) {
    if (new Set(records.map(({ id }) => id)).size !== records.length) throw new Error('Repeated HighLevel records.');
  }
  const pipelineById = new Map(pipelines.map((pipeline) => [pipeline.id, pipeline]));
  const contactById = new Map(contacts.map((contact) => [contact.id, contact]));
  const heldContacts = new Set(holds.contactIds || []);
  const heldOpportunities = new Set(holds.opportunityIds || []);
  const byContact = new Map();
  let excluded = 0;
  let reviewedHolds = 0;
  for (const opportunity of opportunities) {
    if (heldOpportunities.has(opportunity.id) || heldContacts.has(opportunity.contactId)) {
      reviewedHolds += 1;
      continue;
    }
    const pipeline = pipelineById.get(opportunity.pipelineId);
    const contact = contactById.get(opportunity.contactId);
    const stage = pipeline?.stages?.find((item) => item.id === opportunity.pipelineStageId);
    if (!pipeline || !stage) throw new Error('HighLevel opportunity has an unknown pipeline or stage.');
    if (!contact || label(pipeline.name).includes('recruiting') || label(pipeline.name).includes('reqruiting') ||
        isFixture(opportunity.name) || isFixtureContact(contact)) {
      excluded += 1;
      continue;
    }
    const rows = byContact.get(contact.id) || [];
    rows.push({ id: opportunity.id, pipelineId: pipeline.id, pipeline: pipeline.name, stageId: stage.id,
      stage: stage.name, status: clean(opportunity.status), value: opportunity.monetaryValue ?? null });
    byContact.set(contact.id, rows);
  }
  const candidates = [];
  const previouslyLinked = new Set(profiles.filter(({ raw }) => raw?.ghlRelationship?.locationId === locationId)
    .map(({ raw }) => raw.ghlRelationship.contactId));
  for (const contact of contacts) {
    const name = clean(contact.contactName || contact.name || [contact.firstName, contact.lastName].filter(Boolean).join(' '));
    if (heldContacts.has(contact.id) || isFixture(name) || isFixtureContact(contact)) continue;
    const linked = (byContact.get(contact.id) || []).sort((a, b) => a.id.localeCompare(b.id));
    const roles = new Set(linked.map(({ pipeline }) => rolesByPipeline.get(label(pipeline))).filter(Boolean));
    if (Array.isArray(contact.tags) && contact.tags.some((tag) => jvTags.has(label(tag)))) roles.add('jv-partners');
    if (linked.length || roles.size || previouslyLinked.has(contact.id)) {
      candidates.push({ contact, name, linked, roles: [...roles].sort() });
    }
  }

  // Contact details identify possible duplicates for review. Only provider IDs can authorize a match.
  const index = (rows, key) => {
    const values = new Map();
    for (const row of rows) {
      const value = key(row);
      if (value) values.set(value, [...(values.get(value) || []), row]);
    }
    return values;
  };
  const byEmail = index(profiles, (profile) => emailKey(profile.email));
  const byPhone = index(profiles, (profile) => phoneKey(profile.phone));
  const providerEmails = index(contacts, (contact) => emailKey(contact.email));
  const providerPhones = index(contacts, (contact) => phoneKey(contact.phone));
  const exactProfiles = index(profiles, (profile) => {
    const key = profile.raw?.ghlRelationship;
    return key?.locationId === locationId ? key.contactId : isId(bindings[profile.id]) ? bindings[profile.id] : '';
  });
  const opportunityProfiles = index(profiles, (profile) => {
    const key = profile.raw?.ghlPipeline;
    return key?.locationId === locationId ? key.opportunityId : '';
  });
  const occupied = new Set(profiles.map(({ id }) => id));
  const exactMatches = new Map(candidates.map(({ contact, linked }) => [contact.id,
    new Set([...(exactProfiles.get(contact.id) || []),
      ...linked.flatMap(({ id }) => opportunityProfiles.get(id) || [])])
  ]));
  const claimedProfiles = index([...exactMatches].flatMap(([contactId, matches]) =>
    [...matches].map(({ id }) => ({ id, contactId }))), ({ id }) => id);
  const writes = [];
  const listCounts = { realtors: 0, investors: 0, 'jv-partners': 0 };
  let conflicts = 0;
  let unchanged = 0;
  for (const { contact, name, linked, roles } of candidates.sort((a, b) => a.contact.id.localeCompare(b.contact.id))) {
    const matches = exactMatches.get(contact.id);
    const existing = [...matches][0];
    const email = emailKey(contact.email);
    const phone = phoneKey(contact.phone);
    const collision = [...(byEmail.get(email) || []), ...(byPhone.get(phone) || [])].some((row) => row !== existing);
    const id = existing?.id || `ghl-${locationId}-${contact.id}`;
    const current = existing?.raw?.ghlRelationship;
    if (matches.size > 1 || (claimedProfiles.get(id)?.length || 0) > 1 ||
        (current && (current.locationId !== locationId || current.contactId !== contact.id)) ||
        (!existing && (occupied.has(id) || collision || (providerEmails.get(email)?.length || 0) > 1 ||
          (providerPhones.get(phone)?.length || 0) > 1))) {
      conflicts += 1;
      continue;
    }
    const restricted = contact.dnd !== false || Object.values(contact.dndSettings || {})
      .some((entry) => entry?.status && entry.status !== 'inactive');
    const relationship = { locationId, contactId: contact.id, roles, opportunities: linked, restricted };
    for (const role of roles) listCounts[role] += 1;
    if (canonicalJson(relationship) === canonicalJson(current) && (!restricted || existing.dnc)) {
      unchanged += 1;
      continue;
    }
    writes.push({ id, name: name || 'GoHighLevel contact', existing: Boolean(existing), relationship, restricted });
  }
  return { writes, conflicts, excluded, reviewedHolds, unchanged, candidates: candidates.length, listCounts };
}

export function readGhlSyncHolds(value = {}) {
  const { contactIds = [], opportunityIds = [] } = value || {};
  if (![contactIds, opportunityIds].every((ids) => Array.isArray(ids) && ids.length <= 1000 && ids.every(isId))) return null;
  return { contactIds: [...new Set(contactIds)].sort(), opportunityIds: [...new Set(opportunityIds)].sort() };
}

export async function syncGhlRevenueProfiles({ pool, snapshot, secret, mode, reviewToken, contactMap, holds = {} }) {
  const bindings = readHighLevelContactBindings(contactMap);
  if (!bindings) throw new Error('HighLevel contact links are invalid.');
  return withPgTransaction(pool, async (client) => {
    if (mode === 'apply') await client.query('LOCK TABLE public.lead_profiles IN SHARE ROW EXCLUSIVE MODE');
    else await client.query('SET TRANSACTION READ ONLY');
    const { rows } = await client.query(`SELECT id, raw, phone, email, dnc FROM public.lead_profiles
      WHERE COALESCE(workspace_id, 'pbk') = 'pbk' ORDER BY id LIMIT 10001`);
    if (rows.length > 10000) throw new Error('PBK roster exceeds the sync review limit.');
    const { writes, ...summary } = planGhlRevenueSync(snapshot, rows, bindings, holds);
    const token = createHmac('sha256', secret).update(canonicalJson({ locationId: snapshot.locationId, holds, writes, summary })).digest('hex');
    if (mode === 'apply' && reviewToken !== token) return { stale: true };
    if (mode === 'apply') {
      for (const { id, name, existing, relationship, restricted } of writes) {
        const raw = { ghlRelationship: relationship };
        if (existing) {
          await client.query(`UPDATE public.lead_profiles
            SET raw = COALESCE(raw, '{}'::jsonb) || $2::jsonb, dnc = dnc OR $3, updated_at = NOW()
            WHERE id = $1 AND COALESCE(workspace_id, 'pbk') = 'pbk'`, [id, JSON.stringify(raw), restricted]);
        } else {
          // A mirrored relationship has no outreach destination or enrollment. Its CRM record owns contact details.
          await client.query(`INSERT INTO public.lead_profiles (id, source, status, stage, lead_name, dnc, raw)
            VALUES ($1, 'gohighlevel', 'new', 'new', $2, $3, $4::jsonb)`,
          [id, name, restricted, JSON.stringify({ ...raw, seller: { name } })]);
        }
      }
    }
    return { locationId: snapshot.locationId, ...summary, creates: writes.filter(({ existing }) => !existing).length,
      updates: writes.filter(({ existing }) => existing).length, ...(mode === 'preview' ? { reviewToken: token } : {}) };
  });
}
