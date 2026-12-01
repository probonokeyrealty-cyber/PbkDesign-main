import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as implementation from '../src/app/utils/leadTriage.ts';

function resolve(value) {
  assert.equal(typeof implementation.resolveLeadWorkflowDisplay, 'function', 'workflow resolver must exist');
  return implementation.resolveLeadWorkflowDisplay(value);
}
const lead = (extra = {}) => ({ id: 'lead-1', ...extra });

test('assignment states are explicit and never inferred', () => {
  for (const extra of [{}, { stage: 'Ava' }, { assignedAgent: null }, { assignedAgent: 1 }]) {
    assert.deepEqual(resolve(lead(extra)).assignment, { state: 'unavailable', text: 'Assignment unavailable', isAva: false });
  }
  for (const value of ['', '  ']) assert.equal(resolve(lead({ assignedAgent: value })).assignment.text, 'Unassigned');
  for (const value of ['Ava', 'Setter', '<b>Operator</b>', 'ava']) {
    assert.deepEqual(resolve(lead({ assignment: { assignedAgent: value }, assignedAgent: ` ${value} ` })).assignment,
      { state: 'recorded', text: value, isAva: value === 'Ava' });
  }
  for (const value of ['', 'Setter']) {
    assert.deepEqual(resolve(lead({ assignedAgent: value, portalRecord: { ava: { assignedAgent: 'Ava' } } })).assignment,
      { state: 'conflict', text: 'Assignment needs review', isAva: false });
  }
  assert.equal(resolve(lead({ assignedAgent: 'Ava', assignment: { assignedAgent: null } })).assignment.state, 'unavailable');
  assert.equal(resolve(lead({ portalRecord: { ava: { assignedAgent: 'Ava' } }, portal_record: { ava: { assignedAgent: 'Setter' } } })).assignment.state, 'conflict');
  for (const extra of [{ assignment: null }, { portalRecord: [] }, { portal_record: { ava: 4 } }]) {
    assert.equal(resolve(lead({ assignedAgent: 'Ava', ...extra })).assignment.state, 'unavailable');
  }
});

test('exact identity fences every workflow field', () => {
  for (const value of [null, {}, { externalId: 'lead-1' }, { id: ' lead-1' }, { id: 1 }, { id: 'x\n' }, { id: 'x'.repeat(257) }, { id: 'lead-1', leadId: null }]) {
    const result = resolve(value);
    assert.equal(result.leadId, null);
    for (const key of ['assignment', 'nextStep', 'nextStage', 'currentStage']) assert.equal(result[key].state, 'unavailable');
  }
  for (const id of ['lead-1', 'a/b?#%\u00e9']) assert.equal(resolve({ leadId: id }).leadId, id);
  const foreign = { leadId: 'lead-10', assignedAgent: 'Foreign', stage: 'Foreign', currentStageLabel: 'Foreign', occurredAt: '2026-01-01T12:00:00Z', nextStageId: 'x', stages: [{ id: 'x', label: 'Foreign' }] };
  for (const key of ['assignment', 'portalRecord', 'portal_record', 'ghlPipeline', 'callContext', 'call_context', 'bant']) {
    const result = resolve(lead({ [key]: { ...foreign, ava: foreign, nextStep: 'Foreign' } }));
    assert.doesNotMatch(JSON.stringify(result), /Foreign/);
  }
  assert.equal(resolve(lead({ assignedAgent: 'Setter', assignment: foreign })).assignment.text, 'Setter');
  assert.equal(resolve(lead({ portal_record: { lead_id: 'lead-10', ava: { assignedAgent: 'Foreign' } }, portalRecord: { ava: { assignedAgent: 'Ava' } } })).assignment.text, 'Ava');
  assert.equal(resolve(lead({ portalRecord: { ava: foreign } })).assignment.state, 'unavailable');
  assert.equal(resolve(lead({ stage: 'Saved', ghlPipeline: foreign })).currentStage.text, 'Saved');
});

test('storage-row identity cannot authorize canonical lead metadata', () => {
  const value = {
    id: 'row-1', leadId: 'lead-1', stage: 'new', status: 'new',
    assignment: { leadId: 'lead-1', assignedAgent: 'Ava' },
    callContext: { leadId: 'lead-1', bant: { leadId: 'lead-1', nextStep: '  Keep the canonical instruction.  ' } },
    ghlPipeline: { leadId: 'lead-1', stageLabel: 'Setter', nextStageId: 'review',
      stages: [{ id: 'review', leadId: 'lead-1', label: 'Acquisitions' }] },
    profile: { id: 'foreign', assignedAgent: 'Foreign', bant: { nextStep: 'Foreign' } },
    lead: { id: 'foreign', bant: { nextStep: 'Foreign' } },
  };
  const before = JSON.stringify(value);
  const result = resolve(value);
  assert.equal(result.leadId, 'lead-1');
  assert.equal(result.assignment.text, 'Ava');
  assert.equal(result.nextStep.text, value.callContext.bant.nextStep);
  assert.equal(result.nextStage.text, 'Acquisitions');
  assert.equal(result.currentStage.text, 'Setter');
  assert.equal(JSON.stringify(value), before);
  for (const leadId of [null, undefined, '', ' lead-1', 1]) {
    assert.equal(resolve({ id: 'row-1', leadId }).leadId, null, 'Malformed canonical identity must not fall back to row ID');
  }
  assert.equal(resolve({ id: 1, leadId: 'lead-1' }).leadId, null);
  const foreign = { leadId: 'row-1', assignedAgent: 'Foreign', stageLabel: 'Foreign', nextStep: 'Foreign',
    bant: { nextStep: 'Foreign' }, ava: { assignedAgent: 'Foreign' },
    nextStageId: 'x', stages: [{ id: 'x', label: 'Foreign' }] };
  for (const key of ['assignment', 'portalRecord', 'portal_record', 'ghlPipeline', 'callContext', 'call_context', 'bant']) {
    assert.doesNotMatch(JSON.stringify(resolve({ id: 'row-1', leadId: 'lead-1', [key]: foreign })), /Foreign/);
    assert.doesNotMatch(JSON.stringify(resolve({ id: 'row-1', leadId: 'lead-1', [key]: { ...foreign, leadId: 'lead-10' } })), /Foreign/);
    assert.doesNotMatch(JSON.stringify(resolve({ id: 'row-1', leadId: 'lead-1', [key]: { ...foreign, leadId: 'lead-1', lead_id: 'row-1' } })), /Foreign/);
  }
});

