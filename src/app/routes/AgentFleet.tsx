import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Loader2,
  MessageSquare,
  Phone,
  RefreshCw,
  X,
} from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router';
import { fleetHref, readFleetReturn, readFleetRoute } from '../utils/fleetContext';
import '../../styles/fleet-context.css';
import { showUiToast } from '../utils/uiFeedback';
import { PbkDataSource } from '../../components/pbk/index';
import {
  deployAgentRequest,
  fetchAgentHealthRequest,
  fetchAgentMeasurementRequest,
  fetchAgentRegistryRequest,
  fetchLatestQaAuditRequest,
  fetchAgentSnnStatusRequest,
  fetchLeadsRequest,
  fetchRuntimeState,
  fetchRuntimeToolingStatus,
  getSnnWorkerStatus,
  invokeRuntimeTool,
  startLeadCallRequest,
  type AgentHealthProbe,
  type AgentFleetMeasurement,
  type AgentMeasurement,
  type AgentMeasurementResponse,
  type AgentRegistryRecord,
  type AgentRegistryResponse,
  type QaAuditRecord,
} from '../utils/runtimeBridge';
import { AGENT_REGISTRY, type RegistryAgent } from '../utils/agentRegistry';
import { AgentResearchTools } from '../components/agents/AgentResearchTools';

type AgentSkill = {
  name: string;
  source: string;
  confidence: number;
  usage: string;
  success: string;
  transferHistory?: Array<{ toNames: string[]; at: string; versioned: boolean }>;
};

type FleetAgent = RegistryAgent & {
  skills: AgentSkill[];
  registryEndpoint?: string;
  registrySource?: string;
  healthCheckedAt?: string;
  lastError?: string;
  capability?: AgentMeasurement;
  measurementSource?: string;
  measurementGeneratedAt?: string;
};

type FleetReadiness = 'ready' | 'degraded' | 'local';

const FLEET_READINESS_FILTERS = [
  { id: 'all', label: 'All agents' },
  { id: 'ready', label: 'Verified' },
  { id: 'degraded', label: 'Action needed' },
  { id: 'local', label: 'Evidence gaps' },
] as const;

type FleetReadinessFilter = (typeof FLEET_READINESS_FILTERS)[number]['id'];

type PendingTransfer = {
  skillName: string;
  skillSource: string;
  fromAgentId: string;
  toAgentIds: string[];
  versioned: boolean;
  queuedAt: string;
  retries: number;
};

type RuntimeLeadOption = {
  id?: string;
  leadId?: string;
  lead_id?: string;
  leadName?: string;
  name?: string;
  address?: string;
  phone?: string;
  email?: string;
  seller?: { name?: string; phone?: string; email?: string };
  property?: { address?: string };
  selectedPath?: string;
  selected_path?: string;
};

type RuntimeCallRecord = Record<string, unknown>;

type BridgeSnnWorker = {
  agentId?: string;
  name?: string;
  status?: string;
  ready?: boolean;
  lastActive?: string;
  currentTask?: string;
  note?: string;
  spikeSources?: Array<{ name?: string; count?: number; ready?: boolean }>;
};

function getCallAgentId(call: RuntimeCallRecord) {
  return String(call.agentId || call.agent_id || call.agent || call.agentName || '').toLowerCase();
}

