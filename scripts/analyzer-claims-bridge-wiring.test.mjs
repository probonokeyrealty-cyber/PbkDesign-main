import { beforeAll, expect, test } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { reviewSavedAnalyzer } from './saved-analyzer-review.mjs';
import { readAvaSavedLeadReviewId } from './ava-assistant-chat.mjs';
import { resolveAgentContext, summarizeAnalyzerContext, hashAnalyzerContext } from './agent-context-resolver.mjs';
import { profile, asOf } from './fixtures/analyzer-claims.mjs';
let handlerSource;
beforeAll(() => {
  const source = readFileSync(new URL('./openclaw-local-server.mjs', import.meta.url), 'utf8');
  const ast = ts.createSourceFile('bridge.mjs', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const node = ast.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === 'handleSavedAnalyzerReview');
  expect(node).toBeDefined(); handlerSource = source.slice(node.getStart(ast), node.end);
});
async function harness({ session = { ok: true, source: 'session-token' }, permissions = { canViewLeads: true }, enabled = '1',
  body = {}, failSnapshot = false, stopSnapshot = false } = {}) {
  const controller = new AbortController(), calls = [], emitted = [];
  const store = { readProfile: async args => { calls.push(['read', args]); return profile(); },
    recordSnapshot: async context => { calls.push(['snapshot']); if (stopSnapshot) controller.abort();
      if (failSnapshot) throw Error('private fixture secret 999999');
      return { contextId: context.contextId, contextHash: hashAnalyzerContext(context) }; } };
  const scope = {
    process: { env: { PBK_AVA_ANALYZER_REVIEW_ENABLED: enabled } }, AbortController, AbortSignal,
    readAvaSavedLeadReviewId, resolveAgentContext, summarizeAnalyzerContext, reviewSavedAnalyzer,
    getTeamAuthMeta: () => session, getTeamPermissions: () => permissions,
    createAnalyzerContextStore: () => store, queryPgRows: () => { throw Error('Unexpected SQL adapter call'); },
    isoNow: () => asOf, getPublicAvaAssistantSessionId: () => 'fixture-session', markAgentTimingFirstContent: () => {},
  };
  const fn = runInNewContext(`(${handlerSource})`, scope);
  const request = { avaStream: { signal: controller.signal, onAnswer: async answer => { emitted.push(answer); } } };
  const timing = { measure: (_stage, callback) => callback(), markFirstToken() {}, snapshot: () => ({}) };
  const promise = fn(request, { leadId: 'lead-fixture', ...body }, timing, {});
  return { promise, calls, emitted };
}
test('real handler publishes proof-bound read-only response after snapshot, ignoring body-supplied authority', async () => {
  const run = await harness({ body: { workspaceId: 'elsewhere', claims: [{ amount: 999999 }], confidence: 1, contextHash: 'fake' } });
  const response = await run.promise;
  expect(response.body.toolResult.verification).toMatchObject({ schema: 'pbk.analyzer-claims.v1', uncertainty: 'not_measured' });
  expect(response.body.toolResult).toMatchObject({ ok: true, writeMode: 'read_only', providerWrite: false });
  expect(response.body.toolPlan).toBeNull(); expect(response.body.answer).toContain('$250,000');
  expect(response.body.answer).not.toContain('999,999');
  expect(run.calls[0]).toEqual(['read', { workspaceId: 'pbk', leadId: 'lead-fixture' }]);
  expect(run.calls.map(c => c[0])).toEqual(['read', 'snapshot']);
  expect(run.emitted).toEqual([response.body.answer]);
});
test.each([{ session: { ok: true, source: 'bearer' } }, { session: { ok: false } },
  { permissions: { canViewLeads: false } }, { enabled: '0' }])('real route guard prevents read/snapshot %j', async settings => {
  const run = await harness(settings); const response = await run.promise;
  expect(run.calls).toEqual([]); expect(response.body.toolResult.ok).toBe(false);
  expect(response.body.answer).not.toContain('$'); expect(response.body.toolResult.artifactRefs).toEqual([]);
});
test('snapshot error produces a safe envelope and no figure-bearing stream', async () => {
  const run = await harness({ failSnapshot: true }); const response = await run.promise;
  expect(response.body.toolResult.status).toBe('snapshot_unavailable'); expect(response.body.toolResult.ok).toBe(false);
  expect(response.body.toolResult.verification).toBeNull(); expect(response.body.activeLeadId).toBe('');
  expect(run.emitted.join('')).not.toMatch(/\$|999999|private/);
});
test('Stop after snapshot cannot stream a late numeric answer from the real handler', async () => {
  const run = await harness({ stopSnapshot: true });
  await expect(run.promise).rejects.toMatchObject({ name: 'AbortError' }); expect(run.emitted).toEqual([]);
});
