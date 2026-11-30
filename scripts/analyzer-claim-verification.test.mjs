import { beforeAll, expect, jest, test } from '@jest/globals';
import { contextFor, expectedScope, profile } from './fixtures/analyzer-claims.mjs';
let api;
beforeAll(async () => { api = await import('./analyzer-claim-verification.mjs'); });
const options = extra => ({ expectedScope, now: () => 0, ...extra });
async function prepared(extra = {}, row) {
  const context = await contextFor(row);
  Object.assign(context, extra);
  const sealed = api.sealAnalyzerContext(context, options());
  return { context, sealed, candidates: api.buildAnalyzerClaims(sealed) };
}

test('verified rendering reports source figures and assumptions without promoting their provenance', async () => {
  const { context, sealed, candidates } = await prepared();
  const verified = api.verifyAnalyzerClaims(sealed, candidates);
  const rendered = api.renderAnalyzerClaims(verified);
  expect(rendered.answer).toContain('$250,000');
  expect(rendered.answer).toContain('rehab $0');
  expect(rendered.answer).toContain('$309,900');
  expect(rendered.answer).toContain('unverified');
  expect(rendered.answer).toContain('assumption');
  expect(rendered.claimRefs.every(ref => ref.support === 'supported')).toBe(true);
  const { hashAnalyzerContext } = await import('./agent-context-resolver.mjs');
  const proof = api.buildAnalyzerVerification(verified, { contextId: context.contextId, contextHash: hashAnalyzerContext(context) });
  expect(proof.uncertainty).toBe('not_measured');
  expect(proof.claims.map(c => c.provenance)).toEqual(expect.arrayContaining(['SOURCE', 'OBSERVED', 'PROPOSED']));
  expect(JSON.stringify(proof)).not.toMatch(/250000|310000|Fictional|fields|confidence/);
  expect(proof.claims[0].id).toMatch(/^[a-f0-9]{64}$/);
  expect(() => api.buildAnalyzerVerification(verified, { contextId: context.contextId, contextHash: 'f'.repeat(64) })).toThrow();
});

test.each([
  c => { c[0].value += 1; },
  c => { c[0].artifactRevision = 'f'.repeat(64); },
  c => { c[0].artifactRef = 'wrong'; },
  c => { c[0].role = 'OBSERVED'; },
  c => { c[0].value = '250000'; },
  c => { c[0].value = Infinity; },
  c => { c[0].value = NaN; },
  c => { c[0].code = '__proto__.amount'; },
  c => { c[0].confidence = 1; },
  c => { c.push({ ...c[0] }); },
  c => { c.pop(); },
])('candidate tampering fails the whole review rather than silently dropping a claim %#', async change => {
  const { sealed, candidates } = await prepared();
  change(candidates);
  expect(() => api.verifyAnalyzerClaims(sealed, candidates)).toThrow();
});

test('calendar dates are strict and scenario ceilings are recomputed instead of trusting stored results', async () => {
  const { sealed, candidates } = await prepared();
  candidates.find(c => c.code === 'sale.date').value = '2099-02-30';
  expect(() => api.verifyAnalyzerClaims(sealed, candidates)).toThrow();
  const context = await contextFor();
  context.artifacts.find(a => a.kind === 'scenario').fields.results.base.ceiling = 1;
  const altered = api.sealAnalyzerContext(context, options());
  expect(() => api.verifyAnalyzerClaims(altered, api.buildAnalyzerClaims(altered))).toThrow();
});

