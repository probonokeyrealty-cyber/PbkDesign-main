import { performance } from 'node:perf_hooks';
import { analyzerContextGapMessages, hashAnalyzerContext, hashAnalyzerValue } from './agent-context-resolver.mjs';
import { calculateFlipDecision } from '../src/app/utils/investorDecisionBrief.mjs';
import { compDate } from '../src/app/utils/leadComps.mjs';

const schema = 'pbk.analyzer-claims.v1';
const seals = new WeakMap();
const proofs = new WeakMap();
const hex = /^[a-f0-9]{64}$/;
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2, minimumFractionDigits: 0 });
const specs = Object.freeze({
  'sale.amount': ['comparable_sale', 'SOURCE', a => a.fields.amount],
  'sale.date': ['comparable_sale', 'SOURCE', a => a.fields.soldDate],
  'scenario.asking': ['scenario', 'PROPOSED', a => a.fields.askingPrice],
  'scenario.arv': ['scenario', 'PROPOSED', a => a.fields.inputs?.arv],
  'scenario.rehab': ['scenario', 'PROPOSED', a => a.fields.inputs?.rehab],
  'scenario.base_ceiling': ['scenario', 'PROPOSED', a => a.fields.results?.base?.ceiling],
  'scenario.downside_ceiling': ['scenario', 'PROPOSED', a => a.fields.results?.downside?.ceiling],
  'analysis.arv': ['analysis', 'OBSERVED', a => a.fields.arv],
  'analysis.mao': ['analysis', 'OBSERVED', a => a.fields.mao],
});

export class AnalyzerClaimError extends Error {
  constructor(code) { super('Analyzer claim verification is unavailable.'); this.name = 'AnalyzerClaimError'; this.code = code; }
}
const fail = code => { throw new AnalyzerClaimError(code); };
function checkpoint(state, timed = true) {
  state.signal?.throwIfAborted();
  const current = state.now();
  if (timed && (!Number.isFinite(current) || current < state.started || current - state.started >= 100)) fail('budget');
}

// Count escaped JSON bytes before serialization, reading data descriptors only.
function boundedCopy(input, limit, check) {
  let bytes = 0, nodes = 0;
  const visiting = new Set();
  const charge = n => { bytes += n; if (bytes > limit) fail('budget'); };
  function string(value) {
    charge(2);
    for (let i = 0; i < value.length; i++) {
      if (i % 256 === 0) check();
      const n = value.charCodeAt(i);
      if (n < 32) charge([8, 9, 10, 12, 13].includes(n) ? 2 : 6);
      else if (n === 34 || n === 92) charge(2);
      else if (n < 128) charge(1);
      else if (n < 2048) charge(2);
      else if (n >= 0xd800 && n <= 0xdbff && value.charCodeAt(i + 1) >= 0xdc00 && value.charCodeAt(i + 1) <= 0xdfff) { charge(4); i++; }
      else charge(n >= 0xd800 && n <= 0xdfff ? 6 : 3);
    }
    return value;
  }
  function visit(value, depth) {
    check();
    if (++nodes > 16384 || depth > 16) fail('budget');
    if (value === null) { charge(4); return null; }
    if (typeof value === 'string') return string(value);
    if (typeof value === 'boolean') { charge(value ? 4 : 5); return value; }
    if (typeof value === 'number' && Number.isFinite(value)) { charge(String(value).length); return value; }
    if (typeof value !== 'object' || visiting.has(value)) fail('schema');
    const array = Array.isArray(value), proto = Object.getPrototypeOf(value);
    if (!array && proto !== Object.prototype && proto !== null) fail('schema');
    if (array && (value.length > 4096 || proto !== Array.prototype)) fail('schema');
    const result = array ? [] : {};
    visiting.add(value); charge(2);
    let entries = 0;
    // Copy enumerable JSON data one descriptor at a time, never a full descriptor map.
    for (const key in value) {
      check();
      if (entries >= 4096) fail('budget');
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !Object.hasOwn(descriptor, 'value') ||
          ['__proto__', 'constructor', 'prototype'].includes(key) ||
          (array && (!/^\d+$/.test(key) || Number(key) >= value.length))) fail('schema');
      if (entries++) charge(1);
      if (!array) { string(key); charge(1); }
      result[key] = visit(descriptor.value, depth + 1);
    }
    if (array && Object.keys(result).length !== value.length) fail('schema');
    visiting.delete(value);
    return Object.freeze(result);
  }
  return visit(input, 0);
}
function sealedState(handle) {
  const state = seals.get(handle);
  if (!state) fail('schema');
  checkpoint(state);
  if (hashAnalyzerContext(state.context) !== state.hash) fail('schema');
  return state;
}
function proofState(handle) {
  const proof = proofs.get(handle);
  if (!proof) fail('schema');
  return proof;
}
function valueValid(code, value) {
  if (code === 'sale.date') return typeof value === 'string' && compDate(value) === value;
  // Negative ceilings are meaningful calculator outcomes, not missing input.
  return typeof value === 'number' && Number.isFinite(value) && (code.endsWith('_ceiling') || value >= 0);
}
function candidatesFor(state) {
  const result = [];
  for (const a of state.context.artifacts) {
    checkpoint(state);
    if (a.evidenceStatus !== 'current') continue;
    for (const [code, [kind, role, select]] of Object.entries(specs)) {
      if (a.kind !== kind) continue;
      const value = select(a);
      if (value === null || value === undefined) continue;
      result.push({ code, artifactRef: a.ref, artifactRevision: a.revision, value, role });
    }
  }
  if (result.length > 64) fail('budget');
  return result;
}

