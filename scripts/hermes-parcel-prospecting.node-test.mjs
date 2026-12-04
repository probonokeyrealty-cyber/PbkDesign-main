import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { CITY_BOUNDARY, COUNTY_PARCELS, createHermesParcelProspecting } from './hermes-parcel-prospecting.mjs';
import { FRANKLIN_PARCELS, franklinParcelSource } from './franklin-parcel-source.mjs';

test('Franklin search and queue require county identity, approval and a fresh duplicate check', async () => {
  const parcelId = '2906S02W2093000F0010';
  const record = { CO_NO: 29, PARCEL_ID: parcelId, PHY_ADDR1: '4258 ST TERESA AVE',
    PHY_CITY: 'ST TERESA', PHY_ZIPCD: 32346, ASMNT_YR: 2026, OWN_NAME: 'fixture excluded' };
  let rows = [record];
  let saves = 0;
  const approvals = [];
  const leads = [];
  const agent = createHermesParcelProspecting({
    countySource: franklinParcelSource,
    fetchImpl: async (value) => {
      const url = new URL(value);
      assert.equal(url.origin + url.pathname, FRANKLIN_PARCELS + '/query');
      assert.equal(url.searchParams.get('where'), `CO_NO = 29 AND PARCEL_ID = '${parcelId}'`);
      assert.doesNotMatch(url.searchParams.get('outFields'), /OWN_|\*/);
      return Response.json({ features: rows.map(attributes => ({ attributes })) });
    },
    loadLeads: async () => leads,
    approvals: () => approvals,
    sign: value => createHmac('sha256', 'fixture only').update(value).digest('base64url'),
    recordSavedLead: async (approval, leadId) => { approval.metadata.savedLeadId = leadId; },
    createApproval: async (value) => {
      const approval = { ...value, status: 'pending' };
      approvals.push(approval);
      return { approval };
    },
    saveLead: async (feature) => {
      saves++;
      assert.equal(feature.properties.jurisdiction, '12037');
      assert.equal(feature.properties.situs.state, 'FL');
      assert.ok(!JSON.stringify(feature).includes(record.OWN_NAME));
      return { ok: true, leadId: 'new-lead', created: true };
    },
  });
  await assert.rejects(agent.discover({ term: "' INVALID" }), { status: 400 });
  assert.deepEqual((await agent.discover({ term: parcelId.toLowerCase() })).records, [{
    parcelId, line1: record.PHY_ADDR1, city: record.PHY_CITY, zip: '32346', rollYear: 2026,
  }]);
  rows = [{ ...record, CO_NO: 33 }];
  await assert.rejects(agent.requestApproval(parcelId), { status: 409 });
  rows = [record, record];
  await assert.rejects(agent.requestApproval(parcelId), { status: 409 });
  rows = [record];
  const { approvalId } = await agent.requestApproval(parcelId);
  await assert.rejects(agent.save(parcelId, approvalId), { status: 409 });
  assert.equal(agent.reviewQueue().items[0].status, 'pending');
  assert.equal((await agent.requestApproval(parcelId)).approvalId, approvalId);
  approvals[0].status = 'approved';
  assert.equal((await agent.save(parcelId, approvalId)).leadId, 'new-lead');
  assert.equal(agent.reviewQueue().items[0].leadId, 'new-lead');
  leads.push({ id: 'existing', property: { address: '4258 St Teresa Avenue, St Teresa, FL 32346', zip: '32346', state: 'FL' } });
  assert.equal((await agent.save(parcelId, approvalId)).leadId, 'existing');
  assert.equal(saves, 1);
  rows = [{ ...record, PHY_ADDR1: '4260 ST TERESA AVE' }];
  await assert.rejects(agent.save(parcelId, approvalId), { status: 409 });
});

const boundary = [[[-118.48, 34.16], [-118.42, 34.16], [-118.42, 34.22], [-118.48, 34.22], [-118.48, 34.16]]];
const records = [
  { AIN: '2201000001', SitusAddress: '100 TEST AVE', SitusCity: 'LOS ANGELES CA', SitusZIP: '91405-0001', UseDescription: 'Single', SQFTmain1: 1800, CENTER_LAT: 34.2, CENTER_LON: -118.45 },
  { AIN: '2201000002', SitusAddress: '102 TEST AVE', SitusCity: 'LOS ANGELES CA', SitusZIP: '91405', UseDescription: 'Single', SQFTmain1: 2400, CENTER_LAT: 34.2, CENTER_LON: -118.44 },
  { AIN: '2201000003', SitusAddress: '104 TEST AVE', SitusCity: 'LOS ANGELES CA', SitusZIP: '91405', UseDescription: 'Single', SQFTmain1: 5000, CENTER_LAT: 34.3, CENTER_LON: -118.45 },
];

function fixture(prioritize, { cityUnavailable = false, exportFeatures = [] } = {}) {
  const approvals = [];
  const leads = [];
  const calls = [];
  const agent = createHermesParcelProspecting({
    fetchImpl: async (value) => {
      const url = new URL(value);
      calls.push(url);
      if (url.href.startsWith(CITY_BOUNDARY)) {
        return cityUnavailable ? new Response(null, { status: 503 }) :
          Response.json({ features: [{ geometry: { rings: boundary } }] });
      }
      if (url.hostname === 'hub.arcgis.com') {
        return Response.json({ type: 'FeatureCollection', features: exportFeatures });
      }
      assert.ok(url.href.startsWith(COUNTY_PARCELS));
      const ain = url.searchParams.get('where').match(/AIN = '(\d+)'/)?.[1];
      return Response.json({ features: records.filter(row => !ain || row.AIN === ain).map(attributes => ({ attributes })) });
    },
    prioritize,
    loadLeads: async () => leads,
    approvals: () => approvals,
    sign: (value) => createHmac('sha256', 'fixture only').update(value).digest('base64url'),
    createApproval: async (value) => {
      const approval = { ...value, status: 'pending' };
      approvals.push(approval);
      return { approval };
    },
    saveLead: async ({ properties }) => {
      const leadId = 'parcel-lead';
      leads.push({ leadId, property: { ...properties.situs, parcelId: properties.parcelId, county: properties.county } });
      return { ok: true, leadId, created: true };
    },
  });
  return { agent, approvals, leads, calls };
}

