// Hosted acceptance for the two existing PBK QA lead IDs. Only the bridge is contacted.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

const a = 'pbk-qa-ava-specialist-links-mwu2qwk1';
const b = 'pbk-qa-ava-intake-durable-20261123-v1';
const price = (id, value, recordedAt, supersedes) =>
  ({ id, value, recordedAt, supersedes, source: 'staff_verified' });
const fixtures = {
  [a]: {
    askingPrice: [
      price('qa-asking-price-v1', 180000, '2026-11-24T20:00:00Z'),
      price('qa-asking-price-v2', 165000, '2026-11-25T20:00:00Z', 'qa-asking-price-v1'),
    ],
  },
  [b]: { authority: [{ id: 'qa-authority-v1', value: 'unresolved', recordedAt: '2026-11-25T20:00:00Z', source: 'staff_verified' }] },
};

if (process.argv.includes('--seed-staging') || process.argv.includes('--seed-existing')) {
  const insertMissing = process.argv.includes('--seed-staging');
  const connectionString = process.env.PBK_QA_DATABASE_URL;
  assert.ok(connectionString, 'Set the verified QA database URL in the environment.');
  const db = new pg.Client({ connectionString, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 5000 });
  await db.connect();
  try {
    await db.query('BEGIN');
    for (const [index, id] of [a, b].entries()) {
      const leadName = `PBK QA Synthetic Lead ${index + 1}`;
      if (insertMissing) {
        await db.query(`INSERT INTO public.lead_profiles (id, lead_name, source, address)
          VALUES ($1, $2, 'qa-lead-review-evidence', '100 PBK Fixture Lane')
          ON CONFLICT (id) DO NOTHING`, [id, leadName]);
      }
      const result = await db.query(`UPDATE public.lead_profiles
        SET lead_review_evidence = $2::jsonb
        WHERE id = $1 AND workspace_id = 'pbk'
          AND (lead_review_evidence IS NULL OR lead_review_evidence = $2::jsonb)
        RETURNING id`, [id, JSON.stringify(fixtures[id])]);
      assert.equal(result.rowCount, 1, 'Fixture row missing or has different saved evidence.');
    }
    await db.query('COMMIT');
    console.log('Seeded the two synthetic lead evidence histories.');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    await db.end();
  }
} else {
  const origin = new URL(process.env.PBK_QA_BRIDGE_URL);
  assert.equal(origin.protocol, 'https:');
  assert.ok(process.env.PBK_QA_BRIDGE_KEY && process.env.PBK_QA_TEAM_TOKEN, 'Set QA bridge and staff session credentials.');
  const request = async (path, body) => {
    const response = await fetch(new URL(path, origin), {
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: 'Bearer ' + process.env.PBK_QA_BRIDGE_KEY,
        'X-PBK-Team-Token': process.env.PBK_QA_TEAM_TOKEN,
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(40000),
    });
    assert.ok(response.ok, `${path} returned ${response.status}`);
    return response.json();
  };
  const snapshots = new Map();
  const sessionId = randomUUID();
  for (const leadId of [a, b, a]) {
    const { answer, toolResult } = await request('/api/assistant/chat', { sessionId, leadId, message: 'Review this lead.' });
    assert.equal(toolResult.result, 'ava_lead_review_summary');
    assert.equal(toolResult.leadId, leadId);
    assert.equal(toolResult.writeMode, 'read_only');
    assert.match(answer, /No lead data changed and no outreach was sent/);
    const evidence = toolResult.evidence.leadReview;
    if (leadId === a) {
      assert.equal(evidence.askingPrice.revision.id, 'qa-asking-price-v2');
      assert.match(answer, /165,000.*qa-asking-price-v2/);
      assert.doesNotMatch(answer, /180,000|qa-authority-v1/);
    } else {
      assert.equal(evidence.authority.revision.id, 'qa-authority-v1');
      assert.match(answer, /Who needs to approve the sale, and who can sign/);
      assert.doesNotMatch(answer, /165,000|qa-asking-price-v2/);
    }
    if (snapshots.has(leadId)) assert.deepEqual(evidence, snapshots.get(leadId));
    snapshots.set(leadId, evidence);
  }
  for (const [leadId, evidence] of snapshots) {
    const id = randomUUID();
    await request('/api/ava/setter-handoffs', {
      id, leadId, leadName: 'PBK QA Synthetic Evidence Rehearsal', time: '2030-02-10T15:30',
      zone: 'America/Los_Angeles', participants: 'Synthetic seller and PBK closer',
      contactPlan: 'Simulation only', simulation: true, agreement: true,
    });
    const { handoff } = await request('/api/ava/setter-handoffs/' + id);
    assert.equal(handoff.leadId, leadId);
    assert.deepEqual(handoff.reviewEvidence, evidence);
  }
  console.log('A → B → A passed and both simulated Inbox handoffs cite the matching evidence.');
}

