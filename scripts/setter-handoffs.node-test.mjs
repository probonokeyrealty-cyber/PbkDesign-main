import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { startIsolatedBridge } from './bridge-smoke-isolation.mjs';
import { resolveLeadReviewEvidence } from './lead-review-evidence.mjs';
import { ensureSetterHandoffSchema, setterHandoffRequest } from './setter-handoffs.mjs';

test('the original synthetic proposal is private, replay-safe, and reviewed before closer acceptance', async () => {
  const db = new PGlite();
  try {
    await ensureSetterHandoffSchema({ query: (sql) => db.exec(sql) });
    const team = (actor) => ({ ok: true, actor });
    const run = (method, fields = {}, actor = 'Ava QA') =>
      setterHandoffRequest(db, {
        method,
        session: actor ? team(actor) : null,
        ...fields,
      });
    const id = 'f52d31ac-a73e-4661-bd9b-fedc35615678';
    const proposal = {
      id,
      leadId: 'pbk-qa-setter-rehearsal',
      leadName: 'Synthetic Seller',
      time: '2030-02-10T15:30',
      zone: 'America/Los_Angeles',
      participants: 'Seller, co-owner and PBK closer',
      contactPlan: 'PBK closer calls seller',
      agreement: true,
      simulation: true,
    };
    assert.equal((await run('GET', {}, null)).status, 401);
    assert.equal((await run('POST', { body: proposal }, null)).status, 401);
    assert.equal(
      (await run('POST', { body: { ...proposal, time: '2030-02-31T15:30' } })).status,
      400
    );
    assert.equal((await run('POST', { body: { ...proposal, agreement: false } })).status, 400);
    assert.equal((await run('POST', { body: { ...proposal, simulation: false } })).status, 400);
    const saved = { askingPrice: [
      { id: 'price-v1', value: 180000, recordedAt: '2026-11-20', source: 'staff_verified' },
      { id: 'price-v2', value: 165000, recordedAt: '2026-11-21', source: 'staff_verified', supersedes: 'price-v1' },
    ] };
    const evidence = resolveLeadReviewEvidence({ leadId: proposal.leadId }, proposal.leadId, saved);
    const loadEvidence = async () => ({ evidence });
    const attempts = await Promise.all([
      run('POST', { body: proposal, loadEvidence }),
      run('POST', { body: proposal, loadEvidence }),
    ]);
    assert.deepEqual(attempts.map((x) => x.status).sort(), [200, 201]);
    assert.equal(
      (await run('POST', { body: { ...proposal, time: '2030-02-10T16:30' } })).status,
      409
    );
    const lookup = await run('GET', { id }, 'Reviewer QA');
    assert.equal(lookup.body.handoff.status, 'proposed');
    assert.equal(lookup.body.handoff.proposedBy, 'Ava QA');
    assert.equal(lookup.body.handoff.time, proposal.time);
    assert.equal(lookup.body.handoff.reviewEvidence.askingPrice.revision.id, 'price-v2');
    assert.deepEqual(lookup.body.handoff.reviewEvidence, evidence);
    const replay = await run('POST', { body: proposal, loadEvidence: async () => {
      throw new Error('A replay should use the saved snapshot');
    } });
    assert.deepEqual(replay.body.handoff.reviewEvidence, evidence);
    assert.equal((await run('PATCH', { id, body: { action: 'accept' } }, 'Closer QA')).status, 409);
    assert.equal((await run('PATCH', { id, body: { action: 'review' } }, null)).status, 401);
    const review = await run('PATCH', { id, body: { action: 'review' } }, 'Reviewer QA');
    assert.equal(review.body.handoff.reviewedBy, 'Reviewer QA');
    assert.equal(review.body.handoff.status, 'reviewed');
    const accepted = await Promise.all([
      run('PATCH', { id, body: { action: 'accept', actor: 'Untrusted' } }, 'Closer QA'),
      run('PATCH', { id, body: { action: 'accept' } }, 'Closer QA'),
    ]);
    assert.equal(accepted[0].body.handoff.status, 'accepted');
    assert.equal(accepted[0].body.handoff.acceptedBy, 'Closer QA');
    assert.deepEqual(accepted[0].body.handoff, accepted[1].body.handoff);
    const listed = await run('GET', { leadId: proposal.leadId });
    assert.deepEqual(listed.body.handoffs, [accepted[0].body.handoff]);
    assert.equal((await run('GET', { leadId: 'different-lead' })).body.handoffs.length, 0);
    const { rows } = await db.query(
      "SELECT relrowsecurity FROM pg_class WHERE relname = 'pbk_setter_handoffs'"
    );
    assert.equal(rows[0].relrowsecurity, true);
  } finally {
    await db.close();
  }
});

test('the bridge requires a live staff session and fails closed without shared storage', async () => {
  const bridge = await startIsolatedBridge({ startupMs: 90_000, skillManagerSessionFixture: true });
  try {
    const url = bridge.origin + '/api/ava/setter-handoffs';
    const request = (method, options = {}) => bridge.fetch(url, { method, ...options });
    const bridgeOnly = { Authorization: `Bearer ${bridge.apiKey}` };
    assert.equal((await request('GET')).status, 401);
    assert.equal((await request('GET', { headers: bridgeOnly })).status, 401);
    assert.equal(
      (
        await request('POST', {
          headers: { ...bridgeOnly, 'Content-Type': 'application/json' },
          body: JSON.stringify({ teamToken: bridge.skillManagerSessions.ordinary }),
        })
      ).status,
      401
    );
    assert.equal(
      (
        await request('GET', {
          headers: { 'X-PBK-Team-Token': bridge.skillManagerSessions.expired },
        })
      ).status,
      401
    );
    const staff = await request('GET', {
      headers: { 'X-PBK-Team-Token': bridge.skillManagerSessions.ordinary },
    });
    assert.equal(staff.status, 503);
    assert.equal(staff.headers.get('cache-control'), 'no-store');
  } finally {
    await bridge.stop();
  }
});
