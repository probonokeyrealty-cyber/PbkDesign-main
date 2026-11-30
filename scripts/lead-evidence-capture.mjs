import { randomUUID } from 'node:crypto';
import { resolveLeadReviewEvidence } from './lead-review-evidence.mjs';

const leadKey = /^[a-z0-9_-][a-z0-9_.:-]{0,255}$/i;
const revisionKey = /^[a-z0-9][a-z0-9._-]{0,95}$/i;
const fields = {
  askingPrice: (value) => Number.isSafeInteger(value) && value > 0,
  authority: (value) => value === 'confirmed' || value === 'unresolved',
};

const fail = (status, error) => ({ status, body: { ok: false, error } });
const success = (evidence) => ({ status: 200, body: { ok: true, evidence } });

export async function leadEvidenceRequest(db, { method, session, leadId, body }) {
  if (!session?.ok) return fail(401, 'PBK staff sign-in is required.');
  if (typeof leadId !== 'string' || !leadKey.test(leadId)) return fail(400, 'Choose an exact saved lead.');
  if (method !== 'GET' && method !== 'POST') return fail(405, 'Unsupported evidence request.');
  if (!db) return fail(503, 'Saved lead evidence is temporarily unavailable.');
  const { field, value, expectedRevision } = body || {};
  if (method === 'POST' && (
    typeof field !== 'string' || !Object.hasOwn(fields, field) || !fields[field](value)
    || !(expectedRevision === null || (typeof expectedRevision === 'string' && revisionKey.test(expectedRevision)))
  )) return fail(400, 'Choose a valid value and load its current evidence before confirming.');

  const { rows } = await db.query(
    `SELECT lead_review_evidence FROM public.lead_profiles
     WHERE id = $1 AND COALESCE(workspace_id, 'pbk') = 'pbk'`,
    [leadId]
  );
  if (!rows.length) return fail(404, 'Saved lead not found.');
  const saved = rows[0].lead_review_evidence;
  const evidence = resolveLeadReviewEvidence({ leadId }, leadId, saved);
  if (method === 'GET') return success(evidence);

  const current = evidence[field];
  if (current.status === 'conflicting' || current.status === 'unverified') {
    return fail(409, 'This evidence has conflicting or unverified revisions. Review the saved history before confirming a change.');
  }
  if (current.value === value) return success(evidence);
  const previous = current.revision;
  if ((previous?.id ?? null) !== expectedRevision) {
    return fail(409, 'This evidence changed. Reload the saved evidence before confirming.');
  }
  const actor = String(session.actor || '').trim();
  if (!actor || /[\x00-\x1f\x7f]/.test(actor)) return fail(401, 'Sign in again to record the confirming staff member.');
  const now = Math.max(Date.now(), previous ? Date.parse(previous.recordedAt) + 1 : 0);
  const nextRevision = {
    id: randomUUID(), value, actor,
    source: 'staff_verified',
    recordedAt: new Date(now).toISOString(),
    ...(previous ? { supersedes: previous.id } : {}),
  };
  const next = { ...saved, [field]: [...(saved?.[field] || []), nextRevision] };
  const updated = await db.query(
    `UPDATE public.lead_profiles SET lead_review_evidence = $2::jsonb
     WHERE id = $1 AND COALESCE(workspace_id, 'pbk') = 'pbk'
       AND lead_review_evidence IS NOT DISTINCT FROM $3::jsonb
     RETURNING lead_review_evidence`,
    [leadId, JSON.stringify(next), saved === null ? null : JSON.stringify(saved)]
  );
  if (!updated.rows.length) return fail(409, 'This evidence changed. Reload the saved evidence before confirming.');
  return success(resolveLeadReviewEvidence({ leadId }, leadId, updated.rows[0].lead_review_evidence));
}