function getCallTimestamp(call: RuntimeCallRecord) {
  const value = String(call.endedAt || call.completedAt || call.createdAt || call.startedAt || '');
  const timestamp = new Date(value).getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function getCallOutcomeSummary(call: RuntimeCallRecord) {
  return String(
    call.outcome ||
      call.outcomeLabel ||
      call.outcome_label ||
      call.disposition ||
      call.summary ||
      call.status ||
      'No disposition reported'
  ).replace(/_/g, ' ');
}

type AgentDealPreview = {
  result?: string;
  writeMode?: string;
  summary?: string;
  recommendedAction?: string;
  confidence?: number;
  requiredApprovals?: string[];
  reasoning?: string[];
  selectedPath?: string;
  lead?: {
    leadId?: string;
    leadName?: string;
    address?: string;
    found?: boolean;
  };
  bant?: {
    complete?: boolean;
    missing?: string[];
  };
  analyzer?: {
    found?: boolean;
    arv?: number;
    mao?: number;
    targetOffer?: number;
    repairs?: number;
  };
  safety?: {
    note?: string;
  };
  qaAudit?: {
    ok?: boolean;
    id?: string;
    source?: string;
    record?: {
      passed?: boolean;
      reason?: string;
      validator?: string;
      createdAt?: string;
    };
  };
};

const AGENT_SKILLS: Record<string, AgentSkill[]> = {
  ava: [
    {
      name: 'Tactical Empathy',
      source: 'Voss - NSTD',
      confidence: 94,
      usage: '187x',
      success: '71%',
    },
    { name: 'Mirroring', source: 'Audiobook', confidence: 88, usage: '142x', success: '68%' },
    {
      name: 'Ackerman Negotiation v3',
      source: 'self-programmed',
      confidence: 71,
      usage: '23x',
      success: '52%',
    },
    { name: 'Silence Hold', source: '48 Laws - ch 28', confidence: 28, usage: '0x', success: '-' },
  ],
  rex: [
    {
      name: 'Revenue Gap Scan',
      source: 'PBK runtime',
      confidence: 91,
      usage: '42x',
      success: '76%',
    },
  ],
  max: [
    {
      name: 'Offer Recap Before Contract',
      source: 'PBK contract handoff',
      confidence: 91,
      usage: 'live',
      success: 'approval-gated',
    },
    {
      name: 'Seller Follow-up Close',
      source: 'Ava handoff outcomes',
      confidence: 84,
      usage: '66x',
      success: '61%',
    },
    {
      name: 'Contract Delivery Guard',
      source: 'DocuSign QA proof',
      confidence: 96,
      usage: 'live',
      success: 'verified',
    },
  ],
  hermes: [
    {
      name: 'Loss Pattern Diagnosis',
      source: 'PBK feedback ledger',
      confidence: 91,
      usage: 'live',
      success: 'suggest-only',
    },
    {
      name: 'Risk Review Before Action',
      source: 'Transcript + QA audit',
      confidence: 87,
      usage: 'live',
      success: 'no provider writes',
    },
    {
      name: 'Approval-safe Recommendation',
      source: 'Founder governance',
      confidence: 95,
      usage: 'live',
      success: 'blocked writes',
    },
  ],
  'call-analyzer': [
    {
      name: 'Call Quality Score',
      source: 'scoreCallQuality',
      confidence: 90,
      usage: 'post-call',
      success: 'coaching-ready',
    },
    {
      name: 'Failure Tag Extraction',
      source: 'Call Analyzer QA',
      confidence: 86,
      usage: 'live',
      success: 'actionable',
    },
    {
      name: 'Next-call Coaching',
      source: 'Ava coaching memory',
      confidence: 88,
      usage: 'post-call',
      success: 'memory-backed',
    },
  ],
  'prosody-tuner': [
    {
      name: 'Calm Downshift',
      source: 'voice trials',
      confidence: 79,
      usage: '51x',
      success: '58%',
    },
    {
      name: 'Emotion Prosody Match',
      source: 'getProsodyAdvice',
      confidence: 83,
      usage: 'live',
      success: 'seller-safe',
    },
    {
      name: 'Voice Stability Check',
      source: 'TTS readiness',
      confidence: 81,
      usage: 'live',
      success: 'de-escalates',
    },
  ],
  'script-rotator': [
    {
      name: 'Context Script Selection',
      source: 'selectContextAwareScript',
      confidence: 89,
      usage: 'live',
      success: 'anti-repeat',
    },
    {
      name: 'Objection Line Rotation',
      source: 'Skill outcomes',
      confidence: 86,
      usage: 'live',
      success: 'tested',
    },
    {
      name: 'Trust Builder Rotation',
      source: 'Ava doctrine',
      confidence: 82,
      usage: 'live',
      success: 'stage-aware',
    },
  ],
  'bant-enforcer': [
    {
      name: 'BANT+ Completeness Gate',
      source: 'Safety validator',
      confidence: 94,
      usage: 'live',
      success: 'blocks weak offers',
    },
    {
      name: 'Authority Clarifier',
      source: 'Participant profile',
      confidence: 88,
      usage: 'live',
      success: 'seller-bound',
    },
    {
      name: 'Timeline Lock',
      source: 'Call phase state',
      confidence: 86,
      usage: 'live',
      success: 'path-safe',
    },
  ],
  'qa-agent': [
    {
      name: 'Provider Proof Gate',
      source: 'PBK QA audit',
      confidence: 96,
      usage: 'live',
      success: 'proof-first',
    },
    {
      name: 'BANT+ Readiness Check',
      source: 'Safety validator',
      confidence: 93,
      usage: 'live',
      success: 'blocks gaps',
    },
    {
      name: 'Failure Escalation',
      source: 'Approval queue',
      confidence: 91,
      usage: 'live',
      success: 'audited',
    },
  ],
  'nurture-agent': [
    {
      name: 'Approval-gated Follow-up',
      source: 'Nurture runtime',
      confidence: 90,
      usage: 'live',
      success: 'queued safely',
    },
    {
      name: 'Reply Intent Routing',
      source: 'handleReplyIntent',
      confidence: 86,
      usage: 'live',
      success: 'thread-aware',
    },
    {
      name: 'Send Later Recovery',
      source: 'processDueNurtureSteps',
      confidence: 84,
      usage: 'scheduled',
      success: 'approval-first',
    },
  ],
  'research-orchestrator': [
    {
      name: 'Execution Path Search',
      source: 'Research additives',
      confidence: 88,
      usage: 'live',
      success: 'tool-aware',
    },
    {
      name: 'Tool Discovery Guard',
      source: 'discoverExternalTool',
      confidence: 82,
      usage: 'gated',
      success: 'approval-first',
    },
    {
      name: 'Long Context Compaction',
      source: 'compactLongHorizonMemory',
      confidence: 85,
      usage: 'live',
      success: 'memory-safe',
    },
  ],
};

function cloneAgentSkills(agentId: string) {
  return (AGENT_SKILLS[agentId] || []).map((skill) => ({ ...skill }));
}

function buildFleetAgents(): FleetAgent[] {
  return AGENT_REGISTRY.map((agent) => ({
    ...agent,
    registrySource: 'local fallback',
    skills: cloneAgentSkills(agent.id),
  }));
}

function isRegistryBackedSource(source?: string) {
  const normalized = String(source || '')
    .trim()
    .toLowerCase();
  return Boolean(
    normalized && normalized !== 'local fallback' && normalized !== 'bridge registry empty'
  );
}

function normalizeAgentStatus(
  value: unknown,
  fallback: FleetAgent['status'] = 'standby'
): FleetAgent['status'] {
  const status = String(value || fallback).toLowerCase();
  if (status === 'active') return 'active';
  if (status === 'standby') return 'standby';
  if (status === 'inactive' || status === 'degraded' || status === 'offline') return 'inactive';
  return fallback;
}

function normalizeRegistryCapabilities(value: unknown, fallback: string[] = []) {
  const list = Array.isArray(value) ? value : fallback;
  return list.map((item) => String(item || '').trim()).filter(Boolean);
}

function normalizeRegistryMetadata(
  record: AgentRegistryRecord,
  fallback?: RegistryAgent
): RegistryAgent['metadata'] {
  const raw = record.metadata && typeof record.metadata === 'object' ? record.metadata : {};
  const orchestrationRole =
    raw.orchestrationRole === 'supervisor' || raw.orchestrationRole === 'worker'
      ? raw.orchestrationRole
      : fallback?.metadata.orchestrationRole;
  return {
    ...(fallback?.metadata || {}),
    ...(orchestrationRole ? { orchestrationRole } : {}),
    ...(Array.isArray(raw.supervises)
      ? { supervises: raw.supervises.map((item) => String(item || '')).filter(Boolean) }
      : {}),
    ...(typeof raw.supervisor === 'string' ? { supervisor: raw.supervisor } : {}),
    ...(typeof raw.approvalGated === 'boolean'
      ? { approvalGated: raw.approvalGated }
      : typeof raw.approval_gated === 'boolean'
        ? { approvalGated: raw.approval_gated }
        : {}),
    ...(typeof raw.suggestOnly === 'boolean'
      ? { suggestOnly: raw.suggestOnly }
      : typeof raw.suggest_only === 'boolean'
        ? { suggestOnly: raw.suggest_only }
        : {}),
  };
}

function getRegistryResponseAgents(response?: AgentRegistryResponse | null) {
  if (Array.isArray(response?.registry?.agents) && response.registry.agents.length) {
    return response.registry.agents;
  }
  if (Array.isArray(response?.matches) && response.matches.length) return response.matches;
  return [];
}

function normalizeRegistryAgents(response?: AgentRegistryResponse | null): FleetAgent[] {
  const source = response?.source || response?.result || 'GET /api/agents/registry';
  const agents: FleetAgent[] = [];
  for (const record of getRegistryResponseAgents(response)) {
    const id = normalizeFleetAgentId(record.id || record.agentId || record.name || '');
    if (!id) continue;
    const fallback = AGENT_REGISTRY.find(
      (agent) => normalizeFleetAgentId(agent.id) === id || normalizeFleetAgentId(agent.name) === id
    );
    const name = String(record.name || fallback?.name || id).trim();
    agents.push({
      ...(fallback || {
        id,
        name,
        initial: name[0]?.toUpperCase() || '?',
        role: 'Registered agent',
        description: 'Bridge-registered PBK agent.',
        capabilities: [],
        status: 'standby' as FleetAgent['status'],
        version: 'v1.0',
        metadata: {},
      }),
      id,
      name,
      initial: String(record.initial || fallback?.initial || name[0] || '?').slice(0, 2),
      role: String(record.role || fallback?.role || 'Registered agent'),
      description: String(
        record.description || fallback?.description || 'Bridge-registered PBK agent.'
      ),
      capabilities: normalizeRegistryCapabilities(record.capabilities, fallback?.capabilities),
      status: normalizeAgentStatus(record.status, fallback?.status || 'standby'),
      version: String(record.version || fallback?.version || 'v1.0'),
      metadata: normalizeRegistryMetadata(record, fallback),
      registryEndpoint: String(record.endpoint || ''),
      registrySource: source,
      healthCheckedAt: String(record.healthCheckedAt || record.health_checked_at || ''),
      lastError: String(record.lastError || record.last_error || ''),
      skills: cloneAgentSkills(id),
    });
  }
  return agents;
}

function mergeAgentStatuses(
  agents: FleetAgent[],
  bridgeAgents: Array<Record<string, unknown>>
): FleetAgent[] {
  const byId = new Map(agents.map((a) => [a.id, a]));
  for (const ba of bridgeAgents) {
    const id = normalizeFleetAgentId(String(ba.id || ba.agentId || ba.name || ''));
    const existing = byId.get(id);
    if (existing) {
      existing.status = normalizeAgentStatus(ba.status, existing.status);
    }
  }
  return [...byId.values()];
}

function selectAgentMeasurement(
  measurementResult: PromiseSettledResult<AgentMeasurementResponse>,
  healthResult: PromiseSettledResult<AgentMeasurementResponse>
) {
  const unavailable = { measurement: undefined, source: '', warning: '' };
  if (measurementResult.status === 'rejected') {
    return {
      ...unavailable,
      warning: 'Measurement request failed; readiness is unverified. Check access and connection.',
    };
  }
  let selected: { measurement?: AgentFleetMeasurement; source: string; warning: string } =
    unavailable;
  let selectedAt = -Infinity;
  for (const [result, source] of [
    [measurementResult, 'GET /api/agents/measurement'],
    [healthResult, 'GET /api/agents/health (measurement)'],
  ] as const) {
    if (result.status !== 'fulfilled') continue;
    const candidate = result.value.measurement;
    const generatedAt = Date.parse(candidate?.generatedAt || '');
    if (!Number.isFinite(generatedAt) || !Array.isArray(candidate?.agents)) continue;
    if (generatedAt > selectedAt || (generatedAt === selectedAt && candidate.ready === false)) {
      selected = { measurement: candidate, source, warning: '' };
      selectedAt = generatedAt;
    }
  }
  return selected.measurement
    ? selected
    : {
        ...unavailable,
        warning: 'Measurement evidence has no valid snapshot timestamp; readiness is unverified.',
      };
}

function mergeAgentMeasurements(
  agents: FleetAgent[],
  measurement?: AgentFleetMeasurement,
  source = 'GET /api/agents/measurement'
) {
  const byId = new Map(
    (measurement?.agents || []).map((agent) => [normalizeFleetAgentId(agent.id), agent])
  );
  return agents.map((agent) => ({
    ...agent,
    capability: byId.get(normalizeFleetAgentId(agent.id)),
    measurementSource: measurement ? source : undefined,
    measurementGeneratedAt: measurement?.generatedAt,
  }));
}

function normalizeFleetAgentId(value = '') {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function getLeadOptionId(lead: RuntimeLeadOption) {
  return String(lead.leadId || lead.id || lead.lead_id || '').trim();
}

function getLeadOptionKey(lead: RuntimeLeadOption) {
  return (
    getLeadOptionId(lead) ||
    String(lead.phone || lead.address || lead.email || lead.leadName || lead.name || '').trim()
  );
}

function getLeadOptionLabel(lead: RuntimeLeadOption) {
  const name = lead.leadName || lead.name || lead.seller?.name || 'Unknown seller';
  const address = lead.address || lead.property?.address || 'Unknown property';
  return `${name} - ${address}`;
}

function getLeadOptionName(lead: RuntimeLeadOption) {
  return String(lead.leadName || lead.name || lead.seller?.name || 'Unknown seller');
}

function getLeadOptionAddress(lead: RuntimeLeadOption) {
  return String(lead.address || lead.property?.address || 'Unknown property');
}

function getLeadOptionPhone(lead: RuntimeLeadOption) {
  return String(lead.phone || lead.seller?.phone || '').trim();
}

function normalizePhone(value = '') {
  return String(value || '').replace(/\D/g, '');
}

const CALLING_AGENT_IDS = new Set(['ava', 'max', 'nurture-agent']);

function isCallingCapableAgent(agent: Pick<FleetAgent, 'id' | 'capabilities'>) {
  const capabilities = (agent.capabilities || []).map((capability) =>
    String(capability || '').toLowerCase()
  );
  return (
    CALLING_AGENT_IDS.has(agent.id) ||
    capabilities.includes('voice') ||
    capabilities.includes('calling')
  );
}

function assertBridgeTransferApplied(result: unknown, skillName = 'skill') {
  const response = result && typeof result === 'object' ? (result as Record<string, unknown>) : {};
  if (response.ok === false) {
    throw new Error(String(response.error || `${skillName} transfer failed.`));
  }
  const statusText = String(
    response.result || response.status || response.outcome || ''
  ).toLowerCase();
  if (/failed|error|rejected|not[_-]?applied/.test(statusText)) {
    throw new Error(
      String(response.error || `${skillName} transfer was not applied by the bridge.`)
    );
  }
  const confirmed =
    response.ok === true ||
    Boolean(
      response.transferId ||
      response.transfer_id ||
      response.state ||
      response.skill ||
      response.updatedAgents
    ) ||
    /transferred|applied|copied|delivered/.test(statusText);
  if (!confirmed) {
    throw new Error(`Bridge did not confirm '${skillName}' was applied.`);
  }
}

function getBridgeSnnWorkerForAgent(workers: BridgeSnnWorker[], agentId = '') {
  const normalized = normalizeFleetAgentId(agentId);
  return workers.find(
    (worker) => normalizeFleetAgentId(worker.agentId || worker.name || '') === normalized
  );
}

function getHealthProbeForAgent(probes: AgentHealthProbe[], agent: FleetAgent) {
  const id = normalizeFleetAgentId(agent.id);
  const name = normalizeFleetAgentId(agent.name);
  return probes.find((probe) => {
    const probeId = normalizeFleetAgentId(probe.id || '');
    const probeName = normalizeFleetAgentId(probe.name || '');
    return probeId === id || probeName === id || probeId === name || probeName === name;
  });
}

function formatAgentPreviewAction(value = '') {
  return String(value || 'inspect_lead_profile').replace(/_/g, ' ');
}

function getAgentActivityState(agent: FleetAgent, bridgeWorker?: BridgeSnnWorker) {
  if (bridgeWorker?.currentTask || bridgeWorker?.status === 'running') return 'learning';
  if (agent.metadata.approvalGated) return 'running_campaign';
  if (agent.status === 'active') return 'active';
  if (agent.status === 'standby') return 'learning';
  return 'idle';
}

function getAgentDeployClass(agent: FleetAgent) {
  if (!agent.registrySource || agent.registrySource === 'local fallback') return 'local';
  if (agent.status === 'active') return 'production';
  if (agent.status === 'standby') return 'local';
  return 'offline';
}

function getAgentSummary(agent: FleetAgent, lastOutcome: string, bridgeWorker?: BridgeSnnWorker) {
  if (bridgeWorker?.currentTask) return bridgeWorker.currentTask;
  if (lastOutcome && lastOutcome !== 'No call outcome yet') return `Last call: ${lastOutcome}`;
  if (agent.metadata.approvalGated) return 'Can request approved actions';
  if (agent.metadata.suggestOnly) return 'Can suggest next steps';
  return agent.description;
}

function formatAgentHealthTimestamp(value?: string) {
  if (!value) return 'No live record yet';
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return value;
  const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 36) return `${hours}h ago`;
  return new Date(value).toLocaleDateString();
}

function formatAgentLatency(value?: number, sample = 'p95') {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 'Not sampled';
  const latency = Math.round(Number(value));
  const duration = latency >= 1000 ? `${(latency / 1000).toFixed(1)}s` : `${latency}ms`;
  return sample ? `${duration} ${sample}` : duration;
}

function getAgentReadiness(agent: FleetAgent, healthProbe?: AgentHealthProbe): {
  state: FleetReadiness;
  label: string;
  nextStep: string;
  missingTools: string[];
} {
  const capability = agent.capability;
  const blockers = Array.isArray(capability?.blockers)
    ? capability.blockers.map((blocker) => blocker.split(':', 1)[0])
    : [];
  const missingTools = capability?.missingTools ?? healthProbe?.missingTools ?? [];
  if (missingTools.length || blockers.includes('missing_tool')) {
    return {
      state: 'degraded',
      label: 'Tools missing',
      missingTools,
      nextStep: 'Check the missing tools in Settings, then review a new readiness snapshot.',
    };
  }
  if (
    capability?.ready === true &&
    capability.measured === true &&
    Array.isArray(capability.blockers) &&
    blockers.length === 0
  ) {
    return {
      state: 'ready',
      label: 'Readiness verified',
      missingTools,
      nextStep: 'Review this agent’s capabilities. Provider actions still require approval.',
    };
  }
  if (
    blockers.includes('health_probe_not_ready') ||
    (!capability && (agent.lastError || healthProbe?.ready === false))
  ) {
    return {
      state: 'degraded',
      label: 'Health check failed',
      missingTools,
      nextStep: 'Check the agent’s runtime connection in Settings before assigning work.',
    };
  }
  if (blockers.includes('latency_p95_above_budget')) {
    return {
      state: 'degraded',
      label: 'Latency over budget',
      missingTools,
      nextStep: 'Review the latency samples and budget before relying on this agent for time-sensitive work.',
    };
  }
  let nextStep = 'Review the evidence gaps below and collect a verified result from the affected workflow.';
  if (!capability) {
    nextStep = 'Check whether the system is connected and whether a readiness snapshot is available.';
  } else if (blockers.includes('latency_not_sampled')) {
    nextStep = 'Review a completed run for a verified result and timing evidence.';
  } else if (blockers.includes('last_success_missing')) {
    nextStep = 'Review a completed run for a verified result.';
  } else if (blockers.includes('dataFreshness_not_ready')) {
    nextStep = 'Check that the workflow used current evidence from the saved lead or call.';
  }
  return {
    state: 'local',
    missingTools,
    label: capability ? 'More evidence needed' : 'Readiness data unavailable',
    nextStep,
  };
}

function describeAgentReadinessBlocker(blocker: string) {
  switch (blocker) {
    case 'latency_not_sampled':
      return 'Verified timing evidence is incomplete.';
    case 'last_success_missing':
      return 'No verified successful run is recorded.';
    case 'dataFreshness_not_ready':
      return 'Fresh saved lead or call evidence is missing.';
    case 'fleetReadiness_not_ready':
      return 'The shared lead context has not passed its readiness checks.';
    default:
      return `${blocker.replace(/[:_]/g, ' ')}.`;
  }
}

function getAgentHealthFacts({
  agent,
  healthProbe,
}: {
  agent: FleetAgent;
  healthProbe?: AgentHealthProbe;
}) {
  const capability = agent.capability;
  // Only canonical action metrics count as proof; heartbeats are liveness, not success.
  const metrics = capability?.metrics;
  const samples = metrics?.latencySamples;
  const latencySampled = typeof samples === 'number' && Number.isFinite(samples) && samples > 0;
  const readiness = getAgentReadiness(agent, healthProbe);
  const { missingTools } = readiness;
  return {
    readiness,
    latencyLabel: latencySampled ? formatAgentLatency(metrics?.latencyP95Ms) : 'Not sampled',
    latencyDetail: latencySampled
      ? `${samples} sample${samples === 1 ? '' : 's'}${
          typeof metrics?.maxLatencyP95Ms === 'number'
            ? `; ${formatAgentLatency(metrics.maxLatencyP95Ms, '')} budget`
            : ''
        }`
      : '',
    lastSuccessLabel: formatAgentHealthTimestamp(metrics?.lastSuccessAt),
    lastFailureLabel:
      metrics?.lastFailureAt === ''
        ? 'None reported'
        : formatAgentHealthTimestamp(metrics?.lastFailureAt),
    lastSuccessAt: metrics?.lastSuccessAt,
    lastFailureAt: metrics?.lastFailureAt,
    missingTools,
    toolReadinessLabel:
      !healthProbe && !capability?.measurement?.toolsMeasured && missingTools.length === 0
        ? 'tools unknown'
        : '',
    readinessDetail:
      capability?.blockers?.map(describeAgentReadinessBlocker).join(' ') ||
      (missingTools.length
        ? `${missingTools.length} tool gap${missingTools.length === 1 ? '' : 's'}`
        : ''),
  };
}

function countSkills(agents: FleetAgent[]) {
  return agents.reduce((total, agent) => total + agent.skills.length, 0);
}

async function flushTransferQueue(queue: PendingTransfer[], agents: FleetAgent[]) {
  const retryable = queue.filter((t) => t.retries < 3);
  for (const transfer of [...retryable]) {
    const toNames = agents
      .filter((a) => transfer.toAgentIds.includes(a.id))
      .map((a) => a.name)
      .join(', ');
    try {
      const result = await invokeRuntimeTool('pbk_transfer_agent_skill', {
        skillName: transfer.skillName,
        skillSource: transfer.skillSource,
        fromAgentId: transfer.fromAgentId,
        toAgentIds: transfer.toAgentIds,
        versioned: transfer.versioned,
        requestedBy: 'AgentFleet UI (retry)',
      });
      assertBridgeTransferApplied(result, transfer.skillName);
      const idx = queue.indexOf(transfer);
      if (idx >= 0) queue.splice(idx, 1);
      showUiToast({
        tone: 'success',
        title: 'Queued transfer sent',
        desc: `'${transfer.skillName}' delivered to ${toNames}`,
      });
    } catch (error) {
      console.warn('[PBK AgentFleet] queued skill transfer retry failed', {
        skillName: transfer.skillName,
        fromAgentId: transfer.fromAgentId,
        toAgentIds: transfer.toAgentIds,
        error: error instanceof Error ? error.message : String(error),
      });
      transfer.retries += 1;
      if (transfer.retries >= 3) {
        const idx = queue.indexOf(transfer);
        if (idx >= 0) queue.splice(idx, 1);
        showUiToast({
          tone: 'error',
          title: 'Transfer dropped',
          desc: `'${transfer.skillName}' to ${toNames} failed after 3 attempts.`,
        });
      }
    }
  }
}

// ---------- Sub-components ----------

function AgentFleetSourceRail() {
  return (
    <details className="pbk-source-disclosure">
      <summary>System sources</summary>
      <div className="pbk-fleet-source-rail" aria-label="Agent Fleet data sources">
        <PbkDataSource endpoint="GET /api/agents/registry" status="ships" />
        <PbkDataSource endpoint="GET /api/tooling/status" status="ships" />
        <PbkDataSource endpoint="GET /api/agents/health" status="ships" />
        <PbkDataSource
          endpoint="GET /api/agents/measurement"
          status="ships"
          note="stable 11-agent proof"
        />
        <PbkDataSource endpoint="GET /api/leads" status="ships" note="lead context picker" />
        <PbkDataSource endpoint="GET /state" status="ships" note="snapshot fallback and calls" />
        <PbkDataSource endpoint="POST /invoke: previewAgentDealContext" status="ships" />
        <PbkDataSource endpoint="POST /invoke: pbk_transfer_agent_skill" status="ships" />
        <PbkDataSource endpoint="POST /invoke: telnyx_call" status="ships" />
        <PbkDataSource
          endpoint="GET /api/agents/snn-status"
          status="ships"
          note="durable bridge cognition lane status"
        />
      </div>
    </details>
  );
}

function AgentFleetHero({
  agents,
  bridgeConnected,
  agentRegistrySource,
  pendingTransferCount,
  leadCount,
  leadContextSource,
  callCount,
}: {
  agents: FleetAgent[];
  bridgeConnected: boolean | null;
  agentRegistrySource: string;
  pendingTransferCount: number;
  leadCount: number;
  leadContextSource: string;
  callCount: number;
}) {
  const registryBacked = isRegistryBackedSource(agentRegistrySource);
  const active = registryBacked ? agents.filter((agent) => agent.status === 'active').length : 0;
  const standby = registryBacked ? agents.filter((agent) => agent.status === 'standby').length : 0;
  const inactive = registryBacked
    ? agents.filter((agent) => agent.status === 'inactive').length
    : 0;
  const bridgeLabel =
    bridgeConnected === null
      ? 'Connecting'
      : bridgeConnected
        ? 'System connected'
        : 'System offline';

  return (
    <section className="pbk-fleet-hero">
      <div className="pbk-fleet-hero-top">
        <div>
          <h1 className="pbk-display">Agent Fleet</h1>
          <p className="pbk-workspace-purpose">
            Choose an agent to see what it can help with, review its work, or open a lead.
          </p>
        </div>
        <div className="pbk-fleet-bridge-card">
          <span className={bridgeConnected ? 'live' : bridgeConnected === false ? 'warn' : ''} />
          <strong>{bridgeLabel}</strong>
          <small>
            {pendingTransferCount
              ? `${pendingTransferCount} skill transfers to retry`
              : registryBacked
                ? `${active} active · ${standby} standby · ${inactive} inactive`
                : 'Agent directory available · live status unavailable'}
          </small>
        </div>
      </div>

      <div className="pbk-stats-ribbon">
        <div className="pbk-stat">
          <div className="pbk-stat-label">Agents</div>
          <div className="pbk-stat-value">{agents.length}</div>
        </div>
        <div className="pbk-stat">
          <div className="pbk-stat-label">Skill references</div>
          <div className="pbk-stat-value">{countSkills(agents)}</div>
        </div>
        <div className="pbk-stat">
          <div className="pbk-stat-label">Leads available</div>
          <div className="pbk-stat-value">{leadCount}</div>
          <div className="pbk-stat-label">{leadContextSource}</div>
        </div>
        <div className="pbk-stat">
          <div className="pbk-stat-label">Calls shown</div>
          <div className="pbk-stat-value">{callCount}</div>
        </div>
      </div>

      <AgentFleetSourceRail />
    </section>
  );
}

function FleetReadinessOverview({
  counts,
  filter,
  onFilter,
}: {
  counts: Record<FleetReadinessFilter, number>;
  filter: FleetReadinessFilter;
  onFilter: (filter: FleetReadinessFilter) => void;
}) {
  return (
    <section className="pbk-fleet-readiness" aria-labelledby="fleet-readiness-heading">
      <div className="pbk-fleet-readiness-intro">
        <h2 id="fleet-readiness-heading">Fleet readiness</h2>
        <p>Filter by verified results, confirmed issues, or evidence gaps.</p>
      </div>
      <div
        className="pbk-fleet-readiness-filters"
        role="group"
        aria-label="Filter agents by readiness"
      >
        {FLEET_READINESS_FILTERS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            data-state={id}
            aria-pressed={filter === id}
            aria-controls="fleet-roster"
            onClick={() => onFilter(id)}
          >
            <span>{label}</span>
            <strong>{counts[id]}</strong>
          </button>
        ))}
      </div>
    </section>
  );
}

