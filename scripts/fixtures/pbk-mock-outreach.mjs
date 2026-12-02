import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { detectAssistantIntent, planAssistantIntent } from '../ava-assistant-chat.mjs';
import { validateProviderActionSafety } from '../safety-validator.mjs';

const channels = Object.freeze({ telnyx_call: 'call', telnyx_sms: 'sms', sendColdEmail: 'email' });
const fixtureId = /^fixture-[a-z0-9-]{1,64}$/;
const fixturePhone = /^\+120255501\d{2}$/;
const fixtureEmail = /^[a-z0-9._+-]+@example\.invalid$/i;
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

// This is a file-backed test sink, not a bridge mode. There is no provider adapter or approval API here.
function planMockOutreach({ orderId, leadId, leads, localHour, command }) {
  if (!fixtureId.test(orderId)) throw new Error('fixture_order_required');
  const matching = leads.filter((lead) => lead.id === leadId);
  if (!fixtureId.test(leadId) || matching.length !== 1) throw new Error('exact_fixture_lead_required');
  const [lead] = matching;
  if (!fixturePhone.test(lead.phone) || !fixtureEmail.test(lead.email)) throw new Error('synthetic_target_required');
  const intent = detectAssistantIntent(command);
  const { toolPlan } = planAssistantIntent(intent, { authenticated: true, publicMode: false, leadId, leads });
  const afterConsult = toolPlan?.toolName === 'consultNurtureAgent' && toolPlan.params?.approvalRequiredAfterConsult;
  const tool = afterConsult ? toolPlan.params.nextToolName : toolPlan?.toolName;
  if (!Object.hasOwn(channels, tool) || toolPlan.params?.leadId !== leadId) throw new Error('unsupported_fixture_outreach');
  const channel = channels[tool];
  const target = channel === 'email' ? lead.email.toLowerCase() : lead.phone;
  const requested = channel === 'email' ? intent.email?.toLowerCase() : intent.phone;
  if (requested && requested !== target) throw new Error('recipient_mismatch');
  if (!Number.isInteger(localHour) || localHour < 8 || localHour >= 20) throw new Error('outside_pilot_hours');
  if (lead.consent?.[channel] !== true) throw new Error('missing_channel_consent');
  const validation = validateProviderActionSafety(tool, {
    ...toolPlan.params, leadId, dnc: lead.dnc, doNotCall: lead.doNotCall,
    ...(lead.optedOut === true || lead.optedOut?.[channel] === true ? { dnc: true } : {}),
    tcpaConsent: 'yes', requireTcpaConsent: true,
  }, { nowLocalHour: localHour });
  if (validation.result !== 'safety_passed') throw new Error(validation.violations[0]?.code || validation.result);

  return { orderId, leadId, channel, target, fingerprint: digest({ leadId, tool, target, command }) };
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

function persistMockReceipt(directory, { orderId, channel, fingerprint }, { laneId, beforeCreate } = {}) {
  const receipt = {
    id: `mock-${digest(orderId).slice(0, 20)}`,
    orderId, channel, fingerprint, status: 'mock_delivered', liveProviderCalled: false, humanApprovalUsed: false,
    ...(laneId ? { laneId } : {}),
  };
  const file = join(directory, `${orderId}.json`);
  const replay = (existing) => {
    if (existing?.fingerprint !== fingerprint || existing?.status !== 'mock_delivered') throw new Error('work_order_mismatch');
    return { receipt: existing, replayed: true };
  };
  const existing = readJson(file);
  if (existing) return replay(existing);
  beforeCreate?.();
  try {
    writeFileSync(file, JSON.stringify(receipt), { flag: 'wx' });
    return { receipt, replayed: false };
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    return replay(readJson(file));
  }
}

export function runMockOutreach(input) {
  return persistMockReceipt(input.directory, planMockOutreach(input));
}

function laneFile(directory, laneId, kind) {
  if (!fixtureId.test(laneId)) throw new Error('fixture_lane_required');
  return join(directory, `lane-${laneId}.${kind}.json`);
}

// A second process cannot race a budget check or a stop. A stale fixture lock fails closed.
function withLaneLock(directory, work) {
  const lock = join(directory, 'lane-ledger.lock');
  try {
    mkdirSync(lock);
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error('lane_busy');
    throw error;
  }
  try { return work(); } finally { rmdirSync(lock); }
}

function validateLaneGrant(grant) {
  const starts = Date.parse(grant.startsAt), ends = Date.parse(grant.expiresAt);
  if (!Number.isFinite(starts) || !Number.isFinite(ends) || starts >= ends ||
      !Number.isInteger(grant.maxActions) || grant.maxActions < 1 || !Number.isInteger(grant.startHourUtc) ||
      !Number.isInteger(grant.endHourUtc) || grant.startHourUtc < 8 || grant.endHourUtc > 20 ||
      grant.startHourUtc >= grant.endHourUtc || !Array.isArray(grant.routes) || !grant.routes.length ||
      grant.routes.some(({ leadId, channel, senderId, target }) => !fixtureId.test(leadId) ||
        !fixtureId.test(senderId) || !Object.values(channels).includes(channel) ||
        !(channel === 'email' ? fixtureEmail : fixturePhone).test(target))) {
    throw new Error('invalid_mock_lane_grant');
  }
}

export function bindMockLaneWork({ grant, laneId, request, at }) {
  validateLaneGrant(grant);
  if (grant.laneId !== laneId) throw new Error('invalid_mock_lane_grant');
  if (!Number.isFinite(at) || at < Date.parse(grant.startsAt) || at >= Date.parse(grant.expiresAt)) throw new Error('lane_inactive');
  const localHour = new Date(at).getUTCHours();
  if (localHour < grant.startHourUtc || localHour >= grant.endHourUtc) throw new Error('outside_lane_hours');
  const plan = planMockOutreach({ ...request, localHour });
  if (!grant.routes.some((route) => route.leadId === plan.leadId && route.channel === plan.channel &&
      route.senderId === request.senderId && route.target.toLowerCase() === plan.target)) {
    throw new Error('outside_lane_scope');
  }
  return { ...plan, fingerprint: digest([laneId, request.senderId, plan.fingerprint]) };
}

export function approveMockOutreachLane({ directory, grant }) {
  validateLaneGrant(grant);
  const file = laneFile(directory, grant.laneId, 'approval');
  return withLaneLock(directory, () => {
    try { writeFileSync(file, JSON.stringify(grant), { flag: 'wx' }); } catch (error) {
      if (error.code === 'EEXIST') throw new Error('lane_already_approved');
      throw error;
    }
  });
}

export function stopMockOutreachLane({ directory, laneId }) {
  return withLaneLock(directory, () => writeFileSync(laneFile(directory, laneId, 'stop'), 'true'));
}

export function openMockOutreachLane({ directory, laneId, now = Date.now }) {
  const approvalFile = laneFile(directory, laneId, 'approval');
  return Object.freeze({
    dispatch: (request) => withLaneLock(directory, () => {
      if (readJson(laneFile(directory, laneId, 'stop')) !== null) throw new Error('lane_stopped');
      const grant = readJson(approvalFile);
      if (!grant) throw new Error('lane_approval_required');
      const bound = bindMockLaneWork({ grant, laneId, request, at: now() });
      return persistMockReceipt(directory, bound, { laneId, beforeCreate: () => {
        const used = readdirSync(directory).filter((name) => /^fixture-[a-z0-9-]{1,64}\.json$/.test(name))
          .map((name) => readJson(join(directory, name))).filter((receipt) => receipt?.laneId === laneId).length;
        if (used >= grant.maxActions) throw new Error('lane_budget_exhausted');
      } });
    }),
  });
}
