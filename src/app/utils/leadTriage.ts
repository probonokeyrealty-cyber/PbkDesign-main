import { isValid, parseISO } from 'date-fns';

type RecordValue = Record<string, unknown>;
export type StoredNextStep = {
  state: 'recorded' | 'empty' | 'unavailable';
  text: string;
};

export function formatLeadReference(id: string) {
  return id.length > 24 ? `${id.slice(0, 10)}…${id.slice(-10)}` : id;
}

function record(value: unknown): RecordValue {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as RecordValue : {};
}

export function readStoredNextStep(value: unknown): StoredNextStep {
  const root = record(value);
  const lead = record(root.lead || root.profile || root);
  const expectedId = lead.id ?? lead.leadId;
  if (lead.id !== undefined && lead.leadId !== undefined && lead.id !== lead.leadId)
    return { state: 'unavailable', text: 'Next step unavailable' };
  const owned = (value: unknown) => {
    const source = record(value);
    return ['leadId', 'lead_id'].some(key => Object.hasOwn(source, key)
      && (!validId(expectedId) || source[key] !== expectedId)) ? {} : source;
  };
  const legacyContext = owned(lead.call_context);
  const currentContext = owned(lead.callContext);
  const context = { ...legacyContext, ...currentContext };
  const bant = { ...owned(legacyContext.bant), ...owned(currentContext.bant), ...owned(lead.bant) };
  const values = [bant.nextStep, bant.next_step, context.nextStep, context.next_step];
  const stored = values.find((item): item is string => typeof item === 'string' && Boolean(item.trim()));
  if (stored !== undefined) return { state: 'recorded', text: stored };
  return values.some(item => typeof item === 'string')
    ? { state: 'empty', text: 'No next step recorded' }
    : { state: 'unavailable', text: 'Next step unavailable' };
}

function validId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 256
    && value.trim() === value && Array.from(value).every(character => {
      const code = character.charCodeAt(0);
      return code > 31 && code !== 127;
    });
}

export type LeadWorkflowDisplay = {
  leadId: string | null;
  assignment: { state: 'recorded' | 'empty' | 'unavailable' | 'conflict'; text: string; isAva: boolean };
  nextStep: StoredNextStep;
  nextStage: { state: 'recorded' | 'absent' | 'unavailable'; text: string };
  currentStage: { state: 'recorded' | 'unavailable'; text: string; source: 'ghl' | 'pbk' | null; occurredAt: string | null };
};

