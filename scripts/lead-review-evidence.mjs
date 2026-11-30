const revisionKey = /^[a-z0-9][a-z0-9._-]{0,95}$/i;

function resolveField(rows, validValue, decided) {
  if (!Array.isArray(rows) || !rows.length) return { status: 'missing' };
  const byId = new Map();
  for (const row of rows) {
    if (!row || typeof row.id !== 'string' || !revisionKey.test(row.id) || byId.has(row.id)
        || row.source !== 'staff_verified' || !validValue(row.value)
        || typeof row.recordedAt !== 'string' || !Number.isFinite(Date.parse(row.recordedAt))) {
      return { status: 'unverified' };
    }
    byId.set(row.id, {
      id: row.id, value: row.value, source: row.source,
      recordedAt: new Date(row.recordedAt).toISOString(), supersedes: row.supersedes,
      actor: row.actor,
    });
  }
  const superseded = new Set();
  for (const row of byId.values()) {
    if (row.supersedes === undefined || row.supersedes === null) continue;
    const previous = byId.get(row.supersedes);
    if (!previous || previous.recordedAt >= row.recordedAt || superseded.has(previous.id)) {
      return { status: 'conflicting' };
    }
    superseded.add(previous.id);
  }
  const current = [...byId.values()].filter((row) => !superseded.has(row.id));
  if (current.length !== 1) return { status: 'conflicting' };
  const { id, value, source, recordedAt, actor } = current[0];
  const revision = { id, source, recordedAt, ...(typeof actor === 'string' && actor ? { actor } : {}) };
  return { status: decided(value) ? 'confirmed' : 'unresolved', value, revision };
}

export function resolveLeadReviewEvidence(lead, leadId, records) {
  if (!leadId || (lead?.leadId || lead?.id) !== leadId) return null;
  return {
    leadId,
    askingPrice: resolveField(records?.askingPrice, (value) => Number.isSafeInteger(value) && value > 0, () => true),
    authority: resolveField(records?.authority, (value) => ['confirmed', 'unresolved'].includes(value), (value) => value === 'confirmed'),
  };
}

export const authorityDiscoveryQuestion = 'Who is involved in deciding whether to sell, and who has final say?';
