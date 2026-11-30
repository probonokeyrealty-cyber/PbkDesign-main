import { createHash, randomUUID } from 'node:crypto';
import { attomStreetKey, parseAttomAddress, sameAttomAddress } from './attom-property-preview.mjs';
import { readAvaSavedLeadReviewId } from './ava-assistant-chat.mjs';
import { compDate, compNumber } from '../src/app/utils/leadComps.mjs';
import { calculateFlipDecision, readDecisionScenarios } from '../src/app/utils/investorDecisionBrief.mjs';

const schema = 'pbk.analyzer-review.v1';
const compSource = 'ATTOM';
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2, minimumFractionDigits: 0 });
const digest = value => createHash('sha256').update(JSON.stringify(value, (_key, item) => (
  item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]]))
    : item
))).digest('hex');

export const hashAnalyzerValue = digest;
export const hashAnalyzerContext = context => digest(context);

function parseDate(value) {
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function propertyRevision(property) {
  const parsed = parseAttomAddress(property);
  if (!parsed) return null;
  return digest([attomStreetKey(parsed.street), parsed.city.toUpperCase().replace(/\./g, '').replace(/\s+/g, ' '), parsed.state, parsed.zip.slice(0, 5)]);
}

function readComparables(property, comps, asOf) {
  if (!comps || comps.provider !== compSource || comps.review !== 'operator-selected') {
    return { reason: 'missing', sales: [], revision: null };
  }
  if (!sameAttomAddress(property, comps.address)) {
    return { reason: 'conflicting', sales: [], revision: null };
  }
  const observedAt = parseDate(comps.retrievedAt);
  const ids = comps.selectedIds;
  if (!observedAt || observedAt > asOf || !Array.isArray(ids) || !ids.length ||
      ids.length > 3 || new Set(ids).size !== ids.length || !Array.isArray(comps.sales)) {
    return { reason: 'conflicting', sales: [], revision: null };
  }
  const sales = [];
  for (const id of ids) {
    const matches = comps.sales.filter(sale => sale?.id === id);
    const selected = matches[0];
    if (matches.length !== 1 || typeof id !== 'string' || !id.trim() || id.length > 500 || !(compNumber(selected?.price) > 0) ||
        !compDate(selected?.soldDate) || selected.soldDate > observedAt.slice(0, 10)) {
      return { reason: 'conflicting', sales: [], revision: null };
    }
    sales.push({ id, amount: selected.price, soldDate: selected.soldDate });
  }
  const revision = digest([compSource, propertyRevision(property), observedAt, [...sales].sort((a, b) => a.id.localeCompare(b.id))]);
  return { sales, revision, observedAt };
}

export function bindAnalyzerScenario(scenario, property, comps) {
  const propertyHash = propertyRevision(property);
  if (!propertyHash) return scenario;
  const { revision } = readComparables(property, comps, scenario.savedAt);
  return { ...scenario, analyzerEvidenceBinding: { propertyRevision: propertyHash, comparableRevision: revision } };
}

function artifact(kind, sourceId, observedAt, provenance, evidenceStatus, fields, basis = null) {
  const revision = digest([schema, kind, sourceId, observedAt, fields, basis]);
  return { ref: kind + ':' + revision, kind, sourceId, revision, observedAt, provenance,
    evidenceStatus, supersedesRef: null, fields };
}

function projectSavedAnalyzer(run, subject, comparables, asOf, context) {
  if (!run) {
    context.gaps.push({ kind: 'analysis', reason: 'missing' });
    return;
  }
  const observedAt = parseDate(run.updatedAt);
  const runProperty = typeof run.address === 'string' ? { street: run.address } : run.address;
  if (!readAvaSavedLeadReviewId(run.runId) || !sameAttomAddress(subject, runProperty) || !observedAt ||
      observedAt > asOf || comparables.reason === 'conflicting') {
    context.gaps.push({ kind: 'analysis', reason: 'conflicting' });
    return;
  }
  if (comparables.observedAt && observedAt < comparables.observedAt) {
    context.gaps.push({ kind: 'analysis', reason: 'stale' });
    return;
  }
  const fields = { arv: compNumber(run.arv), mao: compNumber(run.mao) };
  if (fields.arv === null && fields.mao === null) {
    context.gaps.push({ kind: 'analysis', reason: 'missing' });
    return;
  }
  context.artifacts.push(artifact('analysis', run.runId, observedAt, 'OBSERVED', 'current', fields, propertyRevision(subject)));
}

export async function resolveAgentContext({ staffScope, leadId, surface, asOf } = {}, { readProfile } = {}) {
  const context = {
    schema, status: 'unavailable', contextId: randomUUID(), workspaceId: staffScope?.workspaceId ?? '',
    leadId: readAvaSavedLeadReviewId(leadId), surface, asOf: parseDate(asOf), artifacts: [], gaps: [],
  };
  const unavailable = reason => {
    context.gaps.push({ kind: 'lead', reason });
    return context;
  };
  if (surface !== 'analyzer' || staffScope?.workspaceId !== 'pbk' || staffScope.canViewLeads !== true ||
      !context.leadId || !context.asOf) return unavailable('access_restricted');

  let profile;
  try {
    profile = await readProfile({ workspaceId: staffScope.workspaceId, leadId: context.leadId });
  } catch {
    return unavailable('unavailable');
  }
  if (!profile) return unavailable('missing');
  if (profile.id !== context.leadId || profile.workspaceId !== staffScope.workspaceId) {
    return unavailable('access_restricted');
  }
  const subjectHash = propertyRevision(profile.property);
  if (!subjectHash || profile.propertyConflict) {
    context.status = 'partial';
    context.gaps.push({ kind: 'property', reason: profile.propertyConflict ? 'conflicting' : 'missing' });
    return context;
  }
  const comps = readComparables(profile.property, profile.comps, context.asOf);
  if (comps.reason) context.gaps.push({ kind: 'comparables', reason: comps.reason });
  for (const sale of comps.sales) {
    const { id, ...fields } = sale;
    // Some legacy sale IDs are addresses. Keep them out of the snapshot manifest.
    context.artifacts.push(artifact('comparable_sale', digest(id), comps.observedAt, 'SOURCE', 'current', fields, comps.revision));
  }

  const scenarios = readDecisionScenarios(profile.scenarios);
  if (!scenarios.length) context.gaps.push({ kind: 'scenario', reason: 'missing' });
  for (const scenario of scenarios.slice(0, 3)) {
    const binding = scenario.analyzerEvidenceBinding;
    const saleMismatch = scenario.comps.some(comp => comp.saleId && !comps.sales.some(sale =>
      sale.id === comp.saleId && sale.amount === comp.amount && sale.soldDate === comp.date));
    let state = 'current';
    if (!binding || binding.propertyRevision !== subjectHash || parseDate(scenario.savedAt) > context.asOf ||
        comps.reason === 'conflicting') state = 'conflicting';
    else if (binding.comparableRevision !== comps.revision) state = 'stale';
    else if (saleMismatch) state = 'conflicting';
    if (state !== 'current') context.gaps.push({ kind: 'scenario', reason: state });

    const fields = state === 'current' ? {
      name: scenario.name.replace(/\s+/g, ' ').trim(),
      askingPrice: scenario.askingPrice,
      inputs: scenario.inputs,
      results: calculateFlipDecision(scenario.inputs, scenario.askingPrice),
    } : {};
    context.artifacts.push(artifact('scenario', scenario.id, parseDate(scenario.savedAt), 'PROPOSED', state,
      fields, { binding, savedEvidence: scenario.evidence }));
  }
  projectSavedAnalyzer(profile.analysis, profile.property, comps, context.asOf, context);
  context.status = context.gaps.length ? 'partial' : 'ready';
  return context;
}

export function createAnalyzerContextStore(query) {
  async function readProfile({ workspaceId, leadId }) {
    const result = await query(
      "SELECT id, workspace_id, address, city, state, postal_code, raw->'property' AS property, " +
      "raw #> '{analyzer,recordedSales}' AS comps, raw #> '{deal,investorDecisionScenarios}' AS scenarios, " +
      "jsonb_build_object('runId', raw #> '{analyzer,runId}', 'address', raw #> '{analyzer,address}', " +
      "'arv', raw #> '{analyzer,arv}', 'mao', raw #> '{analyzer,mao}', 'updatedAt', raw #> '{analyzer,updatedAt}') AS analysis " +
      "FROM public.lead_profiles WHERE workspace_id = $1 AND id = $2",
      [workspaceId, leadId],
    );
    if (result?.ok === false) throw new Error('Saved Analyzer evidence is unavailable.');
    const row = result.rows[0];
    if (!row) return null;
    const columns = { street: row.address, city: row.city, state: row.state, zip: row.postal_code };
    const property = {
      street: row.property?.address || columns.street, city: row.property?.city || columns.city,
      state: row.property?.state || columns.state, zip: row.property?.zip || row.property?.zipCode || columns.zip,
    };
    return {
      id: row.id, workspaceId: row.workspace_id, property,
      propertyConflict: Boolean(parseAttomAddress(columns) && !sameAttomAddress(property, columns)),
      comps: row.comps, scenarios: row.scenarios,
      analysis: row.analysis?.runId ? row.analysis : null,
    };
  }

  async function recordSnapshot(context) {
    const { contextId, workspaceId, leadId, surface, asOf, status, artifacts, gaps } = context;
    if (!['ready', 'partial'].includes(status)) throw new Error('Only authorized evidence reviews can be recorded.');
    const manifest = artifacts.map(({ fields: _fields, ...entry }) => entry);
    const contextHash = hashAnalyzerContext(context);
    const result = await query(
      'INSERT INTO public.pbk_agent_context_snapshots ' +
      '(id, workspace_id, lead_id, surface, schema_version, resolved_by, as_of, status, manifest, gaps, context_hash) ' +
      "VALUES ($1, $2, $3, $4, $5, 'ava-analyzer-review', $6, $7, $8::jsonb, $9::jsonb, $10) RETURNING id",
      [contextId, workspaceId, leadId, surface, schema, asOf, status, JSON.stringify(manifest), JSON.stringify(gaps), contextHash],
    );
    if (result?.ok === false || result?.rows[0]?.id !== contextId) {
      throw new Error('Analyzer evidence references could not be recorded.');
    }
    return { contextId, contextHash };
  }
  return { readProfile, recordSnapshot };
}

const gapLabels = {
  lead: {
    missing: 'I could not find this exact saved lead.',
    unavailable: 'The saved Analyzer evidence is temporarily unavailable. Try again shortly.',
    access_restricted: 'Open an authorized saved lead in a signed-in staff session to review its Analyzer evidence.',
  },
  property: {
    missing: 'Confirm the property and unit before relying on its saved Analyzer evidence.',
    conflicting: 'The saved property records disagree. Confirm the property and unit in Leads.',
  },
  comparables: {
    missing: 'There are no operator-reviewed recorded sales on file.',
    conflicting: 'The saved comp selection or property conflicts with this lead. Review the saved sales.',
  },
  scenario: {
    missing: 'There are no saved scenarios on file.',
    conflicting: 'Confirm the property and save the scenario again to verify its evidence.',
    stale: 'The comp evidence changed after a scenario was saved. Review the scenario before using its numbers.',
  },
  analysis: {
    missing: 'There is no saved Analyzer result with usable figures.',
    conflicting: 'I could not verify the saved Analyzer result against this property and unit.',
    stale: 'The saved Analyzer result predates the reviewed comp set.',
  },
};

export function analyzerContextGapMessages(context) {
  return [...new Set(context.gaps.map(({ kind, reason }) => gapLabels[kind]?.[reason]).filter(Boolean))];
}

export function summarizeAnalyzerContext(context) {
  const lines = context.status === 'unavailable' ? [] : ['Here is the Analyzer evidence saved for this lead.'];
  for (const item of context.artifacts) {
    if (item.evidenceStatus !== 'current') continue;
    const version = ' [version ' + item.revision.slice(0, 12) + ']';
    const { fields } = item;
    if (item.kind === 'comparable_sale') {
      lines.push('• ATTOM recorded sale, ' + fields.soldDate + ', ' + money.format(fields.amount) + version + '.');
    } else if (item.kind === 'scenario') {
      const figures = [];
      if (fields.askingPrice !== null) figures.push('asking assumption ' + money.format(fields.askingPrice));
      if (fields.inputs.arv !== null) figures.push('ARV assumption ' + money.format(fields.inputs.arv));
      if (fields.inputs.rehab !== null) figures.push('rehab ' + money.format(fields.inputs.rehab));
      if (fields.results.base) figures.push('base ceiling ' + money.format(fields.results.base.ceiling));
      if (fields.results.downside) figures.push('downside ceiling ' + money.format(fields.results.downside.ceiling));
      lines.push('• Saved scenario “' + fields.name + '”' +
        (figures.length ? ', ' + figures.join(', ') : '') + version + '.');
      if (!fields.results.base || !fields.results.downside) {
        lines.push('  Some scenario inputs are missing. I can only show ceilings with all required inputs.');
      }
    } else if (item.kind === 'analysis') {
      const figures = Object.entries(fields).filter(([, amount]) => amount !== null)
        .map(([label, amount]) => label.toUpperCase() + ' ' + money.format(amount));
      lines.push('• Saved Analyzer result from ' + item.observedAt.slice(0, 10) + ', ' + figures.join(', ') + version + '. The comp basis of this result is unverified.');
    }
  }
  for (const label of analyzerContextGapMessages(context)) {
    lines.push(label);
  }
  return { answer: lines.join('\n\n'), artifactRefs: context.artifacts.map(({ fields: _fields, ...artifact }) => artifact) };
}