export function sealAnalyzerContext(context, { expectedScope, signal, now = () => performance.now() } = {}) {
  const state = { now, started: now(), signal };
  if (!Number.isFinite(state.started)) fail('budget');
  const copy = boundedCopy(context, 256 * 1024, () => checkpoint(state));
  if (!expectedScope || expectedScope.workspaceId !== 'pbk' || expectedScope.surface !== 'analyzer' ||
      !expectedScope.leadId || copy.workspaceId !== expectedScope.workspaceId || copy.surface !== expectedScope.surface ||
      copy.leadId !== expectedScope.leadId || copy.schema !== 'pbk.analyzer-review.v1' ||
      !['ready', 'partial'].includes(copy.status) || typeof copy.contextId !== 'string' || !copy.contextId ||
      typeof copy.asOf !== 'string' || !Number.isFinite(Date.parse(copy.asOf))) fail('scope');
  if (!Array.isArray(copy.artifacts) || copy.artifacts.length > 16 || !Array.isArray(copy.gaps)) fail('schema');
  const refs = new Set();
  for (const a of copy.artifacts) {
    checkpoint(state);
    const provenance = { comparable_sale: 'SOURCE', scenario: 'PROPOSED', analysis: 'OBSERVED' }[a?.kind];
    if (!provenance || Object.keys(a).sort().join(',') !== 'evidenceStatus,fields,kind,observedAt,provenance,ref,revision,sourceId,supersedesRef' ||
        a.provenance !== provenance || typeof a.revision !== 'string' || !hex.test(a.revision) || a.ref !== `${a.kind}:${a.revision}` ||
        refs.has(a.ref) || typeof a.sourceId !== 'string' || !a.sourceId || a.sourceId.length > 500 || a.supersedesRef !== null ||
        !['current', 'stale', 'conflicting'].includes(a.evidenceStatus) || !a.fields || typeof a.fields !== 'object' || Array.isArray(a.fields) ||
        (a.evidenceStatus === 'current' && (typeof a.observedAt !== 'string' || !Number.isFinite(Date.parse(a.observedAt)) || a.observedAt > copy.asOf))) fail('schema');
    if (a.evidenceStatus === 'current' && a.kind === 'comparable_sale' &&
        (Object.keys(a.fields).sort().join(',') !== 'amount,soldDate' || !valueValid('sale.amount', a.fields.amount) ||
          !valueValid('sale.date', a.fields.soldDate))) fail('schema');
    refs.add(a.ref);
  }
  state.context = copy; state.hash = hashAnalyzerContext(copy);
  const handle = Object.freeze({}); seals.set(handle, state); return handle;
}

export function buildAnalyzerClaims(sealed) { return candidatesFor(sealedState(sealed)); }

