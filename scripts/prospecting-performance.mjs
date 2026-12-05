import { franklinParcelSource } from './franklin-parcel-source.mjs';
import { LOS_ANGELES_PARCEL_SOURCE, prospectingParcelBindingInput } from './hermes-parcel-prospecting.mjs';
import {
  franklinSavedLeadKey, isVerifiedProspectingOutcome, matchesOutcomeSignature, projectProspectingOutcomeStages,
} from './franklin-parcel-outcomes.mjs';

const sources = [
  { source: 'franklin-assessment', label: franklinParcelSource.label, tracksOutcomes: true },
  { source: 'los-angeles-assessment', label: LOS_ANGELES_PARCEL_SOURCE, tracksOutcomes: true },
];
const testPrefix = /^(?:qa|test|fixture|synthetic|sandbox|demo)(?:[-_: .#]|$)/i;

export function isProspectingTestRecord(record) {
  return [record, record?.metadata, record?.payload, record?.raw].some(value => value && (
    ['synthetic', 'isSynthetic', 'fixture', 'isFixture', 'isTest', 'test', 'testMode', 'is_test', 'is_synthetic', 'is_fixture']
      .some(key => value[key] === true || value[key] === 'true') ||
    ['id', 'leadId', 'dataMode', 'source'].some(key => testPrefix.test(String(value[key] || '')))
  ));
}

export function verifiedProspectingReview(row, sign) {
  if (row?.type !== 'prospecting-lead' || row.source !== 'hermes-prospecting') return null;
  const { parcelId, jurisdiction, parcelBinding } = row.metadata || {};
  const [, line1, city, state, zip] = /^(.+), ([^,]+), (FL|CA) (\d{5})$/.exec(row.address || '') || [];
  const source = jurisdiction === franklinParcelSource.jurisdiction && state === 'FL' && franklinParcelSource.validId(parcelId)
    ? sources[0].source
    : jurisdiction == null && state === 'CA' && /^\d{10}$/.test(parcelId) ? sources[1].source : null;
  if (!source ||
      !matchesOutcomeSignature(parcelBinding, sign(prospectingParcelBindingInput(row.id, { parcelId, line1, city, zip }, jurisdiction)))) {
    return null;
  }
  return { source, parcelId, county: state === 'FL' ? 'Franklin County' : 'Los Angeles County', approval: row };
}

export function summarizeProspectingSources(approvals, sign, excludedLeadIds = new Set()) {
  const rows = new Map(sources.map(source => [source.source, {
    ...source, reviews: 0, offers: source.tracksOutcomes ? 0 : null,
    closings: source.tracksOutcomes ? 0 : null, collectedFeeCents: source.tracksOutcomes ? 0 : null,
  }]));
  const reviews = new Map();
  const uniqueParcels = new Set();
  const byLead = new Map();
  for (const row of new Map(approvals.map(item => [item.id, item])).values()) {
    if (isProspectingTestRecord(row) || excludedLeadIds.has(row.leadId) ||
        excludedLeadIds.has(row.metadata?.savedLeadId)) continue;
    const review = verifiedProspectingReview(row, sign);
    if (review) {
      if (/^2999S99W9{8,}$/.test(review.parcelId) || review.parcelId === '9999999999') continue;
      reviews.set(row.id, review);
      const key = review.source + ':' + review.parcelId;
      if (!uniqueParcels.has(key)) rows.get(review.source).reviews++;
      uniqueParcels.add(key);
    } else if (isVerifiedProspectingOutcome(row, sign) && !testPrefix.test(row.metadata.evidence.reference)) {
      if (!byLead.has(row.leadId)) byLead.set(row.leadId, []);
      byLead.get(row.leadId).push(row);
    }
  }

  for (const [leadId, outcomes] of byLead) {
    const anchors = new Set(outcomes.filter(row => ['pending', 'approved'].includes(row.status))
      .map(row => row.metadata.parcelApprovalId));
    if (anchors.size !== 1) continue;
    const approvalId = anchors.values().next().value;
    const review = reviews.get(approvalId);
    if (!review || review.approval.status !== 'approved') continue;
    const { savedLeadId, savedLeadBinding } = review.approval.metadata;
    if ((savedLeadId && savedLeadId !== leadId) || (savedLeadBinding &&
        !matchesOutcomeSignature(savedLeadBinding, sign(franklinSavedLeadKey({ approvalId, parcelId: review.parcelId, leadId }))))) continue;
    const [offer, closing, fee] = projectProspectingOutcomeStages(outcomes.filter(row =>
      row.metadata.parcelApprovalId === approvalId && row.metadata.parcelId === review.parcelId));
    const totals = rows.get(review.source);
    if (offer.status === 'approved') totals.offers++;
    if (closing.status === 'approved') totals.closings++;
    if (fee.status === 'approved' && Number.isSafeInteger(fee.evidence.amountCents) && fee.evidence.amountCents > 0) {
      totals.collectedFeeCents += fee.evidence.amountCents;
    }
  }
  const result = [...rows.values()];
  return {
    sources: result,
    totals: Object.fromEntries(['reviews', 'offers', 'closings', 'collectedFeeCents'].map(metric =>
      [metric, result.reduce((sum, row) => sum + (row[metric] ?? 0), 0)])),
  };
}