test('live status reads only the approval bound to the requested Van Nuys parcel', async () => {
  const { agent, approvals, calls } = fixture();
  const { approvalId } = await agent.requestApproval('2201000001');
  const countyCalls = calls.length;
  assert.deepEqual(agent.approvalStatus('2201000001', approvalId), { ok: true, status: 'pending' });
  approvals[0].status = 'approved';
  assert.deepEqual(agent.approvalStatus('2201000001', approvalId), { ok: true, status: 'approved' });
  assert.throws(() => agent.approvalStatus('2201000002', approvalId), { status: 404 });
  approvals[0].status = 'rejected';
  assert.deepEqual(agent.approvalStatus('2201000001', approvalId), { ok: true, status: 'rejected' });
  delete approvals[0].metadata.parcelBinding;
  assert.throws(() => agent.approvalStatus('2201000001', approvalId), { status: 404 });
  assert.equal(calls.length, countyCalls);
});

test('city query outage uses the official export only for the certified Van Nuys boundary', async () => {
  const { agent, calls } = fixture(undefined, {
    cityUnavailable: true,
    exportFeatures: [
      { properties: { NAME: 'NORTH HOLLYWOOD NC' }, geometry: { type: 'Polygon', coordinates: boundary } },
      { properties: { NAME: 'VAN NUYS NC' }, geometry: { type: 'Polygon', coordinates: boundary } },
    ],
  });
  const result = await agent.match('2201000001');
  assert.equal(result.record.parcelId, '2201000001');
  await assert.rejects(agent.match('2201000003'), { status: 409 });
  assert.equal(calls.filter(url => url.hostname === 'hub.arcgis.com').length, 1);
});

test('city query outage fails closed when the export lacks the exact certified boundary', async () => {
  const { agent, calls } = fixture(undefined, {
    cityUnavailable: true,
    exportFeatures: [{ properties: { NAME: 'WEST VAN NUYS NC' }, geometry: { type: 'Polygon', coordinates: boundary } }],
  });
  await assert.rejects(agent.match('2201000001'), { status: 503 });
  assert.equal(calls.some(url => url.href.startsWith(COUNTY_PARCELS)), false);
});

test('county evidence stays within the certified boundary and Hermes receives anonymized rows', async () => {
  const { agent, calls, leads, approvals } = fixture((evidence) => {
    assert.deepEqual(Object.keys(evidence[0]), ['index', 'use', 'sqft', 'units', 'yearBuilt']);
    return [1, 0];
  });
  const result = await agent.discover({ singleFamily: true, minSqft: 1500 });
  assert.equal(result.ranking, 'hermes');
  assert.deepEqual(result.records.map(row => row.parcelId), ['2201000001', '2201000002']);
  assert.deepEqual(result.records.map(({ longitude, latitude }) => [longitude, latitude]), [
    [-118.45, 34.2],
    [-118.44, 34.2],
  ]);
  assert.match(calls[1].searchParams.get('where'), /SQFTmain1 >= 1500/);
  assert.deepEqual(leads, []);
  assert.deepEqual(approvals, []);
  await assert.rejects(agent.discover({ minSqft: "0 OR 1=1" }), { status: 400 });
});

test('approval is exact and replay safe, and a later CRM match is reused', async () => {
  const { agent, approvals, leads } = fixture(() => [0, 0]);
  assert.equal((await agent.discover()).ranking, 'building_area');
  await assert.rejects(agent.match('2201000003'), { status: 409 });
  assert.equal((await agent.match('2201000001')).match.status, 'no_match');
  const [request, repeat] = await Promise.all([
    agent.requestApproval('2201000001'), agent.requestApproval('2201000001'),
  ]);
  assert.equal(request.approvalId, repeat.approvalId);
  assert.equal(approvals.length, 1);
  await assert.rejects(agent.save('2201000001', request.approvalId), { status: 409 });
  approvals[0].status = 'approved';
  await assert.rejects(agent.save('2201000002', request.approvalId), { status: 409 });
  approvals.push({ ...approvals[0], id: 'forged' });
  await assert.rejects(agent.save('2201000001', 'forged'), { status: 409 });
  const saved = await agent.save('2201000001', request.approvalId);
  const second = await agent.save('2201000001', request.approvalId);
  assert.equal(saved.leadId, second.leadId);
  assert.equal(second.created, false);
  assert.equal(leads.length, 1);
  assert.equal((await agent.match('2201000001')).match.leadId, saved.leadId);
});

test('a conflicting parcel ID at the same address blocks a new lead approval', async () => {
  const { agent, leads, approvals } = fixture();
  leads.push({
    leadId: 'conflicting-record',
    property: { line1: '100 Test Avenue', zip: '91405', state: 'CA', county: 'Los Angeles', parcelId: '2201000009' },
  });
  assert.equal((await agent.match('2201000001')).match.status, 'ambiguous');
  assert.equal((await agent.requestApproval('2201000001')).match.status, 'ambiguous');
  assert.equal(approvals.length, 0);
});
