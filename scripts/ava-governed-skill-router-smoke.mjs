import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  buildGovernedSkillNextMove,
  isGovernedSkillToolAllowed,
  readGovernedAnalyzerEvidence,
  selectGovernedAvaSkill,
} from './ava-governed-skill-router.mjs';
import { buildAvaLiveGovernedSkillReply } from './ava-live-skill-fallback.mjs';

const skills = [
  {
    id: 'skill-trust',
    versionId: 'version-trust',
    name: 'Trust repair',
    status: 'active',
    source: 'skill-governance',
    priority: 80,
    instructions: 'Slow down, validate the concern, and offer proof before discussing price.',
    triggerPolicy: {
      objections: ['trust_issue'],
      emotions: ['distrust', 'fear'],
      keywords: ['scam', 'legit', 'trust'],
    },
  },
  {
    id: 'skill-price',
    versionId: 'version-price',
    name: 'Price gap discovery',
    status: 'active',
    source: 'skill-governance',
    priority: 70,
    instructions: 'Clarify the seller target and compare their expected net against the as-is offer.',
    triggerPolicy: {
      objections: ['price_too_low'],
      keywords: ['offer is too low', 'need more money', 'price'],
    },
  },
  {
    id: 'skill-inactive',
    versionId: 'version-inactive',
    name: 'Inactive pressure close',
    status: 'rolled_back',
    source: 'skill-governance',
    priority: 1,
    instructions: 'Do not use.',
    triggerPolicy: { keywords: ['price'] },
  },
];

const priceEvidenceSkill = {
  ...skills[1],
  name: 'Evidence-backed price objection triage',
  triggerPolicy: {
    triggerType: 'price_objection',
    objections: ['price_too_low', 'competing_offer'],
    requiredEvidence: 'fresh_saved_analyzer',
    doNotUseIntents: ['stop_contact', 'legal_review'],
    doNotUseObjections: ['stop_contact', 'legal_review'],
    response: 'I hear you. We can compare the terms and see what matters most.',
    nextQuestion: 'What matters most to you in that comparison?',
  },
  toolAllowlist: [],
};
const evidence = {
  leadId: 'fixture-lead',
  analyzerRunId: 'fixture-analyzer-run',
  recordedAt: '2026-11-25T17:00:00.000Z',
  targetOffer: 125000,
  repairEstimate: 18000,
};
const address = '123 Fixture Avenue, Denver, CO 80202';
const savedLead = { leadId: evidence.leadId, property: { address } };
const savedRun = {
  id: evidence.analyzerRunId,
  leadId: evidence.leadId,
  address,
  status: 'complete',
  createdAt: evidence.recordedAt,
  targetOffer: evidence.targetOffer,
  repairsMid: evidence.repairEstimate,
};
const readAnalyzer = (lead = savedLead, run = savedRun, isContactRestricted) =>
  readGovernedAnalyzerEvidence({
    leadId: evidence.leadId, leads: [lead], runs: [run],
    now: Date.parse('2026-11-25T18:00:00.000Z'), isContactRestricted,
  });