export function resolveLeadWorkflowDisplay(value: unknown): LeadWorkflowDisplay {
  const lead = record(value);
  const id = Object.hasOwn(lead, 'leadId') ? lead.leadId : lead.id;
  const result: LeadWorkflowDisplay = {
    leadId: null,
    assignment: { state: 'unavailable', text: 'Assignment unavailable', isAva: false },
    nextStep: { state: 'unavailable', text: 'Next step unavailable' },
    nextStage: { state: 'unavailable', text: 'Next stage unavailable' },
    currentStage: { state: 'unavailable', text: 'Stage unavailable', source: null, occurredAt: null },
  };
  // Manual intake may retain a storage-row id distinct from its canonical leadId.
  if (!validId(id) || (Object.hasOwn(lead, 'id') && !validId(lead.id))) return result;
  result.leadId = id;
  const owned = (candidate: unknown): RecordValue | null => {
    const source = record(candidate);
    return ['leadId', 'lead_id'].some(key => Object.hasOwn(source, key) && source[key] !== id) ? null : source;
  };
  const assignment = owned(lead.assignment);
  const agents: unknown[] = [];
  const malformed = (candidate: unknown) => candidate === null || typeof candidate !== 'object' || Array.isArray(candidate);
  if (Object.hasOwn(lead, 'assignment') && malformed(lead.assignment)) agents.push(null);
  const collectAgent = (source: RecordValue | null) => {
    if (source && Object.hasOwn(source, 'assignedAgent')) agents.push(source.assignedAgent);
  };
  collectAgent(assignment);
  for (const key of ['portal_record', 'portalRecord']) {
    if (Object.hasOwn(lead, key) && malformed(lead[key])) agents.push(null);
    const portal = owned(lead[key]);
    if (portal) {
      if (Object.hasOwn(portal, 'ava') && malformed(portal.ava)) agents.push(null);
      collectAgent(owned(portal.ava));
    }
  }
  collectAgent(lead);
  if (agents.length && agents.every(item => typeof item === 'string')) {
    const labels = (agents as string[]).map(item => item.trim());
    const unique = new Set(labels);
    result.assignment = unique.size > 1
      ? { state: 'conflict', text: 'Assignment needs review', isAva: false }
      : labels[0]
        ? { state: 'recorded', text: labels[0], isAva: labels[0] === 'Ava' }
        : { state: 'empty', text: 'Unassigned', isAva: false };
  }
  // This resolver accepts a root lead only, never a nested response wrapper.
  result.nextStep = readStoredNextStep({ ...lead, id, leadId: id, lead: undefined, profile: undefined });
  const pipeline = owned(lead.ghlPipeline);
  if (pipeline) {
    const nextId = pipeline.nextStageId;
    if (nextId === undefined || nextId === null || nextId === '') {
      result.nextStage = { state: 'absent', text: '' };
    } else if (validId(nextId) && Array.isArray(pipeline.stages)) {
      const matches = pipeline.stages.map(owned).filter(item => item?.id === nextId);
      if (matches.length === 1 && typeof matches[0]?.label === 'string' && matches[0].label.trim()) {
        result.nextStage = { state: 'recorded', text: matches[0].label.trim() };
      }
    }
  }
  const ghlLabels = pipeline ? ['currentStageLabel', 'stageLabel']
    .filter(key => Object.hasOwn(pipeline, key)).map(key => pipeline[key]) : [];
  const stageValues = ghlLabels.filter(item => item !== undefined && item !== null && item !== '');
  const fromGhl = stageValues.length > 0;
  const pbkStages = [assignment?.stage, lead.stage]
    .filter(item => item !== undefined && item !== null && item !== '');
  const values = fromGhl ? stageValues : pbkStages.length ? pbkStages : [lead.status]
    .filter(item => item !== undefined && item !== null && item !== '');
  if (values.length && values.every(item => typeof item === 'string' && Boolean(item.trim()))) {
    const labels = (values as string[]).map(item => item.trim());
    if (new Set(labels).size === 1) {
      const occurredAt = pipeline?.occurredAt;
      // date-fns accepts some offset hours that the native date renderer rejects.
      const time = fromGhl && typeof occurredAt === 'string'
        && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(occurredAt)
        && isValid(parseISO(occurredAt)) && isValid(new Date(occurredAt)) ? occurredAt : null;
      result.currentStage = { state: 'recorded', text: labels[0], source: fromGhl ? 'ghl' : 'pbk', occurredAt: time };
    }
  }
  return result;
}

export function resolveTriageLead(
  item: { targetPath: string; leadId?: unknown; recordKind?: unknown; recordId?: unknown },
  roster: unknown[],
): { leadId: string; href: string; nextStep: StoredNextStep } | null {
  const reference = item.recordKind === 'lead' ? item.recordId : undefined;
  if (item.recordKind === 'lead' && !validId(reference)) return null;
  const match = item.targetPath.match(/^\/leads\/([^/?#]+)(?:[?#].*)?$/);
  let leadId: unknown;
  if (match) {
    try { leadId = decodeURIComponent(match[1]); } catch { return null; }
  } else {
    const legacy = item.targetPath.match(/^\/leads(?:\?([^#]*))?(?:#.*)?$/);
    if (!legacy) return null;
    const queryIds = new URLSearchParams(legacy[1]).getAll('lead');
    if (queryIds.length > 1) return null;
    leadId = queryIds[0] ?? reference;
  }
  if (!validId(leadId) || (item.leadId !== undefined && item.leadId !== leadId)
    || (reference !== undefined && reference !== leadId)) return null;
  const matches = roster.map(record).filter(lead => {
    if (lead.id !== undefined && lead.leadId !== undefined && lead.id !== lead.leadId) return false;
    return (lead.id ?? lead.leadId) === leadId;
  });
  return { leadId, href: `/leads/${encodeURIComponent(leadId)}`, nextStep: readStoredNextStep(matches.length === 1 ? matches[0] : null) };
}
