import test from 'node:test';
import assert from 'node:assert/strict';
import { selectStagingLeadEvidence } from './staging-lead-pilot.mjs';

const now = Date.parse('2026-12-01T20:00:01Z');
const checkedAt = '2026-12-01T20:00:00.000Z';
const evidence = { leadId: 'lead-approved', checkedAt, recordedAt: '2026-12-01T19:59:00.000Z', budget: 100000, authority: 'owner', need: 'relocation', timelineDays: 30, urgent: true };
const config = { enabled: 'true', serviceId: 'srv-dc779b49v7es73ak3sh0', databaseUrl: 'postgresql://staging@dpg-dc72f9i9lscs739pkoj0-a/test', approvedLeadId: 'lead-approved' };

test('uses narrowly scoped, fresh, contact-free evidence on the designated staging bridge', () => {
  const result = selectStagingLeadEvidence(evidence, config, now);
  assert.equal(result.checkedAt, checkedAt);
  assert.equal(result.recordedAt, evidence.recordedAt);
  assert.equal(result.bant.budget, '100000');
  assert(!JSON.stringify(result).includes('lead-approved'));
});

test('fails closed for production, another lead, a stale or future source, or injected contact data', () => {
  for (const changed of [{enabled: 'false'}, {serviceId:'srv-production'}, {databaseUrl:'postgresql://staging@wrong-db/test'}, {approvedLeadId:'another-lead'}]) {
    assert.throws(() => selectStagingLeadEvidence(evidence, {...config,...changed}, now));
  }
  for (const changed of [{email:'fixture@example.com'}, {leadId:'other-lead'}, {checkedAt:'2026-12-01T19:58:00Z'}, {recordedAt:'2026-11-29T00:00:00Z'}, {recordedAt:'2026-12-01T20:01:00Z'}, {need:'arbitrary free text'}]) {
    assert.throws(() => selectStagingLeadEvidence({...evidence,...changed}, config, now));
  }
});
