import { createHash } from 'node:crypto';

const stagingServiceId = 'srv-dc779b49v7es73ak3sh0';
const stagingDatabaseHost = 'dpg-dc72f9i9lscs739pkoj0-a';
const evidenceFields = ['leadId', 'checkedAt', 'recordedAt', 'budget', 'authority', 'need', 'timelineDays', 'urgent'];
const needs = new Set(['relocation', 'property maintenance', 'estate administration', 'financial planning', 'sale timing']);
const authorities = new Set(['owner', 'co-owner', 'authorized representative']);

export function selectStagingLeadEvidence(evidence, config, now = Date.now()) {
  const disabled = () => new Error('staging_lead_pilot_disabled');
  if (config.enabled !== 'true' || config.serviceId !== stagingServiceId || !config.approvedLeadId) throw disabled();
  const db = URL.parse(config.databaseUrl);
  if (!db || !['postgresql:', 'postgres:'].includes(db.protocol) || db.hostname !== stagingDatabaseHost
      || [...db.searchParams.keys()].some(key => key !== 'application_name')) throw disabled();

  const invalid = () => new Error('staging_lead_evidence_invalid');
  if (!evidence || Object.getPrototypeOf(evidence) !== Object.prototype
      || Object.keys(evidence).length !== evidenceFields.length
      || !evidenceFields.every(key => Object.hasOwn(evidence, key))
      || evidence.leadId !== config.approvedLeadId
      || !/^[a-zA-Z0-9_-]{1,160}$/.test(evidence.leadId)
      || !authorities.has(evidence.authority) || !needs.has(evidence.need)
      || !Number.isSafeInteger(evidence.budget) || evidence.budget < 1 || evidence.budget > 100000000
      || !Number.isSafeInteger(evidence.timelineDays) || evidence.timelineDays < 1 || evidence.timelineDays > 3650
      || typeof evidence.urgent !== 'boolean') throw invalid();

  if (![evidence.checkedAt, evidence.recordedAt].every(value =>
    typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value))) throw invalid();
  const checked = Date.parse(evidence.checkedAt);
  const recorded = Date.parse(evidence.recordedAt);
  if (!Number.isFinite(now) || !Number.isFinite(checked) || !Number.isFinite(recorded)
      || checked > now || now - checked > 60000 || recorded > checked || now - recorded > 86400000) {
    throw new Error('staging_lead_evidence_stale');
  }

  const bant = {
    budget: String(evidence.budget), authority: evidence.authority, need: evidence.need,
    timeline: evidence.timelineDays + ' days', urgency: evidence.urgent ? 'time-sensitive' : 'standard',
  };
  return {
    checkedAt: new Date(checked).toISOString(),
    recordedAt: new Date(recorded).toISOString(),
    leadReference: createHash('sha256').update(evidence.leadId).digest('hex'),
    bant,
    summary: 'Approved lead evidence. Budget: ' + bant.budget + '. Authority: ' + bant.authority +
      '. Need: ' + bant.need + '. Timeline: ' + bant.timeline + '. Urgency: ' + bant.urgency + '.',
  };
}
