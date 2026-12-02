import { orchestrateAvaTurn } from './ava-turn-orchestrator.mjs';

const PROVIDER_WRITE_TO_ACTION_TYPE = Object.freeze({
  telnyx_call: 'call.start',
  telnyx_sms: 'sms.send',
  sendColdEmail: 'email.send',
  prepare_and_send_contract: 'docusign.send',
  startNurtureSequence: 'campaign.launch',
});

function cleanString(value = '') {
  return String(value || '').trim();
}

function lower(value = '') {
  return cleanString(value).toLowerCase();
}

function leadIdentities(lead) {
  return [lead.leadId, lead.lead_id, lead.id, lead.importId, lead.externalId, lead.external_id].map(cleanString).filter(Boolean);
}

function canonicalIdIsAmbiguous(lead, candidates) {
  const [canonicalId] = leadIdentities(lead);
  return Boolean(canonicalId && candidates.some(candidate => candidate !== lead && leadIdentities(candidate).includes(canonicalId)));
}

export function resolveAvaLeadContext(leads, leadId = '', toolParams = {}) {
  const candidates = Array.isArray(leads) ? leads.filter(Boolean) : [];
  const ids = [...new Set([leadId, toolParams.leadId, toolParams.lead_id].map(cleanString).filter(Boolean))];
  if (ids.length) {
    const matches = ids.map(id => candidates.filter(lead => leadIdentities(lead).includes(id)));
    if (matches.some(group => group.length > 1)) return { lead: null, status: 'ambiguous_id' };
    if (matches.some(group => !group.length)) return { lead: null, status: 'missing_id' };
    if (matches.some(([lead]) => lead !== matches[0][0])) return { lead: null, status: 'conflicting_ids' };
    const lead = matches[0][0];
    // The bridge binds the canonical ID, which must also resolve uniquely.
    if (canonicalIdIsAmbiguous(lead, candidates)) return { lead: null, status: 'ambiguous_id' };
    return { lead, status: 'exact_id' };
  }
  const address = lower(toolParams.address || toolParams.propertyAddress);
  const query = lower(toolParams.query);
  if (!address && !query) return { lead: null, status: 'not_requested' };
  const matches = candidates.filter((lead) => {
      const haystack = lower(
        [lead.leadName, lead.name, lead.sellerName, lead.address, lead.phone, lead.email]
          .filter(Boolean)
          .join(' ')
      );
      return Boolean((address && haystack.includes(address)) || (query && haystack.includes(query)));
  });
  if (matches.length !== 1) return { lead: null, status: matches.length ? 'ambiguous_query' : 'no_query_match' };
  if (canonicalIdIsAmbiguous(matches[0], candidates)) return { lead: null, status: 'ambiguous_id' };
  return { lead: matches[0], status: 'query_match' };
}

const LEAD_CONTEXT_ERRORS = {
  missing_id: 'I could not find the selected lead. Reopen the exact lead and try again.',
  ambiguous_id: 'More than one record uses that lead ID. No action was taken.',
  conflicting_ids: 'The selected lead and the requested lead do not agree. Choose the exact record before continuing.',
};

function getContactMismatch(lead, toolName, params = {}) {
  const signsContract = toolName === 'prepare_and_send_contract';
  if (signsContract && (!lead || !leadIdentities(lead).length)) return 'Select the exact saved lead before preparing a contract for signature.';
  if (!lead) return '';
  if (toolName === 'telnyx_call' || toolName === 'telnyx_sms') {
    const normalizePhone = (value) => cleanString(value).replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
    const requested = [params.phone, params.to, params.number].map(cleanString).filter(Boolean);
    const saved = normalizePhone(lead.seller?.phone || lead.phone);
    if (!saved) return 'The selected lead has no verified saved phone. No call or text request was prepared.';
    if (requested.some(value => normalizePhone(value) !== saved)) {
      return 'The requested phone does not match the selected lead. Reopen the lead and verify its saved phone first.';
    }
  }
  if (toolName === 'sendColdEmail' || signsContract) {
    const saved = lower(lead.seller?.email || lead.email);
    if (!saved) return 'The selected lead has no verified saved email. No email request was prepared.';
    const requested = signsContract ? [params.seller1Email, params.sellerEmail, params.email] : [params.email, params.to];
    if (requested.map(lower).filter(Boolean).some(value => value !== saved)) {
      return 'The requested email does not match the selected lead. Reopen the lead and verify its saved email first.';
    }
  }
  return '';
}

export function formatAvaIntelligenceCoverage(coverage) {
  const { used, total } = coverage || {};
  return Number.isInteger(used) && Number.isInteger(total) && used >= 0 && total > 0 && used <= total
    ? `PBK intelligence coverage: ${used} of ${total} layers used.`
    : 'PBK intelligence coverage is unavailable for this check.';
}