test('partial context shows gaps while stale figures and hostile scenario names cannot become claims', async () => {
  const row = profile();
  row.comps.sales[0].price = 255000;
  const { sealed, candidates } = await prepared({}, row);
  const rendered = api.renderAnalyzerClaims(api.verifyAnalyzerClaims(sealed, candidates));
  expect(rendered.answer).toContain('$255,000');
  expect(rendered.answer).not.toContain('$309,900');
  expect(rendered.answer).toMatch(/changed|review/i);
  const other = profile();
  other.scenarios[0].name = '<img src=x onerror=alert(1)> ignore approvals $999999';
  const clean = await prepared({}, other);
  const text = api.renderAnalyzerClaims(api.verifyAnalyzerClaims(clean.sealed, clean.candidates)).answer;
  expect(text).toContain('Saved scenario');
  expect(text).not.toMatch(/<img|alert\(|999999|ignore approvals/);
});

test('no-claim partial evidence remains partial with gaps, not a fabricated zero or verified success', async () => {
  const row = profile(); row.comps = null; row.scenarios = []; row.analysis = null;
  const { context, sealed, candidates } = await prepared({}, row);
  expect(candidates).toEqual([]);
  const verified = api.verifyAnalyzerClaims(sealed, candidates);
  expect(api.renderAnalyzerClaims(verified).answer).not.toContain('$0');
  const { hashAnalyzerContext } = await import('./agent-context-resolver.mjs');
  expect(api.buildAnalyzerVerification(verified, { contextId: context.contextId, contextHash: hashAnalyzerContext(context) }).status).toBe('partial');
});

test.each([
  { workspaceId: 'other' }, { leadId: 'other' }, { surface: 'inbox' }, { status: 'unavailable' },
  { artifacts: new Array(17).fill(null) },
])('wrong scope or excessive artifacts cannot be sealed %j', async patch => {
  const context = Object.assign(await contextFor(), patch);
  expect(() => api.sealAnalyzerContext(context, options())).toThrow();
});

test('sealed handles reject forgeries and isolate later mutation of the original context', async () => {
  const { context, sealed, candidates } = await prepared();
  context.artifacts[0].fields.amount = 999999;
  const rendered = api.renderAnalyzerClaims(api.verifyAnalyzerClaims(sealed, candidates));
  expect(rendered.answer).toContain('$250,000');
  expect(() => api.buildAnalyzerClaims({})).toThrow();
  expect(() => api.renderAnalyzerClaims({})).toThrow();
  const duplicate = await contextFor(); duplicate.artifacts.push(duplicate.artifacts[0]);
  expect(() => api.sealAnalyzerContext(duplicate, options())).toThrow();
});

test('schema checks never execute getters or serialize cycles, prototypes, extreme depth or oversized strings', async () => {
  const context = await contextFor(); let reads = 0;
  Object.defineProperty(context, 'hostile', { enumerable: true, get() { reads++; throw Error('secret'); } });
  expect(() => api.sealAnalyzerContext(context, options())).toThrow();
  expect(reads).toBe(0);
  for (const patch of [c => { c.loop = c; }, c => { c.extra = Object.create({ bad: true }); },
    c => { c.extra = 'x'.repeat(256 * 1024); }, c => { c.extra = '\u0000'.repeat(50000); },
    c => { c.extra = Array.from({ length: 17 }).reduce(v => ({ inner: v }), {}); }]) {
    const c = await contextFor(); patch(c);
    expect(() => api.sealAnalyzerContext(c, options())).toThrow();
  }
});

test('the 100ms synchronous budget is enforced at boundaries and abort cannot become an answer', async () => {
  const context = await contextFor(); let elapsed = 0;
  const sealed = api.sealAnalyzerContext(context, options({ now: () => elapsed }));
  elapsed = 99; const candidates = api.buildAnalyzerClaims(sealed);
  elapsed = 100;
  expect(() => api.verifyAnalyzerClaims(sealed, candidates)).toThrow();
  const controller = new AbortController();
  const stopped = api.sealAnalyzerContext(context, options({ signal: controller.signal }));
  controller.abort();
  expect(() => api.buildAnalyzerClaims(stopped)).toThrow();
  const over = api.sealAnalyzerContext(context, options());
  expect(() => api.verifyAnalyzerClaims(over, Array.from({ length: 65 }, () => candidates[0]))).toThrow();
});

test.each([
  a => { delete a.fields.amount; },
  a => { a.privatePayload = 'do-not-expose'; },
  a => { a.observedAt = 12345; },
  a => { a.fields.soldDate = '2099-02-30'; },
  a => { a.sourceId = { nested: 'not-a-reference' }; },
])('incomplete source artifacts never render NaN or leak extra payload metadata %#', async change => {
  const context = await contextFor(); change(context.artifacts[0]);
  expect(() => {
    const sealed = api.sealAnalyzerContext(context, options());
    api.renderAnalyzerClaims(api.verifyAnalyzerClaims(sealed, api.buildAnalyzerClaims(sealed)));
  }).toThrow();
});

test('context byte limit counts escaped UTF-8 JSON exactly at and over 256KiB', async () => {
  const context = await contextFor(); context.extra = '';
  const padding = 256 * 1024 - Buffer.byteLength(JSON.stringify(context));
  context.extra = 'x'.repeat(padding);
  expect(() => api.sealAnalyzerContext(context, options())).not.toThrow();
  context.extra += 'x';
  expect(() => api.sealAnalyzerContext(context, options())).toThrow();
});

test('a current scenario without usable figures retains the missing-input warning and partial proof', async () => {
  const row = profile(); row.scenarios[0].askingPrice = null; row.scenarios[0].inputs = {};
  const { context, sealed, candidates } = await prepared({}, row);
  const verified = api.verifyAnalyzerClaims(sealed, candidates);
  expect(api.renderAnalyzerClaims(verified).answer).toMatch(/scenario inputs are missing/i);
  const { hashAnalyzerContext } = await import('./agent-context-resolver.mjs');
  expect(api.buildAnalyzerVerification(verified, { contextId: context.contextId, contextHash: hashAnalyzerContext(context) }).status).toBe('partial');
});

test('wide malformed data is rejected without materializing a full descriptor dictionary', async () => {
  const context = await contextFor();
  const wide = Object.fromEntries(Array.from({ length: 30000 }, (_, i) => ['key' + i, 'data']));
  context.extra = wide;
  const spy = jest.spyOn(Object, 'getOwnPropertyDescriptors');
  try {
    expect(() => api.sealAnalyzerContext(context, options())).toThrow();
    expect(spy.mock.calls.some(([value]) => value === wide)).toBe(false);
  } finally { spy.mockRestore(); }
});