function AgentFleetCard({
  agent,
  selected,
  bridgeWorker,
  healthProbe,
  localSnnActive,
  transferFeedback,
  lastOutcome,
  onSelect,
}: {
  agent: FleetAgent;
  selected: boolean;
  bridgeWorker?: BridgeSnnWorker;
  healthProbe?: AgentHealthProbe;
  localSnnActive: boolean;
  transferFeedback?: string;
  lastOutcome: string;
  onSelect: () => void;
}) {
  const activityState = getAgentActivityState(agent, bridgeWorker);
  const ready = localSnnActive || Boolean(bridgeWorker?.ready);
  const registryBacked = isRegistryBackedSource(agent.registrySource);
  const readiness = getAgentReadiness(agent, healthProbe);
  return (
    <article className={`pbk-agent-card ${selected ? 'selected' : ''}`.trim()}>
      <button
        type="button"
        className="pbk-agent-card-button"
        aria-label={`Inspect ${agent.name}`}
        aria-pressed={selected}
        aria-controls="fleet-agent-detail"
        onClick={onSelect}
      >
        <span className="pbk-agent-card-head">
          <span className="pbk-agent-avatar-wrap">
            <span
              className={`pbk-agent-avatar ${agent.id === 'rex' ? 'purple' : agent.id === 'max' ? 'amber' : agent.id === 'nurture-agent' ? 'lime' : ''}`.trim()}
            >
              {agent.initial}
            </span>
            <span className={`pbk-agent-status-dot ${activityState}`} />
          </span>
          <span className="pbk-agent-id">
            <span className="name">
              <em>{agent.name}</em>
            </span>
            <span className="role">
              {agent.role} - {agent.version}
            </span>
          </span>
          <span className={`pbk-agent-deploy-pill ${getAgentDeployClass(agent)}`}>
            {registryBacked ? agent.status : 'catalog'}
          </span>
        </span>

        <span className={`pbk-agent-activity ${activityState}`}>
          <strong>{getAgentSummary(agent, lastOutcome, bridgeWorker)}</strong>
          <span>
            {ready ? 'Learning connected' : 'Learning status pending'}
            {agent.metadata.orchestrationRole === 'supervisor' && ' · Coordinates agents'}
          </span>
        </span>

        <span className="pbk-agent-health-strip" data-source={agent.measurementSource}>
          <span className={`pbk-agent-health-state ${readiness.state}`}>
            {readiness.label}
          </span>
        </span>
      </button>
      {transferFeedback && (
        <span className="pbk-agent-transfer-ok">
          <Check size={11} />
          {transferFeedback}
        </span>
      )}
    </article>
  );
}

function AgentDetailPanel({ children, available }: { children: ReactNode; available: boolean }) {
  if (!available) {
    return (
      <section className="pbk-context-strip" role="alert">
        <div>
          <h2>Agent unavailable</h2>
          <p>Choose an agent from the roster to continue. No agent was substituted.</p>
        </div>
      </section>
    );
  }
  return (
    <section id="fleet-agent-detail" className="pbk-agent-detail-panel" aria-label="Selected agent">
      {children}
    </section>
  );
}