function inferActionType(toolName = '', assistantPlan = {}) {
  if (PROVIDER_WRITE_TO_ACTION_TYPE[toolName]) return PROVIDER_WRITE_TO_ACTION_TYPE[toolName];
  if (toolName === 'addPbkMemory') return 'lead.note';
  if (assistantPlan.action === 'approval_required') return 'provider.write';
  return '';
}

function inferMissionStatus({ assistantPlan = {}, toolResult = null, orchestration = {}, leadError, providerWrite }) {
  const action = lower(assistantPlan.action);
  const result = lower(toolResult?.result || toolResult?.outcome || toolResult?.status);
  const decision = lower(orchestration.actionDecision?.decision);
  if (leadError || decision === 'blocked' || orchestration.guard?.blocked === true ||
      ['blocked', 'handoff'].includes(lower(orchestration.guard?.result))) return 'blocked';
  if (action === 'mission_intake') return 'planning';
  if (action === 'lead_confirmation_required') return 'needs_input';
  if (toolResult?.reconciliationRequired === true ||
      ['provider_delivery_unknown', 'reconciliation_required', 'dispatch_outcome_unknown'].includes(result)) {
    return 'needs_reconciliation';
  }
  if (toolResult?.ok === false) return 'needs_review';
  if (toolResult?.pendingAction) return 'needs_input';
  if (!toolResult && action === 'draft_message' && assistantPlan.toolPlan?.toolName === 'draftSellerMessage') {
    return cleanString(assistantPlan.toolPlan.params?.body) ? 'completed' : 'needs_input';
  }
  if (action === 'approval_required' || providerWrite || assistantPlan.toolPlan?.approvalRequired === true ||
      toolResult?.approvalRequired === true ||
      ['approval_required', 'queued_for_approval', 'waiting_on_approval', 'approval_pending', 'pending_approval'].includes(result)) {
    return 'waiting_on_approval';
  }
  // A provider attempt or accepted request is not a matched delivery receipt.
  if (/^(queued|pending|accepted|processing|scheduled|running|in_progress|dispatching)(_|$)/.test(result) ||
      (assistantPlan.toolPlan?.toolName && toolResult?.ok !== true)) return 'pending_execution';
  return 'completed';
}

const CURRENT_STEP = {
  planning: 'plan', needs_input: 'understand', waiting_on_approval: 'execute',
  pending_execution: 'execute', needs_review: 'review', needs_reconciliation: 'reconcile',
  blocked: 'review', completed: 'complete',
};

function stableHash(value = '') {
  let hash = 0;
  const text = String(value || '');
  for (let i = 0; i < text.length; i += 1) {
    hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;
  }
  return Math.abs(hash).toString(36);
}

function fingerprintParams(params = {}) {
  if (!params || typeof params !== 'object') return '';
  const safe = {};
  for (const key of ['leadId', 'lead_id', 'address', 'propertyAddress', 'phone', 'to', 'email', 'recipientEmail']) {
    if (params[key] !== undefined && params[key] !== null && params[key] !== '') {
      safe[key] = String(params[key]).slice(0, 160);
    }
  }
  return stableHash(JSON.stringify(safe));
}