export function verifyAnalyzerClaims(sealed, candidates) {
  const state = sealedState(sealed);
  if (!Array.isArray(candidates) || candidates.length > 64) fail('budget');
  const claims = boundedCopy(candidates, 64 * 1024, () => checkpoint(state));
  const expected = candidatesFor(state);
  if (expected.length !== claims.length) fail('unsupported');
  const seen = new Set(), claimRefs = [];
  for (const c of claims) {
    checkpoint(state);
    if (Object.keys(c).sort().join(',') !== 'artifactRef,artifactRevision,code,role,value' || !Object.hasOwn(specs, c.code)) fail('schema');
    const a = state.context.artifacts.find(a => a.ref === c.artifactRef);
    const spec = specs[c.code], key = c.artifactRef + ':' + c.code;
    if (!a || a.evidenceStatus !== 'current' || a.revision !== c.artifactRevision || a.kind !== spec[0] ||
        a.provenance !== c.role || c.role !== spec[1] || seen.has(key) || !valueValid(c.code, c.value)) fail('unsupported');
    let value = spec[2](a);
    if (c.code.endsWith('_ceiling')) {
      const decision = calculateFlipDecision(a.fields.inputs, a.fields.askingPrice);
      value = (c.code === 'scenario.base_ceiling' ? decision.base : decision.downside)?.ceiling;
    }
    if (value !== c.value) fail('unsupported');
    seen.add(key);
    claimRefs.push(Object.freeze({ id: hashAnalyzerValue([schema, state.hash, c.code, a.revision, c.value]), code: c.code,
      artifactRef: a.ref, artifactRevision: a.revision, provenance: a.provenance, freshness: a.evidenceStatus, support: 'supported' }));
  }
  const incompleteScenario = state.context.artifacts.some(a => a.kind === 'scenario' && a.evidenceStatus === 'current' &&
    (!claims.some(c => c.artifactRef === a.ref && c.code === 'scenario.base_ceiling') ||
      !claims.some(c => c.artifactRef === a.ref && c.code === 'scenario.downside_ceiling')));
  const handle = Object.freeze({}); proofs.set(handle, { state, claims, incompleteScenario, claimRefs: Object.freeze(claimRefs) }); return handle;
}

export function renderAnalyzerClaims(verified) {
  const { state, claims, claimRefs } = proofState(verified);
  checkpoint(state);
  const lines = ['Here is the Analyzer evidence saved for this lead.'];
  for (const a of state.context.artifacts) {
    checkpoint(state);
    const items = claims.filter(c => c.artifactRef === a.ref);
    if (!items.length) {
      if (a.kind === 'scenario' && a.evidenceStatus === 'current') {
        lines.push('Some scenario inputs are missing. I can only show ceilings with all required inputs.');
      }
      continue;
    }
    const value = code => items.find(c => c.code === code)?.value;
    const version = ' [version ' + a.revision.slice(0, 12) + ']';
    if (a.kind === 'comparable_sale') {
      lines.push('\u2022 ATTOM recorded sale, ' + value('sale.date') + ', ' + money.format(value('sale.amount')) + version + '.');
    } else if (a.kind === 'scenario') {
      const labels = { 'scenario.asking': 'asking assumption', 'scenario.arv': 'ARV assumption', 'scenario.rehab': 'rehab',
        'scenario.base_ceiling': 'base ceiling', 'scenario.downside_ceiling': 'downside ceiling' };
      lines.push('\u2022 Saved scenario, ' + items.map(c => labels[c.code] + ' ' + money.format(c.value)).join(', ') + version + '.');
      if (!items.some(c => c.code === 'scenario.base_ceiling') || !items.some(c => c.code === 'scenario.downside_ceiling')) {
        lines.push('Some scenario inputs are missing. I can only show ceilings with all required inputs.');
      }
    } else {
      lines.push('\u2022 Saved Analyzer result from ' + a.observedAt.slice(0, 10) + ', ' +
        items.map(c => c.code.slice('analysis.'.length).toUpperCase() + ' ' + money.format(c.value)).join(', ') + version +
        '. The comp basis of this result is unverified.');
    }
  }
  lines.push(...analyzerContextGapMessages(state.context));
  const artifactRefs = state.context.artifacts.map(({ fields: _fields, ...ref }) => ref);
  return { answer: lines.join('\n\n'), artifactRefs, claimRefs };
}

export function buildAnalyzerVerification(verified, snapshot) {
  const { state, claimRefs, incompleteScenario } = proofState(verified);
  checkpoint(state);
  if (snapshot?.contextId !== state.context.contextId || snapshot?.contextHash !== state.hash) fail('snapshot');
  return boundedCopy({ schema, contextId: snapshot.contextId, contextHash: snapshot.contextHash,
    status: state.context.status === 'ready' && claimRefs.length && !incompleteScenario ? 'supported' : 'partial', uncertainty: 'not_measured', claims: claimRefs },
  64 * 1024, () => checkpoint(state));
}
