import { bindAnalyzerScenario, resolveAgentContext } from '../agent-context-resolver.mjs';
export const asOf = '2099-01-03T00:00:00.000Z';
export const scope = { workspaceId: 'pbk', canViewLeads: true };
export const expectedScope = { workspaceId: 'pbk', leadId: 'lead-fixture', surface: 'analyzer' };
export function profile() {
  const property = { street: '123 Fictional Street Unit 2', city: 'Example', state: 'CA', zip: '90001' };
  const comps = { provider: 'ATTOM', review: 'operator-selected', address: property, retrievedAt: '2099-01-02T00:00:00.000Z',
    selectedIds: ['sale-fixture'], sales: [{ id: 'sale-fixture', price: 250000, soldDate: '2099-01-01' }] };
  const scenario = bindAnalyzerScenario({ id: 'd3c9a319-c769-471e-8865-b6b46ddf9011', name: 'Fictional base case',
    savedAt: comps.retrievedAt, evidence: 'a'.repeat(16), askingPrice: 240000,
    inputs: { arv: 310000, rehab: 0, closing: 0, monthlyCarry: 100, months: 1, sellingPercent: 0, targetProfit: 0,
      resaleDrop: 0, extraRehab: 0, extraMonths: 0 },
    comps: [{ basis: 'arv', label: 'Fixture comp', source: 'ATTOM', amount: 250000, date: '2099-01-01', saleId: 'sale-fixture' }], checks: [],
  }, property, comps);
  return { id: 'lead-fixture', workspaceId: 'pbk', property, comps, scenarios: [scenario], analysis: {
    runId: 'saved-analysis-fixture', address: property, updatedAt: comps.retrievedAt, arv: 310000, mao: 250000,
  } };
}
export const contextFor = row => resolveAgentContext({ staffScope: scope, leadId: 'lead-fixture', surface: 'analyzer', asOf }, { readProfile: async () => row ?? profile() });