function AgentHealthEvidence({
  agent,
  healthProbe,
}: {
  agent: FleetAgent;
  healthProbe?: AgentHealthProbe;
}) {
  const facts = getAgentHealthFacts({ agent, healthProbe });
  const { readiness } = facts;
  return (
    <details className="pbk-fleet-health-evidence">
      <summary>
        Health evidence <ChevronDown size={15} aria-hidden="true" />
      </summary>
      <div
        className={`pbk-agent-capability-strip ${readiness.state}`}
        aria-label={`${agent.name} capability readiness`}
      >
        <span>
          <small>Last success</small>
          <strong title={facts.lastSuccessAt}>{facts.lastSuccessLabel}</strong>
        </span>
        <span>
          <small>Last failure</small>
          <strong title={facts.lastFailureAt}>{facts.lastFailureLabel}</strong>
        </span>
        <span>
          <small>Latency</small>
          <strong>{facts.latencyLabel}</strong>
        </span>
        <span>
          <small>Capability</small>
          <strong>{readiness.label}</strong>
        </span>
      </div>
      <p className="pbk-fleet-next-step">
        <strong>Next step</strong> {readiness.nextStep}
      </p>
      {facts.latencyDetail && <p>Latency: {facts.latencyDetail}</p>}
      {facts.missingTools.length > 0 && (
        <ul aria-label="Missing tools">
          {facts.missingTools.map((tool) => (
            <li key={tool}>{tool}</li>
          ))}
        </ul>
      )}
      {facts.toolReadinessLabel && (
        <p>
          Tool readiness: <strong>{facts.toolReadinessLabel}</strong>
        </p>
      )}
      {facts.readinessDetail && <p>{facts.readinessDetail}</p>}
      {!agent.capability && agent.lastError && <p>{agent.lastError}</p>}
      <p className="pbk-agent-health-source">
        {agent.capability ? agent.measurementSource : 'Measurement evidence unavailable'}
        {agent.capability && agent.measurementGeneratedAt && (
          <span title={agent.measurementGeneratedAt}>
            {' '}
            - Snapshot {formatAgentHealthTimestamp(agent.measurementGeneratedAt)}
          </span>
        )}
      </p>
      <p className="pbk-agent-health-source">
        {healthProbe
          ? healthProbe.healthProbe || healthProbe.source || 'GET /api/agents/health'
          : 'No health check recorded'}
        {healthProbe?.lastSeen &&
          ` · Last seen ${formatAgentHealthTimestamp(healthProbe.lastSeen)}`}
      </p>
    </details>
  );
}

interface SkillTransferModalProps {
  skill: AgentSkill;
  currentAgentId: string;
  agents: FleetAgent[];
  onClose: () => void;
  onTransfer: (targetAgentIds: string[], versioned: boolean) => Promise<void>;
}

