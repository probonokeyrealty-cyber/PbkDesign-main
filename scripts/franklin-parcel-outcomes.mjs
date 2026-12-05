import { randomUUID, timingSafeEqual } from 'node:crypto';

export const FRANKLIN_OUTCOME_TYPE = 'prospecting-outcome';
const milestones = [
  ['offer', 'Offer issued'],
  ['closing', 'Closing recorded'],
  ['fee', 'Collected fee reconciled'],
];

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

export function matchesOutcomeSignature(actual, expected) {
  return typeof actual === 'string' && typeof expected === 'string' && actual.length === expected.length &&
    Buffer.from(actual).length === Buffer.from(expected).length &&
    timingSafeEqual(Buffer.from(actual), Buffer.from(expected));
}

export function franklinSavedLeadKey({ approvalId, parcelId, leadId }) {
  return JSON.stringify(['franklin-saved-lead', approvalId, parcelId, leadId]);
}

function evidenceKey({ stage, date, reference, amountCents }) {
  return [stage, date, reference, amountCents];
}

function outcomeSignatureInput(id, parcel, evidence) {
  return JSON.stringify([FRANKLIN_OUTCOME_TYPE, id, parcel.approvalId, parcel.parcelId, parcel.leadId,
    ...evidenceKey(evidence)]);
}

export function isVerifiedProspectingOutcome(item, sign) {
  const { parcelApprovalId, parcelId, evidence, binding } = item.metadata || {};
  return item.type === FRANKLIN_OUTCOME_TYPE && item.source === 'hermes-prospecting' &&
    item.leadId && parcelApprovalId && parcelId && evidence &&
    matchesOutcomeSignature(binding, sign(outcomeSignatureInput(item.id, {
      approvalId: parcelApprovalId, parcelId, leadId: item.leadId,
    }, evidence)));
}

export function projectProspectingOutcomeStages(linked) {
  let priorApproved = true;
  return milestones.map(([stage, label]) => {
    const active = linked.filter(item => item.metadata.evidence.stage === stage &&
      ['pending', 'approved'].includes(item.status));
    const item = active.length === 1 ? active[0] : null;
    const status = !priorApproved ? 'locked' : active.length > 1 ? 'conflict' : item?.status || 'available';
    priorApproved = status === 'approved';
    return { stage, label, status, approvalId: item?.id || null, evidence: item?.metadata.evidence || null };
  });
}

function validateEvidence(input, today) {
  const { stage, date, amount } = input;
  const reference = typeof input.reference === 'string' ? input.reference.trim() : '';
  if (!milestones.some(([key]) => stage === key)) fail(400, 'Select an outcome to record.');
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date < '1900-01-01' ||
      date > today || Number.isNaN(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) {
    fail(400, 'Enter the actual outcome date.');
  }
  if (!/^[a-z0-9][a-z0-9_.:#-]{2,79}$/i.test(reference)) {
    fail(400, 'Enter an internal evidence reference of 3 to 80 characters. Use letters, numbers, or . _ : # -');
  }
  let amountCents = null;
  if (stage !== 'closing') {
    if (typeof amount !== 'string' || !/^\d{1,8}(?:\.\d{1,2})?$/.test(amount)) fail(400, 'Enter a USD amount with up to two decimals.');
    const [dollars, cents = ''] = amount.split('.');
    amountCents = Number(dollars) * 100 + Number(cents.padEnd(2, '0'));
    if (amountCents <= 0) fail(400, 'Enter a positive USD amount.');
  }
  return { stage, date, reference, amountCents };
}

export function createFranklinOutcomeTracker({
  loadParcel, loadApprovals, createApproval, sign, today = () => new Date().toISOString().slice(0, 10),
}) {
  const inFlight = new Set();

  function signOutcome(id, parcel, evidence) {
    return sign(outcomeSignatureInput(id, parcel, evidence));
  }

  async function resolve(approvalId) {
    if (typeof approvalId !== 'string' || !/^[\w-]{1,128}$/.test(approvalId)) fail(400, 'Select a parcel review.');
    const parcel = await loadParcel(approvalId);
    if (!parcel) fail(404, 'Save the approved parcel to Leads before recording outcomes.');
    return parcel;
  }

  async function readParcel(parcel) {
    const { approvalId } = parcel;
    const approvals = await loadApprovals(parcel.leadId);
    const verified = approvals.filter(item => item.leadId === parcel.leadId && isVerifiedProspectingOutcome(item, sign));
    if (verified.some(item => item.metadata.parcelApprovalId !== approvalId && ['pending', 'approved'].includes(item.status))) {
      fail(409, 'This lead is already tracked under a different parcel review.');
    }
    const linked = verified.filter(item => item.metadata.parcelApprovalId === approvalId && item.metadata.parcelId === parcel.parcelId);
    const stages = projectProspectingOutcomeStages(linked);
    const fee = stages.at(-1);
    return { ok: true, parcel, stages, collectedFeeCents: fee.status === 'approved' ? fee.evidence.amountCents : null };
  }

  async function request(approvalId, input = {}) {
    const evidence = validateEvidence(input, today());
    const parcel = await resolve(approvalId);
    const { leadId } = parcel;
    if (inFlight.has(leadId)) fail(409, 'An outcome is being recorded. Refresh the tracker and try again.');
    inFlight.add(leadId);
    try {
      const current = await readParcel(parcel);
      const index = current.stages.findIndex(row => row.stage === evidence.stage);
      const stage = current.stages[index];
      if (stage.evidence && ['pending', 'approved'].includes(stage.status) &&
          JSON.stringify(evidenceKey(stage.evidence)) === JSON.stringify(evidenceKey(evidence))) return current;
      if (stage.status !== 'available') fail(409, 'Resolve the previous or existing outcome review first.');
      if (index && evidence.date < current.stages[index - 1].evidence.date) fail(409, 'This date precedes the prior milestone.');
      const id = randomUUID();
      const binding = signOutcome(id, current.parcel, evidence);
      if (!binding) fail(503, 'Outcome approvals are unavailable.');
      const created = await createApproval({
        id, type: FRANKLIN_OUTCOME_TYPE, source: 'hermes-prospecting',
        leadId: current.parcel.leadId, leadName: current.parcel.county ? `${current.parcel.county} parcel` : 'County parcel',
        address: current.parcel.address,
        notes: `${stage.label} · ${evidence.date} · evidence ${evidence.reference}${evidence.amountCents === null
          ? '' : ` · USD ${(evidence.amountCents / 100).toFixed(2)}`}. Evidence review only.`,
        metadata: { parcelApprovalId: approvalId, parcelId: current.parcel.parcelId, binding, evidence },
      });
      if (created?.approval?.id !== id || created.statePersist?.ok === false) fail(503, 'Outcome approval could not be recorded.');
      return readParcel(parcel);
    } finally {
      inFlight.delete(leadId);
    }
  }

  return { read: async approvalId => readParcel(await resolve(approvalId)), request };
}
