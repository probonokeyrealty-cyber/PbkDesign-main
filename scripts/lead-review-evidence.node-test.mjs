import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveLeadReviewEvidence } from './lead-review-evidence.mjs';
import { runAvaMissionController } from './ava-mission-controller.mjs';
import { summarizeAvaSavedLeadReview } from './ava-assistant-chat.mjs';

const a = 'pbk-qa-ava-specialist-links-mwu2qwk1';
const b = 'pbk-qa-ava-intake-durable-20261123-v1';
const revision = (id, value, day, supersedes) => ({
  id, value, recordedAt: `2026-11-${day}T12:00:00.000Z`, supersedes, source: 'staff_verified',
});
const fixtures = {
  [a]: { leadId: a, leadReviewEvidence: {
    askingPrice: [revision('price-v1', 180000, 20), revision('price-v2', 165000, 21, 'price-v1')],
  } },
  [b]: { leadId: b, leadReviewEvidence: { authority: [revision('authority-v1', 'unresolved', 21)] } },
};
const review = (leadId) => summarizeAvaSavedLeadReview({
  leadId, writeMode: 'read_only',
  evidence: {
    property: { recorded: true }, qualification: { missing: [] }, underwriting: { recorded: true },
    leadReview: resolveLeadReviewEvidence(fixtures[leadId], leadId, fixtures[leadId].leadReviewEvidence),
  },
  nextStep: { title: 'Review saved lead', detail: 'Check the saved evidence.' },
});

test('A → B → A uses only the open lead and cites its current revision', async () => {
  const first = review(a);
  assert.equal(first.toolResult.evidence.leadReview.askingPrice.revision.id, 'price-v2');
  assert.match(first.answer, /\$165,000.*price-v2/);
  assert.doesNotMatch(first.answer, /180,000|authority-v1/);
  const second = review(b);
  assert.match(second.answer, /authority-v1/);
  assert.match(second.answer, /Who is involved in deciding whether to sell, and who has final say/);
  assert.doesNotMatch(second.answer, /165,000|price-v2/);
  const mission = await runAvaMissionController({
    text: 'Review this lead.',
    leadId: b,
    assistantIntent: { intent: 'saved_lead_review', readOnly: true },
    assistantPlan: { action: 'tool_plan', usedIntent: 'saved_lead_review', toolPlan: {
      toolName: 'getSavedLeadReview', providerWrite: false, params: { leadId: b },
    } },
    answer: second.answer,
    toolResult: second.toolResult,
  });
  assert.equal(mission.controlEnvelope.decision, 'allow');
  assert.deepEqual(review(a), first);
  assert.equal(first.toolResult.writeMode, 'read_only');
});

test('conflicting confirmed prices and mismatched lead identity cannot produce a current price', () => {
  const fork = revision('price-fork', 190000, 22, 'price-v1');
  const lead = { ...fixtures[a], leadReviewEvidence: { askingPrice: [...fixtures[a].leadReviewEvidence.askingPrice, fork] } };
  assert.equal(resolveLeadReviewEvidence(lead, a, lead.leadReviewEvidence).askingPrice.status, 'conflicting');
  assert.equal(resolveLeadReviewEvidence(lead, b), null);
});