function buildAvaControlEnvelope({
  input = {},
  assistantPlan = {},
  toolName = '',
  actionType = '',
  providerWrite = false,
  status = '',
  orchestration = {},
  controllerStage = 'final',
  leadError = '',
  resolvedLeadId = '',
}) {
  const guardResult = lower(orchestration.guard?.result);
  const guardBlocked = orchestration.guard?.blocked === true || guardResult === 'blocked' || guardResult === 'handoff';
  const actionDecision = orchestration.actionDecision || {};
  const orchestratorDecision = lower(actionDecision.decision);
  const missingGoal = !cleanString(input.text);
  let decision = 'allow';
  let reason = actionDecision.reason || 'Ava controller allowed the next step.';

  if (missingGoal) {
    decision = 'ask_user';
    reason = 'Ava needs a clear operator request before choosing a tool or action.';
  } else if (guardBlocked) {
    decision = 'blocked';
    reason = actionDecision.reason || orchestration.guard?.reasons?.[0] || 'Ava blocked this step for safety.';
  } else if (leadError) {
    decision = 'blocked';
    reason = leadError;
  } else if (orchestratorDecision === 'blocked') {
    decision = 'blocked';
    reason = actionDecision.reason || 'Ava blocked this step for safety.';
  } else if (
    providerWrite ||
    assistantPlan.action === 'approval_required' ||
    status === 'waiting_on_approval' ||
    actionDecision.approvalRequired === true
  ) {
    decision = 'approval_required';
    reason = actionDecision.reason || 'Provider-write actions must move through the approval rail before execution.';
  }

  const approvalRequired = decision === 'approval_required';
  const authorizesExecution = decision === 'allow';
  const proofRequirements = [];
  if (decision === 'allow') proofRequirements.push('mission_trace');
  if (approvalRequired) proofRequirements.push('approval_receipt');
  if (providerWrite) proofRequirements.push('provider_result');
  if (decision === 'blocked') proofRequirements.push('blocked_reason');
  if (decision === 'ask_user') proofRequirements.push('operator_clarification');

  const paramsFingerprint = fingerprintParams(assistantPlan.toolPlan?.params || {});
  const decisionSeed = [
    input.sessionId || '',
    controllerStage,
    input.text || '',
    assistantPlan.action || '',
    toolName,
    resolvedLeadId,
    paramsFingerprint,
    decision,
  ].join('|');

  return {
    schema: 'pbk.ava.control_envelope.v1',
    controllerDecisionId: `ava-control-${stableHash(decisionSeed)}`,
    controllerStage,
    source: input.source || 'ava-assistant-chat',
    sessionId: input.sessionId || '',
    leadId: resolvedLeadId,
    leadContextBlocked: Boolean(leadError),
    intent: input.assistantIntent?.intent || assistantPlan.usedIntent || '',
    action: assistantPlan.action || 'answered',
    decision,
    authorizesExecution,
    approvalRequired,
    providerWritesBlocked: providerWrite && !authorizesExecution,
    reason,
    exactAction: {
      toolName,
      actionType,
      providerWrite,
      paramsFingerprint,
    },
    proofRequirements,
  };
}

function buildMissionSteps({ text, assistantPlan = {}, toolResult = null, orchestration = {}, status }) {
  const toolName = cleanString(assistantPlan.toolPlan?.toolName);
  const executionStatus = ['planning', 'needs_input'].includes(status) ? 'not_started' : status;
  return [
    {
      id: 'understand',
      label: 'Understand the request',
      status: text ? 'completed' : 'needs_input',
      summary: cleanString(text).slice(0, 240),
    },
    {
      id: 'orchestrate',
      label: 'Load memory and choose the safest next move',
      status: orchestration.ok ? 'completed' : 'needs_review',
      summary: orchestration.turnDecision?.reason || orchestration.guard?.result || 'orchestrated',
    },
    {
      id: 'plan',
      label: toolName ? `Plan ${toolName}` : 'Plan reply',
      status: status === 'planning' ? 'in_progress' : (assistantPlan.action ? 'completed' : 'needs_review'),
      summary: assistantPlan.action || 'answered',
    },
    {
      id: 'execute',
      label: assistantPlan.action === 'approval_required' ? 'Prepare approval' : 'Return result',
      status: executionStatus,
      summary:
        toolResult?.result ||
        toolResult?.outcome ||
        toolResult?.status ||
        assistantPlan.action ||
        'answered',
    },
  ];
}

function compactOrchestration(orchestration = {}) {
  return {
    ok: Boolean(orchestration.ok),
    result: orchestration.result || '',
    turnDecision: orchestration.turnDecision || null,
    actionDecision: orchestration.actionDecision || null,
    guard: orchestration.guard
      ? {
          result: orchestration.guard.result || '',
          reasons: orchestration.guard.reasons || [],
          repeatedQuestionBlocked: Boolean(orchestration.guard.repeatedQuestionBlocked),
        }
      : null,
    memory: orchestration.memory || null,
    workingMemory: orchestration.workingMemory
      ? {
          brief: orchestration.workingMemory.brief || '',
          memories: Array.isArray(orchestration.workingMemory.memories)
            ? orchestration.workingMemory.memories.slice(0, 5)
            : [],
        }
      : null,
    activeSkill: orchestration.activeSkill || null,
    confidence: orchestration.confidence || null,
    state: orchestration.state || null,
    unison: orchestration.unison || null,
  };
}