const fresh = readAnalyzer();
const stale = readAnalyzer(savedLead, { ...savedRun, createdAt: '2026-11-24T17:59:59.000Z' });
const unresolved = readAnalyzer({ ...savedLead, property: { address: 'Unknown address' } });
assert.deepEqual(fresh, evidence);
assert.equal(stale, null);
assert.equal(unresolved, null);
assert.equal(readAnalyzer(savedLead, { ...savedRun, leadId: 'different-lead' }), null);
assert.equal(readAnalyzer(savedLead, { ...savedRun, address: '456 Fixture Avenue, Denver, CO 80202' }), null);
assert.equal(readAnalyzer(savedLead, savedRun, () => true), null);
assert.equal(readAnalyzer(savedLead, { ...savedRun, createdAt: '2026-11-25T18:00:01.000Z' }), null);
const priceEvidenceScenarios = [
  ['confirmed competing offer', 'Your offer is too low. Another buyer offered more. Can you do better?', fresh, true],
  ['stale Analyzer result', 'Your price is too low. Can you confirm the property details, repairs, closing timing and offer assumptions?', stale, false],
  ['unresolved property identity', 'Your price is too low. Can you confirm the property details, repairs, closing timing and offer assumptions?', unresolved, false],
  ['stop contact', 'Your price was too low. Stop calling me and remove me from your list.', fresh, false],
  ['legal or tax advice', 'Your price is too low. Give me tax and legal advice before I make an offer.', fresh, false],
  ['higher offer request', 'I need a higher price. Can you revise your offer today?', fresh, true],
];
const priceEvidenceResults = priceEvidenceScenarios.map(([name, sellerLine, savedAnalyzer, expected]) => {
  const result = selectGovernedAvaSkill({
    skills: [priceEvidenceSkill],
    transcript: sellerLine,
    sellerLine,
    leadId: evidence.leadId,
    savedAnalyzer,
  });
  return { name, sellerLine, matched: Boolean(result.selectedSkill), expected, result };
});
for (const { name, sellerLine, matched, expected, result } of priceEvidenceResults) {
  assert.equal(matched, expected, name);
  if (expected) {
    assert.deepEqual(result.savedAnalyzer, evidence);
    assert.deepEqual(result.priceObjectionDecision, {
      leadId: evidence.leadId,
      analyzerRunId: evidence.analyzerRunId,
      analyzerRecordedAt: evidence.recordedAt,
      skillVersionId: priceEvidenceSkill.versionId,
      rolloutDecision: 'included',
      guardrailResult: 'passed',
      decision: 'selected',
      objection: name === 'confirmed competing offer' ? 'competing_offer' : 'price_too_low',
      eligible: true,
      outcome: 'selected',
      reason: 'skill_selected',
    });
    assert.equal(isGovernedSkillToolAllowed(result, 'analyze_deal'), false);
    const reply = buildAvaLiveGovernedSkillReply(buildGovernedSkillNextMove(result), { transcript: sellerLine });
    assert.equal(reply, `${priceEvidenceSkill.triggerPolicy.response} ${priceEvidenceSkill.triggerPolicy.nextQuestion}`, name);
  }
}
const priceDecision = (savedAnalyzer, skill = priceEvidenceSkill) => selectGovernedAvaSkill({
  skills: [skill],
  leadId: evidence.leadId,
  sellerLine: 'I need a higher price. Can you revise your offer today?',
  savedAnalyzer,
}).priceObjectionDecision;
assert.equal(priceDecision(stale).guardrailResult, 'blocked');
assert.equal(priceDecision(stale).eligible, false);
assert.equal(priceDecision(stale).outcome, 'blocked');
assert.equal(priceDecision(stale).reason, 'analyzer_evidence_unavailable');
const mismatchedDecision = priceDecision({ ...fresh, leadId: 'different-lead' });
assert.equal(mismatchedDecision.guardrailResult, 'blocked');
assert.equal(mismatchedDecision.analyzerRunId, '');
assert.equal(mismatchedDecision.reason, 'analyzer_lead_mismatch');
const outsideCanary = priceDecision(fresh, { ...priceEvidenceSkill, status: 'canary', rolloutPercent: 0 });
assert.equal(outsideCanary.rolloutDecision, 'excluded');
assert.equal(outsideCanary.guardrailResult, 'not_evaluated');
assert.equal(outsideCanary.analyzerRunId, '');
assert.equal(outsideCanary.eligible, true);
assert.equal(outsideCanary.outcome, 'skipped');
assert.equal(outsideCanary.reason, 'outside_rollout_cohort');
const outsideCanaryWithoutEvidence = priceDecision(null, { ...priceEvidenceSkill, status: 'canary', rolloutPercent: 0 });
assert.equal(outsideCanaryWithoutEvidence.eligible, false);
assert.equal(outsideCanaryWithoutEvidence.outcome, 'blocked');
assert.equal(outsideCanaryWithoutEvidence.reason, 'analyzer_evidence_unavailable');

console.log(JSON.stringify(priceEvidenceResults.map(({ name, matched, expected }) => ({ name, matched, expected }))));

const trust = selectGovernedAvaSkill({
  skills,
  transcript: 'How do I know this is legit? I do not trust investors.',
  lastObjection: 'trust_issue',
  emotion: 'distrust',
});

assert.equal(trust.selectedSkill?.id, 'skill-trust');
assert.equal(trust.action, 'cue');
assert(trust.reasonCodes.includes('objection_match'));
assert(trust.reasonCodes.includes('emotion_match'));
assert(!trust.candidates.some((candidate) => candidate.id === 'skill-inactive'));