function SkillTransferModal({
  skill,
  currentAgentId,
  agents,
  onClose,
  onTransfer,
}: SkillTransferModalProps) {
  const targets = useMemo(
    () => agents.filter((a) => a.id !== currentAgentId),
    [agents, currentAgentId]
  );
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [versioned, setVersioned] = useState(true);
  const [transferring, setTransferring] = useState(false);
  const [confirmingTransfer, setConfirmingTransfer] = useState(false);
  const selectedTargets = useMemo(
    () => agents.filter((agent) => selectedIds.includes(agent.id)),
    [agents, selectedIds]
  );

  const toggle = (id: string) =>
    setSelectedIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));

  const executeTransfer = async () => {
    setConfirmingTransfer(false);
    setTransferring(true);
    await onTransfer(selectedIds, versioned);
    setTransferring(false);
  };

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <div
        className="modal skill-transfer-modal relative"
        role="dialog"
        aria-modal="true"
        aria-label="Transfer skill"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <div>
            <div className="modal-kicker">Skill transfer</div>
            <h3>{skill.name}</h3>
            <p>
              {skill.source} — {skill.confidence}% confidence
            </p>
          </div>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div className="space-y-2">
          {targets.map((agent) => {
            const checked = selectedIds.includes(agent.id);
            return (
              <button
                key={agent.id}
                type="button"
                onClick={() => toggle(agent.id)}
                className={['transfer-agent-row', checked ? 'is-selected' : ''].join(' ')}
              >
                <span className="agent-avatar">{agent.initial}</span>
                <span className="min-w-0 flex-1 text-left">
                  <span className="block text-sm font-semibold text-slate-100">{agent.name}</span>
                  <span className="block text-xs text-slate-500">{agent.role}</span>
                </span>
                <span className="transfer-check" aria-hidden="true">
                  {checked && <Check size={14} />}
                </span>
              </button>
            );
          })}
        </div>

        <label className="mt-4 flex cursor-pointer items-center justify-between gap-3 rounded-2xl border border-sky-500/20 bg-sky-500/10 px-3 py-3 text-sm text-sky-100">
          <span>
            <span className="block font-semibold">Version this skill</span>
            <span className="text-xs text-sky-200/75">
              Keeps rollback path and outcome history separate.
            </span>
          </span>
          <input
            type="checkbox"
            checked={versioned}
            onChange={(e) => setVersioned(e.target.checked)}
            className="h-5 w-5 accent-sky-400"
          />
        </label>

        {skill.transferHistory && skill.transferHistory.length > 0 && (
          <div className="mt-3 rounded-xl border border-slate-800 bg-slate-900 px-3 py-2">
            <div className="mb-1 text-[10px] uppercase tracking-wide text-slate-500">
              Transfer history
            </div>
            {skill.transferHistory.map((h) => (
              <div key={h.at} className="flex items-center gap-2 text-[11px] text-slate-400 py-0.5">
                <span className="text-slate-500">{new Date(h.at).toLocaleDateString()}</span>
                <span>→ {h.toNames.join(', ')}</span>
                {h.versioned && (
                  <span className="rounded bg-sky-500/20 px-1 text-sky-300">versioned</span>
                )}
              </div>
            ))}
          </div>
        )}

        <div className="modal-footer">
          <span className="text-xs text-slate-500">
            {selectedIds.length} target agent{selectedIds.length === 1 ? '' : 's'} selected
          </span>
          <div className="flex gap-2">
            <button type="button" className="btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={!selectedIds.length || transferring}
              title={
                !selectedIds.length
                  ? 'Select at least one target agent to transfer'
                  : transferring
                    ? 'Transfer in progress…'
                    : undefined
              }
              onClick={() => setConfirmingTransfer(true)}
            >
              {transferring ? 'Transferring…' : 'Transfer skill'}
            </button>
          </div>
        </div>

        {confirmingTransfer && (
          <div className="absolute inset-0 z-10 grid place-items-center rounded-[inherit] bg-slate-950/85 p-4 backdrop-blur-sm">
            <div
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="skill-transfer-confirm-title"
              className="w-full max-w-sm rounded-2xl border border-sky-500/20 bg-slate-950 p-4 shadow-2xl"
            >
              <div className="text-[11px] uppercase tracking-[0.16em] text-sky-300">
                Transfer safety check
              </div>
              <h4
                id="skill-transfer-confirm-title"
                className="mt-2 text-base font-semibold text-slate-100"
              >
                Transfer this skill?
              </h4>
              <p className="mt-2 text-sm text-slate-400">
                {skill.name} will be copied to{' '}
                <span className="font-semibold text-slate-200">
                  {selectedTargets.map((agent) => agent.name).join(', ')}
                </span>
                {versioned ? ' as a versioned transfer.' : '.'}
              </p>
              <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setConfirmingTransfer(false)}
                >
                  Cancel
                </button>
                <button type="button" className="btn-primary" onClick={executeTransfer}>
                  Confirm transfer
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function TestSkillPanel({
  skill,
  agentId,
  onClose,
}: {
  skill: AgentSkill;
  agentId: string;
  onClose: () => void;
}) {
  const [scenario, setScenario] = useState('');
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  const runTest = async () => {
    if (!scenario.trim()) return;
    setTesting(true);
    setResult(null);
    try {
      const res = await invokeRuntimeTool<Record<string, unknown>>('pbk_test_skill', {
        skillName: skill.name,
        skillSource: skill.source,
        agentId,
        scenario: scenario.trim(),
      });
      setResult(String(res?.result ?? res?.response ?? res?.output ?? JSON.stringify(res)));
    } catch (error) {
      console.warn('[PBK AgentFleet] skill test failed', {
        skillName: skill.name,
        agentId,
        error: error instanceof Error ? error.message : String(error),
      });
      setResult(
        error instanceof Error
          ? error.message
          : 'Bridge unavailable - cannot run live test right now.'
      );
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="mt-3 rounded-xl border border-slate-700 bg-slate-900/80 p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
          Test against scenario
        </span>
        <button type="button" onClick={onClose} className="text-slate-500 hover:text-slate-300">
          <X size={13} />
        </button>
      </div>
      <textarea
        aria-label="Test scenario"
        className="w-full resize-none rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-slate-200 placeholder-slate-500 focus:border-sky-500/60 focus:outline-none"
        rows={3}
        placeholder={`e.g. "Seller insists property is worth $200k. We're at $120k. They seem frustrated."`}
        value={scenario}
        onChange={(e) => setScenario(e.target.value)}
      />
      <div className="mt-2 flex items-start gap-3">
        <button
          type="button"
          className="btn-primary flex shrink-0 items-center gap-1.5 text-xs"
          disabled={!scenario.trim() || testing}
          onClick={runTest}
        >
          {testing ? <Loader2 size={11} className="animate-spin" /> : null}
          {testing ? 'Testing…' : 'Run test'}
        </button>
        {result && <p className="min-w-0 text-xs text-slate-400 leading-relaxed">{result}</p>}
      </div>
    </div>
  );
}

function ExamplePanel({ skill, agent }: { skill: AgentSkill; agent: FleetAgent }) {
  const relevant = agent.capabilities.slice(0, 6);
  return (
    <div className="mt-3 space-y-3 rounded-xl border border-slate-700 bg-slate-900/80 p-3 text-xs">
      <div>
        <div className="mb-0.5 text-[10px] uppercase tracking-wide text-slate-500">Source</div>
        <p className="text-slate-300">{skill.source}</p>
      </div>
      <div>
        <div className="mb-1 text-[10px] uppercase tracking-wide text-slate-500">
          Agent capabilities
        </div>
        <div className="flex flex-wrap gap-1">
          {relevant.map((cap) => (
            <span
              key={cap}
              className="rounded-md border border-slate-700 bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300"
            >
              {cap.replace(/_/g, ' ')}
            </span>
          ))}
        </div>
      </div>
      <p className="text-[10px] text-slate-600">
        Live outcome examples load when bridge is connected.
      </p>
    </div>
  );
}

function FleetLoadingSkeleton() {
  return (
    <div className="fleet-loading-skeleton grid gap-3 md:grid-cols-2 xl:grid-cols-4">
      {[0, 1, 2, 3].map((item) => (
        <div key={item} className="rounded-2xl border border-slate-800 bg-slate-950 p-4">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-full bg-slate-800" />
            <div className="min-w-0 flex-1">
              <div className="h-4 w-28 rounded-full bg-slate-800" />
              <div className="mt-2 h-3 w-40 rounded-full bg-slate-800" />
            </div>
          </div>
          <div className="mt-4 h-3 w-full rounded-full bg-slate-800" />
          <div className="mt-3 grid grid-cols-2 gap-2">
            <div className="h-12 rounded-xl bg-slate-900" />
            <div className="h-12 rounded-xl bg-slate-900" />
          </div>
        </div>
      ))}
    </div>
  );
}

// ---------- Main component ----------

export function AgentFleet() {
  const location = useLocation();
  const navigate = useNavigate();
  const routeContext = useMemo(() => readFleetRoute(location.search), [location.search]);
  const routeContextRef = useRef(routeContext);
  routeContextRef.current = routeContext;
  const fleetEntry = useMemo(
    () => readFleetReturn(location.state?.fleetEntry, routeContext.leadId),
    [location.state, routeContext.leadId]
  );
  const [leadQuery, setLeadQuery] = useState(fleetEntry?.query || '');
  const [leadsLoading, setLeadsLoading] = useState(true);
  const contextHeadingRef = useRef<HTMLHeadingElement>(null);
  const workspaceLinkRef = useRef<HTMLAnchorElement>(null);
  const restoredContextKey = useRef('');
  const [agents, setAgents] = useState<FleetAgent[]>(buildFleetAgents);
  const [agentsLoading, setAgentsLoading] = useState(true);
  const [bridgeConnected, setBridgeConnected] = useState<boolean | null>(null);
  const [measurementWarning, setMeasurementWarning] = useState('');
  const [readinessFilter, setReadinessFilter] = useState<FleetReadinessFilter>('all');
  const [activeAgentId, setActiveAgentId] = useState(
    routeContext.explicitAgent ? routeContext.agentId || 'unresolved' : 'ava'
  );
  const [selectedSkill, setSelectedSkill] = useState<AgentSkill | null>(null);
  const [expandedExample, setExpandedExample] = useState<string | null>(null);
  const [testingSkill, setTestingSkill] = useState<string | null>(null);
  const [snnStatus, setSnnStatus] = useState<{ ava: boolean; rex: boolean }>({
    ava: false,
    rex: false,
  });
  const [bridgeSnnWorkers, setBridgeSnnWorkers] = useState<BridgeSnnWorker[]>([]);
  const [agentHealthProbes, setAgentHealthProbes] = useState<AgentHealthProbe[]>([]);
  const [agentRegistrySource, setAgentRegistrySource] = useState('local fallback');
  const [leadOptions, setLeadOptions] = useState<RuntimeLeadOption[]>([]);
  const [leadContextSource, setLeadContextSource] = useState('pending full roster');
  const [rosterRefresh, setRosterRefresh] = useState(0);
  const [rosterError, setRosterError] = useState('');
  const confirmedRosterRef = useRef(false);
  const [runtimeCalls, setRuntimeCalls] = useState<RuntimeCallRecord[]>([]);
  const [selectedLeadId, setSelectedLeadId] = useState(routeContext.leadId);
  const [dealPreview, setDealPreview] = useState<AgentDealPreview | null>(null);
  const [qaAudits, setQaAudits] = useState<QaAuditRecord[]>([]);
  const [qaAuditStatus, setQaAuditStatus] = useState('No QA proof loaded yet');
  const [qaAuditLoading, setQaAuditLoading] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [callActionPending, setCallActionPending] = useState(false);
  const [callRequestFeedback, setCallRequestFeedback] = useState<
    Record<string, 'queued' | 'unconfirmed'>
  >({});
  const [deployActionPending, setDeployActionPending] = useState(false);
  const [deployStatus, setDeployStatus] = useState('');
  const [transferStatus, setTransferStatus] = useState('');
  const [transferFeedbackByAgentId, setTransferFeedbackByAgentId] = useState<
    Record<string, string>
  >({});
  const [pendingTransferCount, setPendingTransferCount] = useState(0);
  const detailHeadingRef = useRef<HTMLHeadingElement>(null);
  const pendingTransferQueueRef = useRef<PendingTransfer[]>([]);
  const previewRequestIdRef = useRef(0);
  const transferFeedbackTimersRef = useRef<number[]>([]);
  const syncPendingTransferCount = useCallback(() => {
    setPendingTransferCount(pendingTransferQueueRef.current.length);
  }, []);

  useEffect(() => {
    if (routeContext.explicitLead) setSelectedLeadId(routeContext.leadId);
    setActiveAgentId(routeContext.explicitAgent ? routeContext.agentId || 'unresolved' : 'ava');
  }, [routeContext]);

  useEffect(() => {
    if (agentsLoading || leadsLoading || restoredContextKey.current === location.key) return;
    restoredContextKey.current = location.key;
    if (location.state?.fleetSelection === true) return;
    if (fleetEntry?.restoreFocus) setLeadQuery(fleetEntry.query);
    const frame = window.requestAnimationFrame(() => {
      if (fleetEntry?.restoreFocus) {
        const scroller = contextHeadingRef.current?.closest<HTMLElement>('.pbk-shell-content');
        if (scroller) scroller.scrollTo(0, fleetEntry.scrollY);
        else window.scrollTo(0, fleetEntry.scrollY);
        (workspaceLinkRef.current || contextHeadingRef.current)?.focus({ preventScroll: true });
      } else {
        contextHeadingRef.current?.focus({ preventScroll: true });
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [agentsLoading, leadsLoading, location.key, location.state, fleetEntry]);

  useEffect(() => {
    setSnnStatus(getSnnWorkerStatus());
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLeadsLoading(true);
    setRosterError('');
    Promise.allSettled([
      fetchAgentSnnStatusRequest(),
      fetchLeadsRequest(),
      fetchRuntimeState(),
    ]).then(([snnResult, rosterResult, stateResult]) => {
      if (cancelled) return;
      if (snnResult.status === 'fulfilled') {
        setBridgeSnnWorkers(
          Array.isArray(snnResult.value.workers)
            ? (snnResult.value.workers as BridgeSnnWorker[])
            : []
        );
      } else {
        console.warn('[PBK AgentFleet] SNN worker status unavailable', snnResult.reason);
      }
      const snapshotLeads =
        stateResult.status === 'fulfilled' && Array.isArray(stateResult.value.leadImports)
          ? (stateResult.value.leadImports as RuntimeLeadOption[])
          : [];
      if (rosterResult.status === 'fulfilled') {
        confirmedRosterRef.current = true;
        const fullRoster = Array.isArray(rosterResult.value)
          ? (rosterResult.value as RuntimeLeadOption[])
          : [];
        setLeadOptions(fullRoster.filter((lead) => getLeadOptionId(lead)));
        setLeadContextSource('GET /api/leads full roster');
        setSelectedLeadId(
          (current) =>
            current ||
            (routeContextRef.current.explicitLead
              ? routeContextRef.current.leadId
              : getLeadOptionId(fullRoster.find((lead) => getLeadOptionId(lead)) || {}))
        );
      } else {
        console.warn('[PBK AgentFleet] full lead roster unavailable', rosterResult.reason);
        setRosterError('Lead roster refresh is unavailable.');
        if (confirmedRosterRef.current) {
          setLeadContextSource('Saved full roster (refresh unavailable)');
        } else {
          setLeadOptions(snapshotLeads.filter((lead) => getLeadOptionId(lead)));
          setLeadContextSource('Snapshot fallback (incomplete)');
        }
        setSelectedLeadId(
          (current) =>
            current ||
            (routeContextRef.current.explicitLead
              ? routeContextRef.current.leadId
              : getLeadOptionId(snapshotLeads.find((lead) => getLeadOptionId(lead)) || {}))
        );
      }
      if (stateResult.status === 'fulfilled') {
        const calls = Array.isArray(stateResult.value.calls)
          ? (stateResult.value.calls as RuntimeCallRecord[])
          : [];
        setRuntimeCalls(calls);
      } else {
        console.warn('[PBK AgentFleet] runtime calls unavailable', stateResult.reason);
        setRuntimeCalls([]);
      }
      setLeadsLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [rosterRefresh]);

  useEffect(() => {
    let cancelled = false;
    setAgentsLoading(true);
    Promise.allSettled([
      fetchRuntimeToolingStatus(),
      fetchAgentHealthRequest(),
      fetchAgentRegistryRequest(),
      fetchAgentMeasurementRequest(),
    ])
      .then(([toolingResult, healthResult, registryResult, measurementResult]) => {
        if (cancelled) return;
        let bridgeAgents: Array<Record<string, unknown>> = [];
        let registryAgents: FleetAgent[] = [];
        const selectedMeasurement = selectAgentMeasurement(measurementResult, healthResult);
        setMeasurementWarning(selectedMeasurement.warning);
        if (measurementResult.status === 'rejected') {
          console.warn('[PBK AgentFleet] agent measurement unavailable', measurementResult.reason);
        }
        if (toolingResult.status === 'fulfilled') {
          const raw = toolingResult.value as Record<string, unknown>;
          bridgeAgents = Array.isArray(raw.agents)
            ? (raw.agents as Array<Record<string, unknown>>)
            : [];
        } else {
          console.warn('[PBK AgentFleet] tooling status unavailable', toolingResult.reason);
        }
        if (healthResult.status === 'fulfilled') {
          setAgentHealthProbes(
            Array.isArray(healthResult.value.agents) ? healthResult.value.agents : []
          );
        } else {
          console.warn('[PBK AgentFleet] agent health unavailable', healthResult.reason);
          setAgentHealthProbes([]);
        }
        if (registryResult.status === 'fulfilled') {
          registryAgents = normalizeRegistryAgents(registryResult.value);
          setAgentRegistrySource(
            registryAgents.length ? 'bridge registry' : 'bridge registry empty'
          );
        } else {
          console.warn('[PBK AgentFleet] agent registry unavailable', registryResult.reason);
          setAgentRegistrySource('local fallback');
        }
        if (
          toolingResult.status === 'fulfilled' ||
          healthResult.status === 'fulfilled' ||
          registryResult.status === 'fulfilled' ||
          measurementResult.status === 'fulfilled'
        ) {
          setAgents((prev) => {
            const baseAgents = registryAgents.length
              ? registryAgents
              : prev.length
                ? prev
                : buildFleetAgents();
            const merged = mergeAgentMeasurements(
              mergeAgentStatuses(baseAgents, bridgeAgents),
              selectedMeasurement.measurement,
              selectedMeasurement.source
            );
            flushTransferQueue(pendingTransferQueueRef.current, merged)
              .catch((error) => {
                console.warn('[PBK AgentFleet] queued skill transfer flush failed', error);
                if (!cancelled) {
                  showUiToast({
                    tone: 'warning',
                    title: 'Transfer retry failed',
                    desc:
                      error instanceof Error
                        ? error.message
                        : 'Queued skill transfer could not reach the bridge.',
                  });
                }
              })
              .finally(() => {
                if (!cancelled) syncPendingTransferCount();
              });
            return merged;
          });
          setBridgeConnected(true);
        } else {
          setAgents((prev) => mergeAgentMeasurements(prev));
          setBridgeConnected(false);
          setPreviewError(
            toolingResult.reason instanceof Error
              ? toolingResult.reason.message
              : 'Agent registry could not reach the bridge.'
          );
          showUiToast({
            tone: 'warning',
            title: 'Bridge offline',
            desc: 'Agent Fleet showing cached registry data. Skill transfers will queue.',
          });
        }
      })
      .finally(() => {
        if (!cancelled) setAgentsLoading(false);
      });
    return () => {
      cancelled = true;
      pendingTransferQueueRef.current = [];
      transferFeedbackTimersRef.current.forEach((timer) => window.clearTimeout(timer));
      transferFeedbackTimersRef.current = [];
    };
  }, [syncPendingTransferCount]);

  const activeAgent = useMemo(
    () => agents.find((a) => a.id === activeAgentId) ?? agents[0],
    [activeAgentId, agents]
  );
  const rosterByReadiness = useMemo(() => {
    const groups: Record<FleetReadiness, FleetAgent[]> = { ready: [], degraded: [], local: [] };
    for (const agent of agents) {
      const probe = getHealthProbeForAgent(agentHealthProbes, agent);
      groups[getAgentReadiness(agent, probe).state].push(agent);
    }
    return groups;
  }, [agents, agentHealthProbes]);
  const visibleAgents = readinessFilter === 'all' ? agents : rosterByReadiness[readinessFilter];

  useEffect(() => {
    if (!pendingTransferCount) return;
    let cancelled = false;
    const retryQueuedTransfers = () => {
      if (cancelled || !pendingTransferQueueRef.current.length) return;
      flushTransferQueue(pendingTransferQueueRef.current, agents)
        .catch((error) => {
          console.warn('[PBK AgentFleet] queued skill transfer retry loop failed', error);
        })
        .finally(() => {
          if (!cancelled) syncPendingTransferCount();
        });
    };
    const firstRetry = window.setTimeout(retryQueuedTransfers, 5000);
    const retryInterval = window.setInterval(retryQueuedTransfers, 30000);
    return () => {
      cancelled = true;
      window.clearTimeout(firstRetry);
      window.clearInterval(retryInterval);
    };
  }, [agents, pendingTransferCount, syncPendingTransferCount]);

  const lastCallOutcomeByAgentId = useMemo(() => {
    const ordered = [...runtimeCalls].sort(
      (left, right) => getCallTimestamp(right) - getCallTimestamp(left)
    );
    return agents.reduce<Record<string, string>>((summary, agent) => {
      const match = ordered.find((call) => {
        const agentKey = getCallAgentId(call);
        return agentKey === agent.id || agentKey === agent.name.toLowerCase();
      });
      summary[agent.id] = match ? getCallOutcomeSummary(match) : 'No call outcome yet';
      return summary;
    }, {});
  }, [agents, runtimeCalls]);
  const selectedLead = useMemo(
    () =>
      routeContext.invalid
        ? null
        : leadOptions.find((lead) => getLeadOptionId(lead) === selectedLeadId) || null,
    [leadOptions, selectedLeadId, routeContext.invalid]
  );
  const selectedLeadCanonicalId = selectedLead ? getLeadOptionId(selectedLead) : '';
  const agentSelectionResolved = agents.some((agent) => agent.id === activeAgentId);
  const matchingLeads = useMemo(() => {
    const query = leadQuery.trim().toLowerCase();
    return leadOptions.filter(
      (lead) =>
        !query ||
        `${getLeadOptionLabel(lead)} ${getLeadOptionId(lead)}`.toLowerCase().includes(query)
    );
  }, [leadOptions, leadQuery]);
  const visibleLeadOptions =
    selectedLead && !matchingLeads.includes(selectedLead)
      ? [selectedLead, ...matchingLeads]
      : matchingLeads;
  const workspaceReturn =
    selectedLeadCanonicalId && agentSelectionResolved
      ? readFleetReturn(
          {
            leadId: selectedLeadCanonicalId,
            agentId: activeAgentId,
            query: leadQuery,
            scrollY: 0,
            workspaceEntry: fleetEntry?.workspaceEntry || false,
            restoreFocus: true,
            leadReturn: fleetEntry?.leadReturn || null,
          },
          selectedLeadCanonicalId
        )
      : null;
  const outerBackLabel = fleetEntry?.leadReturn
    ? fleetEntry.leadReturn.path === '/leads'
      ? 'leads'
      : 'today'
    : fleetEntry?.workspaceEntry
      ? 'workspace'
      : 'leads';
  const returnFromFleet = () => {
    if (fleetEntry?.leadReturn) {
      const queue = fleetEntry.leadReturn;
      navigate(queue.path + queue.search, { state: { queueReturn: queue } });
    } else if (fleetEntry?.workspaceEntry && selectedLeadCanonicalId) {
      navigate(`/leads/${encodeURIComponent(selectedLeadCanonicalId)}`, {
        state: { focusAgentLink: true },
      });
    } else navigate('/leads');
  };
  const selectFleetLead = (leadId: string) => {
    previewRequestIdRef.current += 1;
    setDealPreview(null);
    setPreviewLoading(false);
    setPreviewError('');
    setSelectedLeadId(leadId);
    navigate(fleetHref(leadId, activeAgentId), { replace: true, state: { fleetSelection: true } });
  };
  const selectFleetAgent = (agentId: string) => {
    previewRequestIdRef.current += 1;
    setDealPreview(null);
    setPreviewLoading(false);
    setPreviewError('');
    setActiveAgentId(agentId);
    const params = new URLSearchParams(location.search);
    params.set('agent', agentId);
    if (selectedLeadCanonicalId) params.set('leadId', selectedLeadCanonicalId);
    navigate(`/fleet?${params}`, {
      replace: true,
      state: {
        fleetSelection: true,
        ...(fleetEntry ? { fleetEntry: { ...fleetEntry, agentId } } : {}),
      },
    });
    window.requestAnimationFrame(() => detailHeadingRef.current?.focus());
  };
  const activeBridgeWorker = getBridgeSnnWorkerForAgent(bridgeSnnWorkers, activeAgent.id);
  const activeHealthProbe = getHealthProbeForAgent(agentHealthProbes, activeAgent);
  const activeLocalSnn =
    (activeAgent.id === 'ava' && snnStatus.ava) || (activeAgent.id === 'rex' && snnStatus.rex);
  const activeActivityState = getAgentActivityState(activeAgent, activeBridgeWorker);
  const activeAgentCanCall = isCallingCapableAgent(activeAgent);
  const callRequestKey = JSON.stringify([activeAgent.id, selectedLeadCanonicalId]);
  const callFeedback = callRequestFeedback[callRequestKey];
  const latestQaAudit = qaAudits[0] || null;

  useEffect(() => {
    previewRequestIdRef.current += 1;
    setDealPreview(null);
    setPreviewLoading(false);
    setPreviewError('');
  }, [activeAgentId, selectedLeadId]);

  useEffect(() => {
    setSelectedSkill(null);
  }, [activeAgentId]);

  useEffect(() => {
    let cancelled = false;
    if (!selectedLeadCanonicalId) {
      setQaAudits([]);
      setQaAuditStatus(
        selectedLead
          ? 'Sync this lead to the bridge before QA proof can load'
          : 'Select a lead to load QA proof'
      );
      return () => {
        cancelled = true;
      };
    }
    setQaAuditLoading(true);
    fetchLatestQaAuditRequest({ leadId: selectedLeadCanonicalId, limit: 5 })
      .then((response) => {
        if (cancelled) return;
        const audits = Array.isArray(response.audits) ? response.audits : [];
        setQaAudits(audits);
        setQaAuditStatus(
          audits.length
            ? `${response.source || 'qa'} - ${audits.length} recent proof item${audits.length === 1 ? '' : 's'}`
            : response.warning || 'No QA proof yet for this lead'
        );
      })
      .catch((error) => {
        if (cancelled) return;
        console.warn('[PBK AgentFleet] QA audit status unavailable', error);
        setQaAudits([]);
        setQaAuditStatus(
          error instanceof Error ? error.message : 'QA audit status could not reach the bridge.'
        );
      })
      .finally(() => {
        if (!cancelled) setQaAuditLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedLead, selectedLeadCanonicalId]);

  const handlePreviewAgentDealContext = async () => {
    if (!selectedLead) {
      showUiToast({
        tone: 'warning',
        title: 'Select a lead',
        desc: 'Choose a live lead before previewing agent behavior.',
      });
      return;
    }
    if (!selectedLeadCanonicalId) {
      showUiToast({
        tone: 'warning',
        title: 'Lead sync required',
        desc: 'Preview needs a bridge lead id. Create or sync this lead before agent QA proof is recorded.',
      });
      return;
    }
    const requestId = ++previewRequestIdRef.current;
    setPreviewLoading(true);
    setPreviewError('');
    try {
      const result = await invokeRuntimeTool<AgentDealPreview>('previewAgentDealContext', {
        agentId: activeAgent.id,
        agentName: activeAgent.name,
        leadId: selectedLeadCanonicalId,
        leadName: selectedLead.leadName || selectedLead.name || selectedLead.seller?.name || '',
        address: selectedLead.address || selectedLead.property?.address || '',
        phone: selectedLead.phone || selectedLead.seller?.phone || '',
        email: selectedLead.email || selectedLead.seller?.email || '',
        selectedPath: selectedLead.selectedPath || selectedLead.selected_path || '',
      });
      if (requestId !== previewRequestIdRef.current) return;
      setDealPreview(result);
      if (result.qaAudit?.record) {
        setQaAudits((current) =>
          [
            {
              id: result.qaAudit?.id,
              toolName: 'previewAgentDealContext',
              passed: result.qaAudit?.record?.passed,
              skipped: false,
              reason: result.qaAudit?.record?.reason,
              validator: result.qaAudit?.record?.validator,
              source: result.qaAudit?.source,
              createdAt: result.qaAudit?.record?.createdAt,
            },
            ...current.filter((item) => item.id !== result.qaAudit?.id),
          ].slice(0, 5)
        );
        setQaAuditStatus(result.qaAudit.source || 'QA preview recorded');
      }
    } catch (error) {
      if (requestId !== previewRequestIdRef.current) return;
      console.warn('[PBK AgentFleet] deal context preview failed', error);
      setPreviewError(
        error instanceof Error
          ? error.message
          : 'Agent deal context preview could not reach the bridge.'
      );
    } finally {
      if (requestId === previewRequestIdRef.current) setPreviewLoading(false);
    }
  };

  const handleCallSelectedLead = async () => {
    if (!selectedLead) {
      showUiToast({
        tone: 'warning',
        title: 'Select a lead',
        desc: 'Choose a live lead before requesting a call.',
      });
      return;
    }
    if (!selectedLeadCanonicalId) {
      showUiToast({
        tone: 'warning',
        title: 'Lead sync required',
        desc: 'Create or sync this lead before requesting a Telnyx call.',
      });
      return;
    }
    if (!activeAgentCanCall) {
      showUiToast({
        tone: 'warning',
        title: 'Call lane unavailable',
        desc: `${activeAgent.name} is a ${activeAgent.role.toLowerCase()} agent. Use Ava, Max, or Nurture Agent for Telnyx calls.`,
      });
      return;
    }
    const phone = getLeadOptionPhone(selectedLead);
    if (normalizePhone(phone).length < 10) {
      showUiToast({
        tone: 'error',
        title: 'Call blocked',
        desc: `${getLeadOptionName(selectedLead)} needs a valid phone number before Telnyx can dial.`,
      });
      return;
    }
    setCallActionPending(true);
    const updateFeedback = (feedback: 'queued' | 'unconfirmed') =>
      setCallRequestFeedback((current) => ({ ...current, [callRequestKey]: feedback }));
    try {
      const response = await startLeadCallRequest({
        leadId: selectedLeadCanonicalId,
        leadName: getLeadOptionName(selectedLead),
        phone,
        email: selectedLead.email || selectedLead.seller?.email || '',
        address: getLeadOptionAddress(selectedLead),
        agentId: activeAgent.id,
        agentName: activeAgent.name,
        source: 'agent_fleet_approval',
        forceApproval: true,
        requestApproval: true,
      });
      const queued = [response.result, response.outcome, response.status].some((value) =>
        ['queued_for_approval', 'approval_required'].includes(String(value || '').toLowerCase())
      );
      updateFeedback(queued ? 'queued' : 'unconfirmed');
    } catch (error) {
      updateFeedback('unconfirmed');
      showUiToast({
        tone: 'error',
        title: 'Call request failed',
        desc:
          error instanceof Error ? error.message : 'The bridge did not accept the call request.',
        critical: true,
      });
    } finally {
      setCallActionPending(false);
    }
  };

  const handleDeployAgent = async () => {
    setDeployActionPending(true);
    setDeployStatus(`Requesting approval to deploy ${activeAgent.name}...`);
    try {
      const response = await deployAgentRequest({
        agentId: activeAgent.id,
        name: `${activeAgent.name} remote worker`,
        role: activeAgent.role,
        version: activeAgent.version,
        endpoint: activeAgent.registryEndpoint || '',
        capabilities: activeAgent.capabilities,
        metadata: {
          ...activeAgent.metadata,
          sourceRegistry: activeAgent.registrySource || agentRegistrySource,
        },
        rationale: `Agent Fleet requested an approval-gated deployment path for ${activeAgent.name}.`,
        actor: 'Agent Fleet UI',
        requestApproval: true,
      });
      const approvalId = String(
        response.approvalId || response.approval_id || response.id || response.result || ''
      );
      setDeployStatus(
        approvalId
          ? `Deployment approval queued for ${activeAgent.name}.`
          : `Deployment request accepted for ${activeAgent.name}.`
      );
      showUiToast({
        tone: 'info',
        title: 'Deployment approval queued',
        desc: `${activeAgent.name} deployment was handed to Rex for approval gating.`,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'The bridge did not accept the deploy request.';
      setDeployStatus(`Deploy request failed: ${message}`);
      showUiToast({
        tone: 'error',
        title: 'Deploy request failed',
        desc: message,
        critical: true,
      });
    } finally {
      setDeployActionPending(false);
    }
  };

  const handleTransfer = async (targetAgentIds: string[], versioned: boolean) => {
    if (!selectedSkill) return;
    setTransferStatus('Confirming skill transfer with bridge...');
    const targetNames = agents
      .filter((a) => targetAgentIds.includes(a.id))
      .map((a) => a.name)
      .join(', ');

    const transferPayload = {
      skillName: selectedSkill.name,
      skillSource: selectedSkill.source,
      fromAgentId: activeAgentId,
      toAgentIds: targetAgentIds,
      versioned,
      requestedBy: 'AgentFleet UI',
    };

    try {
      const result = await invokeRuntimeTool('pbk_transfer_agent_skill', transferPayload);
      assertBridgeTransferApplied(result, selectedSkill.name);
      // Record transfer in local skill history
      setAgents((prev) =>
        prev.map((agent) => {
          if (agent.id !== activeAgentId) return agent;
          return {
            ...agent,
            skills: agent.skills.map((s) => {
              if (s.name !== selectedSkill.name) return s;
              const history = s.transferHistory ?? [];
              return {
                ...s,
                transferHistory: [
                  ...history,
                  { toNames: targetNames.split(', '), at: new Date().toISOString(), versioned },
                ],
              };
            }),
          };
        })
      );
      showUiToast({
        tone: 'success',
        title: 'Skill transferred',
        desc: `'${selectedSkill.name}' copied to ${targetNames}${versioned ? ' (versioned)' : ''}`,
      });
      setTransferFeedbackByAgentId((current) => {
        const next = { ...current };
        for (const agentId of targetAgentIds) next[agentId] = 'Transferred';
        return next;
      });
      const timer = window.setTimeout(() => {
        setTransferFeedbackByAgentId((current) => {
          const next = { ...current };
          for (const agentId of targetAgentIds) delete next[agentId];
          return next;
        });
      }, 5000);
      transferFeedbackTimersRef.current.push(timer);
      setTransferStatus(`Bridge confirmed '${selectedSkill.name}' was applied to ${targetNames}.`);
    } catch (error) {
      // Queue for retry on next bridge reconnect
      pendingTransferQueueRef.current.push({
        ...transferPayload,
        queuedAt: new Date().toISOString(),
        retries: 0,
      });
      syncPendingTransferCount();
      const message =
        error instanceof Error ? error.message : 'Bridge did not confirm the skill transfer.';
      setTransferStatus(`${message} Queued retry for ${targetNames}.`);
      showUiToast({
        tone: 'error',
        title: 'Transfer queued',
        desc: `Bridge unavailable — '${selectedSkill.name}' queued for ${targetNames}. Will retry on reconnect.`,
      });
    }
    setSelectedSkill(null);
  };

  return (
    <div className="pbk-fleet-surface min-h-full text-slate-100">
      <main className="mx-auto flex w-full max-w-screen-2xl flex-col gap-4 px-4 py-5 pb-8">
        <AgentFleetHero
          agents={agents}
          bridgeConnected={bridgeConnected}
          agentRegistrySource={agentRegistrySource}
          pendingTransferCount={pendingTransferCount}
          leadCount={leadOptions.length}
          leadContextSource={leadContextSource}
          callCount={runtimeCalls.length}
        />
        <section className="pbk-context-strip" aria-label="Fleet lead context">
          <div className="pbk-context-identity">
            <span className="pbk-kicker">Lead context</span>
            <h2 ref={contextHeadingRef} tabIndex={-1}>
              {leadsLoading
                ? 'Loading leads'
                : selectedLead
                  ? getLeadOptionName(selectedLead)
                  : 'Lead unavailable'}
            </h2>
            <code>
              {selectedLeadCanonicalId ||
                (routeContext.explicitLead ? 'Requested lead is not resolved' : 'Select a lead')}
            </code>
            <p>
              {leadContextSource} · {leadOptions.length} loaded
            </p>
            {rosterError && <p role="alert">{rosterError}</p>}
          </div>
          <button
            type="button"
            className="btn-secondary"
            disabled={leadsLoading}
            onClick={() => setRosterRefresh((value) => value + 1)}
          >
            <RefreshCw size={15} aria-hidden="true" />
            {rosterError ? 'Retry lead roster' : 'Refresh lead roster'}
          </button>
          <button type="button" className="btn-secondary" onClick={returnFromFleet}>
            <ArrowLeft size={15} aria-hidden="true" /> Back to {outerBackLabel}
          </button>
        </section>
        {!leadsLoading && !selectedLead && (
          <p role="status">
            The requested lead is unavailable. Choose a lead explicitly; no other seller has been
            substituted.
          </p>
        )}
        {measurementWarning && (
          <div role="alert" className="flex items-start gap-2 text-sm text-amber-300">
            <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>{measurementWarning}</span>
          </div>
        )}
        {transferStatus && <div className="pbk-fleet-transfer-status">{transferStatus}</div>}

        {!agentsLoading && (
          <FleetReadinessOverview
            counts={{
              all: agents.length,
              ready: rosterByReadiness.ready.length,
              degraded: rosterByReadiness.degraded.length,
              local: rosterByReadiness.local.length,
            }}
            filter={readinessFilter}
            onFilter={setReadinessFilter}
          />
        )}

        {agentsLoading ? (
          <FleetLoadingSkeleton />
        ) : (
          <div className="pbk-fleet-layout">
            <section id="fleet-roster" className="pbk-agent-grid" aria-label="Agent roster">
              {visibleAgents.length === 0 && <p role="status">No agents match this readiness filter.</p>}
              {visibleAgents.map((agent) => {
                const bridgeWorker = getBridgeSnnWorkerForAgent(bridgeSnnWorkers, agent.id);
                const localSnnActive =
                  (agent.id === 'ava' && snnStatus.ava) || (agent.id === 'rex' && snnStatus.rex);
                return (
                  <AgentFleetCard
                    key={agent.id}
                    agent={agent}
                    selected={activeAgentId === agent.id}
                    bridgeWorker={bridgeWorker}
                    healthProbe={getHealthProbeForAgent(agentHealthProbes, agent)}
                    localSnnActive={localSnnActive}
                    transferFeedback={transferFeedbackByAgentId[agent.id]}
                    lastOutcome={lastCallOutcomeByAgentId[agent.id] || 'No call outcome yet'}
                    onSelect={() => {
                      selectFleetAgent(agent.id);
                    }}
                  />
                );
              })}
            </section>
            {/* Detail panel */}
            <AgentDetailPanel available={agentSelectionResolved}>
              <div className="pbk-dp-head">
                <a className="pbk-fleet-back-link" href="#fleet-roster">
                  <ArrowLeft size={15} aria-hidden="true" />
                  Agent roster
                </a>
                <div className="pbk-dp-head-row">
                  <div className="pbk-dp-avatar-wrap">
                    <div className="pbk-dp-avatar">{activeAgent.initial}</div>
                    <div className={`pbk-dp-status-dot ${activeActivityState}`} />
                  </div>
                  <div className="pbk-dp-id min-w-0">
                    <h2 className="name" tabIndex={-1} ref={detailHeadingRef}>
                      {activeAgent.name}
                    </h2>
                    <div className="meta">
                      {activeAgent.role} - {activeAgent.version}
                    </div>
                  </div>
                  <div className="pbk-dp-flags">
                    <span>
                      {isRegistryBackedSource(activeAgent.registrySource)
                        ? activeAgent.status
                        : 'Catalog'}
                    </span>
                    {(activeLocalSnn || activeBridgeWorker?.ready) && (
                      <span>Learning connected</span>
                    )}
                  </div>
                </div>
                <p className="mt-2 text-xs text-slate-500 leading-relaxed">
                  {activeAgent.description}
                </p>
                <div className="pbk-dp-context-badges">
                  {activeAgent.metadata.approvalGated && <span>Actions require approval</span>}
                  {activeAgent.metadata.suggestOnly && <span>Suggestions only</span>}
                  {activeAgent.metadata.orchestrationRole === 'supervisor' && <span>Coordinates agents</span>}
                </div>
              </div>

              <AgentHealthEvidence
                key={activeAgent.id}
                agent={activeAgent}
                healthProbe={activeHealthProbe}
              />

              {/* Capabilities bar */}
              <div className="pbk-dp-context-badges border-b border-slate-800 px-4 py-3">
                {activeAgent.capabilities.map((cap) => (
                  <span
                    key={cap}
                    className="rounded-lg border border-slate-700/60 bg-slate-900 px-2 py-0.5 text-[10px] text-slate-400"
                  >
                    {cap.replace(/_/g, ' ')}
                  </span>
                ))}
              </div>

              <section
                className="border-b border-slate-800 px-4 py-4"
                aria-labelledby="fleet-deal-workflow"
              >
                <h3 id="fleet-deal-workflow" className="pbk-fleet-preview-title">
                  Deal context preview
                </h3>
                <ol className="pbk-fleet-workflow">
                  <li>
                    <h4>Select a lead</h4>
                    <label className="pbk-fleet-context-search">
                      Search leads
                      <input
                        type="search"
                        aria-label="Search fleet leads"
                        maxLength={4000}
                        value={leadQuery}
                        onChange={(event) => setLeadQuery(event.target.value)}
                        placeholder="Name, property address, or lead ID"
                      />
                    </label>
                    <p className="pbk-fleet-match-count" role="status">
                      {matchingLeads.length} matching leads · {leadOptions.length} loaded
                      {selectedLead && !matchingLeads.includes(selectedLead)
                        ? ' · Selection retained'
                        : ''}
                    </p>
                    <div className="pbk-fleet-lead-picker">
                      <select
                        aria-label="Lead for deal context preview"
                        value={selectedLeadCanonicalId}
                        onChange={(event) => selectFleetLead(event.target.value)}
                      >
                        {!selectedLeadCanonicalId && (
                          <option value="" disabled>
                            Select a lead
                          </option>
                        )}
                        {visibleLeadOptions.length ? (
                          visibleLeadOptions.map((lead) => (
                            <option key={getLeadOptionKey(lead)} value={getLeadOptionKey(lead)}>
                              {getLeadOptionLabel(lead)} · {getLeadOptionId(lead)}
                            </option>
                          ))
                        ) : (
                          <option value="" disabled>
                            {leadsLoading ? 'Loading leads' : 'No matching leads'}
                          </option>
                        )}
                      </select>
                      <ChevronDown size={15} aria-hidden="true" />
                    </div>
                    {!selectedLeadCanonicalId && (
                      <p className="pbk-fleet-workflow-hint">
                        {leadsLoading
                          ? 'Loading leads for this workspace.'
                          : leadOptions.length
                            ? 'Choose a CRM lead to enable the deal preview and lead-specific chat.'
                            : 'No CRM leads are loaded. Check Leads for the record you want to review.'}
                      </p>
                    )}
                  </li>
                  <li>
                    <h4>Review the deal</h4>
                    <p className="pbk-fleet-workflow-hint">
                      {selectedLeadCanonicalId
                        ? 'The preview is read-only. Ava Chat opens with this lead selected.'
                        : 'Select a lead for a read-only preview. General Ava Chat opens without a lead.'}
                    </p>
                    <div className="pbk-fleet-workflow-actions">
                      <button
                        type="button"
                        className="btn-primary flex min-h-10 items-center justify-center gap-2"
                        disabled={!selectedLead || !selectedLeadCanonicalId || previewLoading}
                        onClick={handlePreviewAgentDealContext}
                      >
                        {previewLoading ? <Loader2 size={14} className="animate-spin" /> : null}
                        {previewLoading ? 'Previewing...' : `Preview ${activeAgent.name}`}
                      </button>
                      {workspaceReturn && (
                        <Link
                          ref={workspaceLinkRef}
                          className="pbk-fleet-ava-link pbk-fleet-workspace-link"
                          to={`/leads/${encodeURIComponent(selectedLeadCanonicalId)}`}
                          onClick={(event) => {
                            if (
                              event.button !== 0 ||
                              event.metaKey ||
                              event.ctrlKey ||
                              event.shiftKey ||
                              event.altKey
                            )
                              return;
                            event.preventDefault();
                            const context = {
                              ...workspaceReturn,
                              scrollY:
                                event.currentTarget.closest<HTMLElement>('.pbk-shell-content')
                                  ?.scrollTop ?? window.scrollY,
                            };
                            navigate(fleetHref(selectedLeadCanonicalId, activeAgentId), {
                              replace: true,
                              state: { fleetEntry: context },
                            });
                            navigate(`/leads/${encodeURIComponent(selectedLeadCanonicalId)}`, {
                              state: { fleetReturn: context },
                            });
                          }}
                        >
                          <ArrowLeft size={15} aria-hidden="true" /> Open lead workspace
                        </Link>
                      )}
                      <Link
                        className="pbk-fleet-ava-link"
                        to={
                          selectedLeadCanonicalId
                            ? `/ava-chat?leadId=${encodeURIComponent(selectedLeadCanonicalId)}`
                            : '/ava-chat'
                        }
                      >
                        <MessageSquare size={15} aria-hidden="true" />
                        {selectedLeadCanonicalId ? 'Open Ava Chat' : 'Open general Ava Chat'}
                      </Link>
                    </div>
                    {previewError && (
                      <div className="mt-4 flex flex-col gap-3 rounded-2xl border border-rose-400/30 bg-rose-500/10 p-4 text-sm text-rose-100 sm:flex-row sm:items-start sm:justify-between">
                        <div className="flex min-w-0 gap-2">
                          <AlertCircle size={16} className="mt-0.5 shrink-0 text-rose-300" />
                          <div>
                            <div className="font-semibold">Preview failed</div>
                            <div className="mt-1 text-xs leading-relaxed text-rose-100/80">
                              {previewError}
                            </div>
                          </div>
                        </div>
                        <div className="flex shrink-0 gap-2">
                          <button
                            type="button"
                            className="rounded-full border border-rose-300/40 px-3 py-1.5 text-xs font-semibold text-rose-50 transition hover:bg-rose-300/10"
                            onClick={() => void handlePreviewAgentDealContext()}
                          >
                            Retry preview
                          </button>
                          <button
                            type="button"
                            className="rounded-full border border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-300 transition hover:border-slate-500"
                            onClick={() => setPreviewError('')}
                          >
                            Dismiss
                          </button>
                        </div>
                      </div>
                    )}
                    {dealPreview && (
                      <div className="mt-3 border-t border-[var(--border-dim)] pt-3">
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                          <div>
                            <div className="text-xs font-semibold text-[var(--sky)]">
                              Read-only preview
                            </div>
                            <h3 className="mt-1 text-sm font-semibold text-slate-100">
                              {formatAgentPreviewAction(dealPreview.recommendedAction)}
                            </h3>
                            <p className="mt-1 text-xs leading-relaxed text-slate-400">
                              {dealPreview.summary}
                            </p>
                          </div>
                          {Number.isFinite(dealPreview.confidence) && (
                            <span className="text-xs text-[var(--text-secondary)]">
                              {Math.round(Number(dealPreview.confidence))}% confidence
                            </span>
                          )}
                        </div>
                        <div className="mt-3 grid gap-2 md:grid-cols-3">
                          <div className="rounded-xl bg-slate-950/70 px-3 py-2">
                            <div className="text-[10px] uppercase tracking-wide text-slate-500">
                              Lead qualification
                            </div>
                            <div className="text-xs text-slate-300">
                              {dealPreview.bant?.complete
                                ? 'Complete'
                                : `Missing ${dealPreview.bant?.missing?.join(', ') || 'fields'}`}
                            </div>
                          </div>
                          <div className="rounded-xl bg-slate-950/70 px-3 py-2">
                            <div className="text-[10px] uppercase tracking-wide text-slate-500">
                              Analyzer
                            </div>
                            <div className="text-xs text-slate-300">
                              {dealPreview.analyzer?.found
                                ? `Max offer ${dealPreview.analyzer.mao || '-'}`
                                : 'Numbers not found'}
                            </div>
                          </div>
                          <div className="rounded-xl bg-slate-950/70 px-3 py-2">
                            <div className="text-[10px] uppercase tracking-wide text-slate-500">
                              Safety
                            </div>
                            <div className="text-xs text-slate-300">
                              {dealPreview.requiredApprovals?.length
                                ? `Approval needed: ${dealPreview.requiredApprovals.join(', ')}`
                                : 'No provider write'}
                            </div>
                          </div>
                        </div>
                        <div className="mt-3 flex flex-col gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs text-slate-300 sm:flex-row sm:items-center sm:justify-between">
                          <div className="flex min-w-0 items-center gap-2">
                            {qaAuditLoading ? (
                              <Loader2 size={13} className="shrink-0 animate-spin text-sky-300" />
                            ) : latestQaAudit?.passed ? (
                              <Check size={13} className="shrink-0 text-lime-300" />
                            ) : latestQaAudit ? (
                              <AlertCircle size={13} className="shrink-0 text-amber-300" />
                            ) : (
                              <AlertCircle size={13} className="shrink-0 text-slate-500" />
                            )}
                            <div className="min-w-0">
                              <div className="truncate font-semibold text-slate-100">
                                QA proof{' '}
                                {latestQaAudit
                                  ? latestQaAudit.skipped
                                    ? 'skipped'
                                    : latestQaAudit.passed
                                      ? 'passed'
                                      : 'needs review'
                                  : 'not recorded yet'}
                              </div>
                              <div className="truncate text-slate-500">
                                {latestQaAudit
                                  ? `${latestQaAudit.toolName || 'tool'} - ${latestQaAudit.reason || 'validated'}`
                                  : qaAuditStatus}
                              </div>
                            </div>
                          </div>
                          <span className="shrink-0 rounded-full border border-slate-700 px-2 py-1 text-[10px] uppercase tracking-wide text-slate-500">
                            {latestQaAudit?.source || qaAuditStatus}
                          </span>
                        </div>
                        {dealPreview.reasoning?.length ? (
                          <ul className="mt-3 space-y-1 text-xs text-slate-500">
                            {dealPreview.reasoning.slice(0, 5).map((reason) => (
                              <li key={reason}>- {reason}</li>
                            ))}
                          </ul>
                        ) : null}
                      </div>
                    )}
                  </li>
                  <li>
                    <h4>Request approval</h4>
                    <p className="pbk-fleet-workflow-hint">
                      {activeAgentCanCall
                        ? 'Request a call for this lead, then review it in Inbox before dialing.'
                        : 'Ava, Max, and Nurture Agent can request seller calls. Review pending requests in Inbox.'}
                    </p>
                    <div className="pbk-fleet-workflow-actions">
                      <button
                        type="button"
                        className="btn-secondary flex min-h-10 items-center justify-center gap-2"
                        disabled={
                          !selectedLead ||
                          !selectedLeadCanonicalId ||
                          !activeAgentCanCall ||
                          callActionPending
                        }
                        onClick={handleCallSelectedLead}
                        title={
                          activeAgentCanCall
                            ? 'Request approval before Telnyx dials this lead'
                            : 'Only Ava, Max, and Nurture Agent can initiate seller calls'
                        }
                      >
                        {callActionPending ? (
                          <Loader2 size={14} className="animate-spin" />
                        ) : (
                          <Phone size={14} />
                        )}
                        {callActionPending ? 'Requesting...' : 'Request call'}
                      </button>
                      <Link className="pbk-fleet-ava-link" to="/inbox#inbox-approvals">
                        Open Inbox approvals
                      </Link>
                    </div>
                    <div className="pbk-fleet-call-feedback" role="status">
                      {!callActionPending && callFeedback && (
                        <p>
                          {callFeedback === 'queued'
                            ? 'Call queued for approval. Open Inbox to review the request.'
                            : 'Could not confirm the request was queued. Check Inbox before trying again.'}
                        </p>
                      )}
                    </div>
                  </li>
                </ol>
              </section>

              <AgentResearchTools
                key={JSON.stringify([activeAgent.id, selectedLeadCanonicalId])}
                agentId={activeAgent.id}
                agentName={activeAgent.name}
                leadId={selectedLeadCanonicalId || undefined}
              />

              <section className="pbk-agent-deploy-card" aria-label="Deployment">
                <div>
                  <h3>Deployment</h3>
                  <p>{activeAgent.name} · Approval required</p>
                </div>
                <button
                  type="button"
                  className="pbk-agent-deploy-button"
                  disabled={deployActionPending}
                  onClick={() => void handleDeployAgent()}
                >
                  {deployActionPending ? 'Requesting...' : 'Request deployment'}
                </button>
                {deployStatus && (
                  <span className="pbk-agent-deploy-status" role="status">
                    {deployStatus}
                  </span>
                )}
                <details>
                  <summary>Deployment source</summary>
                  <PbkDataSource endpoint="POST /api/agents/deploy" status="ships" />
                </details>
              </section>

              {/* Skills */}
              <div className="p-4">
                {activeAgent.skills.length === 0 ? (
                  <div className="py-8 text-center text-sm text-slate-500">
                    No skills recorded for {activeAgent.name} yet.
                  </div>
                ) : (
                  <>
                    <div className="mb-3 text-[11px] uppercase tracking-[0.16em] text-slate-500">
                      Production-ready and evolving skills
                    </div>
                    <div className="grid gap-3 lg:grid-cols-2">
                      {activeAgent.skills.map((skill) => {
                        const exKey = `${activeAgent.id}:${skill.name}`;
                        const isExampleOpen = expandedExample === exKey;
                        const isTestOpen = testingSkill === exKey;
                        return (
                          <div key={skill.name} className="pbk-skill-row fleet-skill-card">
                            <div className="flex items-start justify-between gap-3">
                              <div>
                                <h3 className="flex items-center gap-2">
                                  {skill.name}
                                  {skill.transferHistory && skill.transferHistory.length > 0 && (
                                    <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] text-sky-300">
                                      v{skill.transferHistory.length + 1}
                                    </span>
                                  )}
                                </h3>
                                <p>{skill.source}</p>
                              </div>
                              <span className="shrink-0 rounded-full border border-slate-700 px-2 py-1 text-[10px] text-slate-400">
                                {skill.confidence}%
                              </span>
                            </div>
                            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-800">
                              <div
                                className="h-full rounded-full bg-gradient-to-r from-red-400 via-amber-300 to-lime-300"
                                style={{ width: `${skill.confidence}%` }}
                              />
                            </div>
                            <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                              <div className="rounded-xl bg-slate-900 px-3 py-2 text-slate-400">
                                Used{' '}
                                <span className="font-semibold text-slate-100">{skill.usage}</span>
                              </div>
                              <div className="rounded-xl bg-slate-900 px-3 py-2 text-slate-400">
                                Success{' '}
                                <span className="font-semibold text-lime-300">{skill.success}</span>
                              </div>
                            </div>
                            <div className="mt-3 flex flex-wrap gap-2">
                              <button
                                type="button"
                                className="chip-btn skill-transfer-btn"
                                onClick={() => setSelectedSkill(skill)}
                              >
                                Transfer
                              </button>
                              <button
                                type="button"
                                className="chip-btn"
                                onClick={() => setTestingSkill(isTestOpen ? null : exKey)}
                              >
                                Test on lead
                              </button>
                              <button
                                type="button"
                                className="chip-btn flex items-center gap-1"
                                onClick={() => setExpandedExample(isExampleOpen ? null : exKey)}
                              >
                                View example
                                {isExampleOpen ? (
                                  <ChevronUp size={11} />
                                ) : (
                                  <ChevronDown size={11} />
                                )}
                              </button>
                            </div>
                            {isTestOpen && (
                              <TestSkillPanel
                                skill={skill}
                                agentId={activeAgent.id}
                                onClose={() => setTestingSkill(null)}
                              />
                            )}
                            {isExampleOpen && !isTestOpen && (
                              <ExamplePanel skill={skill} agent={activeAgent} />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            </AgentDetailPanel>
          </div>
        )}
      </main>

      {agentSelectionResolved && selectedSkill && (
        <SkillTransferModal
          skill={selectedSkill}
          currentAgentId={activeAgent.id}
          agents={agents}
          onClose={() => setSelectedSkill(null)}
          onTransfer={handleTransfer}
        />
      )}
    </div>
  );
}
