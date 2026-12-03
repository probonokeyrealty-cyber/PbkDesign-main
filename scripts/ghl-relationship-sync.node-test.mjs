import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { planGhlRevenueSync, readGhlRevenueSnapshot, readGhlSyncHolds, syncGhlRevenueProfiles } from './ghl-relationship-sync.mjs';

const locationId = 'fixture-location';
const pipeline = (id, name) => ({ id, locationId, name, stages: [{ id: 'review', name: 'Review' }] });
const contact = (id, extra = {}) => ({ id, locationId, contactName: `Contact ${id}`, dnd: false, tags: [], ...extra });
const opportunity = (id, contactId, pipelineId) => ({ id, locationId, contactId, pipelineId, pipelineStageId: 'review', status: 'open' });
const snapshot = {
  locationId,
  pipelines: [pipeline('agents', 'Realtor Partners'), pipeline('buyers', 'Cash Investor Buyers')],
  contacts: [contact('shared', { tags: ['JV Partner'], dnd: true }), contact('tag-only', { tags: ['JV Partners'] }),
    contact('qa', { tags: ['pbk-internal-qa', 'JV Partner'] }), contact('collision', { phone: '+1 202-555-0100' })],
  opportunities: [opportunity('a', 'shared', 'agents'), opportunity('b', 'shared', 'buyers'),
    opportunity('c', 'collision', 'buyers'), opportunity('d', 'qa', 'buyers')],
};

test('uses one exact profile for multiple roles and holds fixtures, collisions and foreign data', () => {
  const plan = planGhlRevenueSync(snapshot, [{ id: 'legacy', phone: '2025550100' }]);
  assert.equal(plan.conflicts, 1);
  assert.equal(plan.excluded, 1);
  assert.deepEqual(plan.writes.map(({ relationship }) => [relationship.contactId, relationship.roles]), [
    ['shared', ['investors', 'jv-partners', 'realtors']], ['tag-only', ['jv-partners']],
  ]);
  assert.equal(plan.writes[0].relationship.opportunities.length, 2);
  assert.throws(() => planGhlRevenueSync({ ...snapshot, locationId: 'other' }, []), /cross-location/);
});

test('holds existing profiles claimed by two different HighLevel contacts', () => {
  const profiles = [{ id: 'shared-profile', raw: { ghlPipeline: { locationId, opportunityId: 'a' } } }];
  const plan = planGhlRevenueSync(snapshot, profiles, { 'shared-profile': 'tag-only' });
  assert.equal(plan.conflicts, 2);
  assert.ok(plan.writes.every(({ id }) => id !== 'shared-profile'));
});

test('excludes exact reviewed contact and opportunity IDs without removing a separate valid relationship', () => {
  const holds = readGhlSyncHolds({ contactIds: ['tag-only'], opportunityIds: ['a', 'a'] });
  const plan = planGhlRevenueSync(snapshot, [], {}, holds);
  assert.equal(plan.reviewedHolds, 1);
  assert.equal(plan.writes.some(({ relationship }) => relationship.contactId === 'tag-only'), false);
  assert.deepEqual(plan.writes.find(({ relationship }) => relationship.contactId === 'shared').relationship.roles,
    ['investors', 'jv-partners']);
  assert.equal(readGhlSyncHolds({ contactIds: ['invalid/id'] }), null);
});

test('reads only HighLevel catalog and search endpoints and follows contact pagination', async () => {
  const requests = [];
  const fetchImpl = async (url, request) => {
    const path = new URL(url).pathname;
    const payload = request.body && JSON.parse(request.body);
    requests.push({ path, method: request.method, payload });
    if (path === '/opportunities/pipelines') return Response.json({ pipelines: snapshot.pipelines });
    if (path === '/opportunities/search') return Response.json({ opportunities: snapshot.opportunities });
    const contacts = payload.searchAfter ? snapshot.contacts : Array.from({ length: 200 }, (_, i) => ({ ...contact(`page-${i}`), searchAfter: [i] }));
    return Response.json({ contacts });
  };
  const result = await readGhlRevenueSnapshot({ locationId, token: 'test', fetchImpl });
  assert.equal(result.contacts.length, 204);
  assert.deepEqual(requests.map(({ path, method }) => [path, method]), [
    ['/opportunities/pipelines', 'GET'], ['/opportunities/search', 'POST'],
    ['/contacts/search', 'POST'], ['/contacts/search', 'POST'],
  ]);
  assert.deepEqual(requests.at(-1).payload.searchAfter, [199]);
  assert.equal(requests[1].payload.sort[0].field, 'date_added');
});

test('previews without writes, binds the reviewed plan, and updates the exact row with no duplicate', async () => {
  const db = await PGlite.create();
  const pool = { connect: async () => ({ query: db.query.bind(db), release() {} }) };
  try {
    await db.exec(`CREATE TABLE public.lead_profiles (id text PRIMARY KEY, workspace_id text DEFAULT 'pbk',
      lead_name text, source text, raw jsonb, phone text, email text, status text, stage text,
      dnc boolean DEFAULT false, updated_at timestamptz DEFAULT NOW());
      INSERT INTO public.lead_profiles (id, phone, raw) VALUES ('legacy', '2025550100', '{}'),
        ('existing', null, '{"savedNextStep":"Keep this","ghlPipeline":{"locationId":"fixture-location","opportunityId":"a"}}');`);
    const base = { pool, snapshot, secret: 'fixture-secret' };
    const preview = await syncGhlRevenueProfiles({ ...base, mode: 'preview' });
    assert.equal(preview.creates, 1);
    assert.equal(preview.updates, 1);
    assert.equal((await db.query('SELECT id FROM lead_profiles')).rows.length, 2);
    assert.deepEqual(await syncGhlRevenueProfiles({ ...base, mode: 'apply', reviewToken: 'stale' }), { stale: true });
    await syncGhlRevenueProfiles({ ...base, mode: 'apply', reviewToken: preview.reviewToken });
    const { rows } = await db.query('SELECT id, raw, phone, email, dnc FROM lead_profiles ORDER BY id');
    assert.equal(rows.length, 3);
    assert.equal(rows[0].id, 'existing');
    assert.equal(rows[0].raw.savedNextStep, 'Keep this');
    assert.equal(rows[0].dnc, true);
    assert.equal(rows[1].email, null);
    assert.equal((await syncGhlRevenueProfiles({ ...base, mode: 'preview' })).unchanged, 2);
    const fresh = { ...base, snapshot: { ...snapshot, contacts: snapshot.contacts.map((row) => row.id === 'tag-only' ? { ...row, tags: [] } : row) } };
    const tagChange = await syncGhlRevenueProfiles({ ...fresh, mode: 'preview' });
    assert.equal(tagChange.updates, 1);
    await syncGhlRevenueProfiles({ ...fresh, mode: 'apply', reviewToken: tagChange.reviewToken });
    assert.deepEqual((await db.query("SELECT raw->'ghlRelationship'->'roles' AS roles FROM lead_profiles WHERE id LIKE 'ghl-%'")).rows[0].roles, []);
  } finally {
    await db.close();
  }
});