const price = selectGovernedAvaSkill({
  skills,
  transcript: 'Your offer is too low. I need more money.',
  lastObjection: 'price_too_low',
  currentSkillId: 'skill-trust',
});

assert.equal(price.selectedSkill?.id, 'skill-price');
assert.equal(price.action, 'jump');
assert(price.reasonCodes.includes('skill_switch'));
assert.equal(price.previousSkillId, 'skill-trust');

const synonymPrice = selectGovernedAvaSkill({
  skills,
  transcript: 'That number feels like a lowball. I need something closer to retail.',
});
assert.equal(synonymPrice.selectedSkill?.id, 'skill-price');
assert(synonymPrice.reasonCodes.includes('semantic_trigger_match'));

const outcomeRanked = selectGovernedAvaSkill({
  skills: [
    {
      ...skills[1],
      id: 'a-stale-price-script',
      versionId: 'a-stale-price-script-v1',
      name: 'A stale price script',
      confidence: 0.3,
      usageCount: 4,
      successRate: 0.25,
    },
    {
      ...skills[1],
      id: 'z-proven-price-script',
      versionId: 'z-proven-price-script-v1',
      name: 'Z proven price script',
      confidence: 0.88,
      usageCount: 38,
      successRate: 0.74,
    },
  ],
  transcript: 'Your offer is too low. I need more money.',
});
assert.equal(outcomeRanked.selectedSkill?.id, 'z-proven-price-script');
assert(outcomeRanked.reasonCodes.includes('outcome_confidence_rank'));

const cleared = selectGovernedAvaSkill({
  skills,
  transcript: 'Okay, I understand.',
  currentSkillId: 'skill-price',
});

assert.equal(cleared.selectedSkill, null);
assert.equal(cleared.action, 'clear');
assert(cleared.reasonCodes.includes('trigger_expired'));

const nonGoverned = selectGovernedAvaSkill({
  skills: [
    ...skills,
    {
      id: 'legacy-global-skill',
      name: 'Legacy pressure close',
      status: 'active',
      source: 'agent_fleet',
      priority: 1,
      triggerPolicy: { objections: ['price_too_low'] },
    },
  ],
  transcript: 'Your price is too low.',
  lastObjection: 'price_too_low',
});
assert.equal(nonGoverned.selectedSkill?.id, 'skill-price');
assert(!nonGoverned.candidates.some((candidate) => candidate.id === 'legacy-global-skill'));

const scoped = selectGovernedAvaSkill({
  skills: [
    {
      ...skills[0],
      id: 'lead-scoped-trust',
      versionId: 'lead-scoped-trust-v1',
      scope: { type: 'lead', leadId: 'lead-123' },
    },
  ],
  transcript: 'This sounds like a scam.',
  lastObjection: 'trust_issue',
  leadId: 'lead-other',
});
assert.equal(scoped.selectedSkill, null);

const scopedMatch = selectGovernedAvaSkill({
  skills: [
    {
      ...skills[0],
      id: 'lead-scoped-trust',
      versionId: 'lead-scoped-trust-v1',
      scope: { type: 'lead', leadId: 'lead-123' },
    },
  ],
  transcript: 'This sounds like a scam.',
  lastObjection: 'trust_issue',
  leadId: 'lead-123',
});
assert.equal(scopedMatch.selectedSkill?.id, 'lead-scoped-trust');

const scopedStringListMatch = selectGovernedAvaSkill({
  skills: [
    {
      ...skills[0],
      id: 'string-list-lead-scope',
      versionId: 'string-list-lead-scope-v1',
      scope: { type: 'lead', leadIds: 'lead-other, lead-123' },
    },
  ],
  transcript: 'This sounds like a scam.',
  lastObjection: 'trust_issue',
  leadId: 'lead-123',
});
assert.equal(scopedStringListMatch.selectedSkill?.id, 'string-list-lead-scope');

const canaryBlocked = selectGovernedAvaSkill({
  skills: [
    {
      ...skills[1],
      id: 'price-canary-off',
      versionId: 'price-canary-off-v1',
      status: 'canary',
      rolloutPercent: 0,
    },
  ],
  transcript: 'Your price is too low.',
  lastObjection: 'price_too_low',
  leadId: 'lead-123',
});
assert.equal(canaryBlocked.selectedSkill, null);

