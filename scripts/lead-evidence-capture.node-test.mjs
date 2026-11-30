import assert from 'node:assert/strict';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { startIsolatedBridge } from './bridge-smoke-isolation.mjs';
import { leadEvidenceRequest } from './lead-evidence-capture.mjs';
import { ensureSetterHandoffSchema, setterHandoffRequest } from './setter-handoffs.mjs';

test('staff confirmation appends exact-lead evidence and preserves the original Inbox snapshot', async () => {
  const db = new PGlite();
  try {
    await db.exec(`CREATE TABLE public.lead_profiles (
      id text PRIMARY KEY, workspace_id text, lead_review_evidence jsonb
    );
    INSERT INTO public.lead_profiles VALUES ('qa-a', 'pbk', NULL), ('qa-b', 'pbk', NULL), ('other', 'elsewhere', NULL);`);
    await ensureSetterHandoffSchema({ query: (sql) => db.exec(sql) });
    const session = { ok: true, actor: 'QA Operator' };
    const run = (method, body, leadId = 'qa-a', auth = session) =>
      leadEvidenceRequest(db, { method, session: auth, leadId, body });
    const body = { field: 'askingPrice', value: 180000, expectedRevision: null, actor: 'Spoof' };
    assert.equal((await run('POST', body, 'qa-a', null)).status, 401);
    assert.equal((await run('POST', body, 'other')).status, 404);
    assert.equal((await run('POST', { ...body, value: '180000' })).status, 400);
    const first = await run('POST', body);
    assert.equal(first.status, 200);
    const initial = first.body.evidence;
    const revision = initial.askingPrice.revision;
    assert.equal(revision.actor, session.actor);
    assert.ok(Number.isFinite(Date.parse(revision.recordedAt)));
    assert.equal((await run('POST', body)).body.evidence.askingPrice.revision.id, revision.id);
    const handoffId = 'f52d31ac-a73e-4661-bd9b-fedc35615678';
    const handoff = (method, fields) => setterHandoffRequest(db, { method, session, ...fields });
    const saved = await handoff('POST', {
      body: { id: handoffId, leadId: 'qa-a', leadName: 'Synthetic QA', agreement: true, simulation: true,
        time: '2030-02-10T15:30', zone: 'America/Los_Angeles', participants: 'QA', contactPlan: 'Simulation' },
      loadEvidence: async () => ({ evidence: (await run('GET')).body.evidence }),
    });
    assert.equal(saved.status, 201);
    assert.equal((await run('POST', { ...body, value: 165000 })).status, 409);
    const next = await run('POST', { ...body, value: 165000, expectedRevision: revision.id });
    assert.equal(next.status, 200);
    assert.equal(next.body.evidence.askingPrice.value, 165000);
    const { rows } = await db.query("SELECT lead_review_evidence FROM public.lead_profiles WHERE id = 'qa-a'");
    assert.equal(rows[0].lead_review_evidence.askingPrice[1].supersedes, revision.id);
    assert.equal((await handoff('GET', { id: handoffId })).body.handoff.reviewEvidence.askingPrice.value, 180000);
    assert.equal((await run('GET', undefined, 'qa-b')).body.evidence.askingPrice.status, 'missing');
    const unresolved = await run('POST', { field: 'authority', value: 'unresolved', expectedRevision: null }, 'qa-b');
    assert.equal(unresolved.body.evidence.authority.status, 'unresolved');
    assert.equal((await run('GET')).body.evidence.authority.status, 'missing');
    const competing = await Promise.all([166000, 167000].map(value =>
      run('POST', { ...body, value, expectedRevision: next.body.evidence.askingPrice.revision.id })));
    assert.deepEqual(competing.map(x => x.status).sort(), [200, 409]);
  } finally {
    await db.close();
  }
});

test('the bridge route defaults to staff-only and does not fall back to local state', async () => {
  const bridge = await startIsolatedBridge({ startupMs: 90_000, skillManagerSessionFixture: true });
  try {
    const url = bridge.origin + '/api/leads/qa-lead/review-evidence';
    const headers = { Authorization: `Bearer ${bridge.apiKey}`, 'Content-Type': 'application/json' };
    const body = JSON.stringify({ field: 'askingPrice', value: 165000, expectedRevision: null });
    assert.equal((await bridge.fetch(url, { headers })).status, 401);
    assert.equal((await bridge.fetch(url, { method: 'POST', headers, body })).status, 401);
    const staff = { ...headers, 'X-PBK-Team-Token': bridge.skillManagerSessions.ordinary };
    const response = await bridge.fetch(url, { method: 'POST', headers: staff, body });
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  } finally {
    await bridge.stop();
  }
});