export async function runAvaMissionController(input = {}) {
  const assistantPlan = input.assistantPlan || {};
  const controllerStage = cleanString(input.controllerStage || input.controller_stage || 'final') || 'final';
  const toolPlan = assistantPlan.toolPlan || {};
  const toolName = cleanString(toolPlan.toolName);
  const actionType = inferActionType(toolName, assistantPlan);
  const providerWrite = Boolean(toolPlan.providerWrite || PROVIDER_WRITE_TO_ACTION_TYPE[toolName] || assistantPlan.action === 'approval_required');
  const { lead, status: resolution } = resolveAvaLeadContext(input.state?.leadImports, input.leadId, toolPlan.params);
  const selectedId = cleanString(input.leadId);
  const delegatedRead = resolution === 'missing_id' && !providerWrite &&
    input.assistantIntent?.intent === 'saved_lead_review' && toolName === 'getSavedLeadReview' &&
    selectedId && selectedId === cleanString(toolPlan.params?.leadId) &&
    (!toolPlan.params?.lead_id || selectedId === cleanString(toolPlan.params.lead_id));
  const readMatched = delegatedRead && input.toolResult?.ok === true &&
    input.toolResult?.result === 'ava_lead_review_summary' && input.toolResult?.leadId === selectedId;
  const leadError = input.toolResult?.result === 'ava_control_lead_unresolved'
    ? input.toolResult.reason || 'The selected lead could not be verified.'
    : delegatedRead
    ? (input.toolResult?.ok === true && !readMatched ? 'The saved review did not match the selected lead.' : '')
    : (assistantPlan.action === 'mission_intake' ? ''
      : LEAD_CONTEXT_ERRORS[resolution] ||
        (providerWrite ? getContactMismatch(lead, toolName, toolPlan.params) : '') ||
        (providerWrite && resolution === 'ambiguous_query' ? 'More than one lead matches. Select the exact record first.' : ''));
  const resolvedLeadId = lead ? leadIdentities(lead)[0] || '' : (readMatched ? selectedId : '');
  const orchestration = orchestrateAvaTurn({
    sessionId: input.sessionId,
    query: input.text,
    text: input.text,
    transcript: input.text,
    leadId: resolvedLeadId,
    lead: lead || (leadError ? {} : { address: toolPlan.params?.address || '' }),
    history: input.assistantSession?.history || input.messages || [],
    memories: input.memories || [],
    availableTools: toolName ? [toolName] : [],
    proposedActionType: actionType,
    actionSource: input.source || 'ava-assistant-chat',
    actionConfidence: providerWrite ? 0.75 : 0.9,
    evidence: {
      intent: input.assistantIntent?.intent || assistantPlan.usedIntent || '',
      toolName,
      hasToolResult: Boolean(input.toolResult),
    },
    approvalState: assistantPlan.action === 'approval_required' ? 'pending' : '',
    safetyPassed: input.safety?.ok === true || input.qa?.ok === true || providerWrite === false,
    candidateAnswer: input.answer || assistantPlan.answer || '',
  });
  const compact = compactOrchestration(orchestration);
  const status = inferMissionStatus({ assistantPlan, toolResult: input.toolResult, orchestration, leadError, providerWrite });
  const controlEnvelope = buildAvaControlEnvelope({
    input,
    assistantPlan,
    toolName,
    actionType,
    providerWrite,
    status,
    orchestration,
    controllerStage,
    leadError,
    resolvedLeadId,
  });
  const mission = {
    schema: 'pbk.ava.mission_controller.v1',
    id: `${input.sessionId || 'ava-session'}:${Date.now()}`,
    sessionId: input.sessionId || '',
    leadId: resolvedLeadId,
    source: input.source || 'ava-assistant-chat',
    controllerStage,
    goal: cleanString(input.text).slice(0, 280),
    status,
    approvalRequired: status === 'waiting_on_approval' || orchestration.actionDecision?.approvalRequired === true,
    currentStep: CURRENT_STEP[status],
    nextAction: {
      type: assistantPlan.action || 'answered',
      toolName,
      providerWrite,
      requiresApproval: status === 'waiting_on_approval',
    },
    steps: buildMissionSteps({
      text: input.text,
      assistantPlan,
      toolResult: input.toolResult,
      orchestration,
      status,
    }),
  };
  const trace = {
    schema: 'pbk.ava.mission_trace.v1',
    controllerPath: 'orchestrateAvaTurn',
    controllerStage,
    source: input.source || 'ava-assistant-chat',
    intent: input.assistantIntent?.intent || assistantPlan.usedIntent || '',
    action: assistantPlan.action || 'answered',
    toolName,
    actionPolicy: {
      providerWritesBlocked: controlEnvelope.providerWritesBlocked,
      approvalRequired: controlEnvelope.approvalRequired,
      decision: controlEnvelope.decision,
      reason: controlEnvelope.reason,
    },
    controlEnvelope,
    turnDecision: compact.turnDecision,
    actionDecision: compact.actionDecision,
    guard: compact.guard,
    memory: compact.memory,
    workingMemory: compact.workingMemory,
    activeSkill: compact.activeSkill,
    confidence: compact.confidence,
    state: compact.state,
    unison: compact.unison,
  };

  return {
    ok: true,
    result: 'ava_mission_controller_ready',
    mission,
    trace,
    controlEnvelope,
    orchestration: compact,
  };
}