test('next stage never replaces stored next step', () => {
  const wording = '  Keep my wording.\nCall only after I confirm.  ';
  const pipeline = { nextStageId: 'review', stages: [{ id: 'review', label: 'Setter review' }] };
  const result = resolve(lead({ callContext: { bant: { nextStep: wording } }, ghlPipeline: pipeline }));
  assert.deepEqual(result.nextStep, { state: 'recorded', text: wording });
  assert.deepEqual(result.nextStage, { state: 'recorded', text: 'Setter review' });
  assert.equal(resolve(lead()).nextStage.state, 'absent');
  assert.equal(resolve(lead({ bant: { nextStep: '' } })).nextStep.state, 'empty');
  for (const p of [{ ...pipeline, nextStageId: 'unknown' }, { ...pipeline, stages: [...pipeline.stages, ...pipeline.stages] }, { ...pipeline, stages: [{ id: 'review', label: ' ' }] }, { ...pipeline, stages: null }, { ...pipeline, lead_id: 'lead-10' }, { nextStageId: 1 }]) {
    assert.equal(resolve(lead({ ghlPipeline: p })).nextStage.state, 'unavailable');
  }
});

test('stage provenance and time remain separate', () => {
  assert.deepEqual(resolve(lead({ stage: 'Saved', status: 'Saved' })).currentStage,
    { state: 'recorded', text: 'Saved', source: 'pbk', occurredAt: null });
  for (const extra of [{ assignment: { stage: 'One' }, stage: 'Two' }, { stage: 'Saved', ghlPipeline: { stageLabel: 'One', currentStageLabel: 'Two' } }]) {
    assert.equal(resolve(lead(extra)).currentStage.state, 'unavailable');
  }
  for (const value of ['2026-02-28T10:30:00Z', '2026-02-28T10:30:00-08:00', '2099-01-01T00:00:00Z']) {
    assert.equal(resolve(lead({ ghlPipeline: { stageLabel: 'GHL stage', occurredAt: value } })).currentStage.occurredAt, value);
  }
  for (const value of ['2026-02-30T10:30:00Z', '2026-02-28', '2026-02-28T10:30:00', '2026-02-28T10:30:00+24:00', '2026-02-28T10:30:00-99:00', '2026-02-28T10:30:00+00:60', 'not a date', null]) {
    const result = resolve(lead({ updatedAt: '2026-01-01T00:00:00Z', ghlPipeline: { stageLabel: 'GHL stage', occurredAt: value } }));
    assert.equal(result.currentStage.source, 'ghl');
    assert.equal(result.currentStage.occurredAt, null);
  }
});

test('PBK stage remains distinct from reply status', () => {
  const reply = { id: 'reply-1', leadId: 'reply-1', stage: 'contacted', status: 'replied' };
  assert.deepEqual(resolve(reply).currentStage,
    { state: 'recorded', text: 'contacted', source: 'pbk', occurredAt: null });
  assert.equal(resolve(lead({ assignment: { stage: 'negotiating' }, status: 'replied' })).currentStage.text, 'negotiating');
  assert.equal(resolve(lead({ stage: '', status: 'new' })).currentStage.text, 'new');
  assert.equal(resolve(lead({ status: 'new' })).currentStage.text, 'new');
  assert.equal(resolve(lead({ stage: 1, status: 'new' })).currentStage.state, 'unavailable');
  assert.equal(resolve(lead({ stage: 'contacted', assignment: { stage: 'new' }, status: 'replied' })).currentStage.state, 'unavailable');
});

test('literal data and deeply frozen inputs remain unchanged', () => {
  function freeze(value) { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; }
  const value = freeze(lead({ assignment: { assignedAgent: 'Ava' }, callContext: { bant: { nextStep: '<script>literal</script>\nKeep this.' } }, ghlPipeline: { nextStageId: 'x', stages: [{ id: 'x', label: 'Review' }] } }));
  const before = JSON.stringify(value);
  assert.equal(resolve(value).nextStep.text, value.callContext.bant.nextStep);
  assert.equal(JSON.stringify(value), before);
});