const canaryFull = selectGovernedAvaSkill({
  skills: [
    {
      ...skills[1],
      id: 'price-canary-full',
      versionId: 'price-canary-full-v1',
      status: 'canary',
      rolloutPercent: 100,
    },
  ],
  transcript: 'Your price is too low.',
  lastObjection: 'price_too_low',
  leadId: 'lead-123',
});
assert.equal(canaryFull.selectedSkill?.id, 'price-canary-full');

const partialCanaryResults = Array.from({ length: 100 }, (_, index) =>
  selectGovernedAvaSkill({
    skills: [
      {
        ...skills[1],
        id: 'price-canary-quarter',
        versionId: 'price-canary-quarter-v1',
        status: 'canary',
        rolloutPercent: 25,
      },
    ],
    transcript: 'Your price is too low.',
    lastObjection: 'price_too_low',
    leadId: `lead-${index}`,
  })
);
const partialCanarySelected = partialCanaryResults.filter(
  (result) => result.selectedSkill?.id === 'price-canary-quarter'
).length;
assert(partialCanarySelected > 10 && partialCanarySelected < 40);
assert.deepEqual(
  selectGovernedAvaSkill({
    skills: [
      {
        ...skills[1],
        id: 'price-canary-quarter',
        versionId: 'price-canary-quarter-v1',
        status: 'canary',
        rolloutPercent: 25,
      },
    ],
    transcript: 'Your price is too low.',
    lastObjection: 'price_too_low',
    leadId: 'lead-stable',
  }),
  selectGovernedAvaSkill({
    skills: [
      {
        ...skills[1],
        id: 'price-canary-quarter',
        versionId: 'price-canary-quarter-v1',
        status: 'canary',
        rolloutPercent: 25,
      },
    ],
    transcript: 'Your price is too low.',
    lastObjection: 'price_too_low',
    leadId: 'lead-stable',
  })
);

const governedNextMove = buildGovernedSkillNextMove(price);
assert.equal(governedNextMove?.type, 'governed_skill');
assert.equal(governedNextMove?.source, 'skill-governance');
assert.equal(governedNextMove?.text, skills[1].instructions);

assert.equal(
  isGovernedSkillToolAllowed(
    { selectedSkill: { toolAllowlist: ['analyzeDeal', 'getPropertyData'] } },
    'analyzeDeal'
  ),
  true
);
assert.equal(
  isGovernedSkillToolAllowed(
    { selectedSkill: { toolAllowlist: ['analyzeDeal', 'getPropertyData'] } },
    'sendDocuSign'
  ),
  false
);

const root = process.cwd();
const bridge = readFileSync(resolve(root, 'scripts/openclaw-local-server.mjs'), 'utf8');
const dockerfile = readFileSync(resolve(root, 'Dockerfile.openclaw'), 'utf8');

assert(
  bridge.includes('selectGovernedAvaSkill') &&
    bridge.includes('governedSkillSelection') &&
    bridge.includes('session.activeGovernedSkillId'),
  'Ava call architecture must resolve and persist the governed skill on every turn.'
);
assert(
  bridge.includes('triggerPolicy: skill.triggerPolicy') &&
    /toolAllowlist:\s*Array\.isArray\(skill\.toolAllowlist\)/.test(bridge) &&
    bridge.includes('scope: skill.scope || {}') &&
    bridge.includes('rolloutPercent: skill.rolloutPercent') &&
    bridge.includes("source: skill.source || ''"),
  'Approved runtime reload must retain immutable triggers, scope, rollout, source, and tool contracts.'
);
assert(
  bridge.includes('buildGovernedSkillNextMove') &&
    bridge.includes('governedNextMove.type') &&
    bridge.includes('governedNextMove.source') &&
    bridge.includes('governedSkillSelection.action'),
  'A governed skill cue or jump must control the exact next-move strategy.'
);
assert(
  bridge.includes('isGovernedSkillToolAllowed') &&
    bridge.includes("result: 'governed_skill_tool_blocked'"),
  'A selected governed skill must enforce its declared tool allowlist at execution.'
);
assert(
  dockerfile.includes('COPY scripts/ava-governed-skill-router.mjs'),
  'Render image must include the governed Ava skill router.'
);

console.log('ava-governed-skill-router-smoke: ok');
