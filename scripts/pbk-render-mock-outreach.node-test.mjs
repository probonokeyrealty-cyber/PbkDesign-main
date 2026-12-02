import assert from 'node:assert/strict';
import { test } from 'node:test';
import { expectedRenderMockDb, verifyRestartReceipt } from './fixtures/pbk-render-mock-outreach-contract.mjs';

const host = 'dpg-fixture123-a';
const env = {
  RENDER: 'true',
  RENDER_SERVICE_NAME: 'pbk-mock-outreach-staging-worker',
  RENDER_GIT_BRANCH: 'codex/mock-outreach-pg-staging-20261202',
  PBK_MOCK_STAGING_DB_ID: 'dpg-fixture123',
  PBK_MOCK_STAGING_DB_URL: 'postgresql://pbk_mock_staging_worker:fixture-only@' + host + '/pbk_mock_outreach_staging',
};

test('hosted mock DB binding fails closed outside the dedicated worker and private database', () => {
  assert.equal(expectedRenderMockDb(env).hostname, host);
  for (const change of [
    { RENDER: 'false' }, { RENDER_GIT_BRANCH: 'main' },
    { RENDER_SERVICE_NAME: 'pbk-openclaw-bridge' }, { RENDER_EXTERNAL_URL: 'https://public.example.invalid' },
    { PBK_DATABASE_URL: 'not-allowed' },
    { PBK_MOCK_STAGING_DB_URL: env.PBK_MOCK_STAGING_DB_URL.replace(host, host + '.ohio-postgres.render.com') },
    { PBK_MOCK_STAGING_DB_URL: env.PBK_MOCK_STAGING_DB_URL.replace('pbk_mock_outreach_staging', 'postgres') },
    { PBK_MOCK_STAGING_DB_ID: 'dpg-other123' },
    { PBK_MOCK_STAGING_DB_URL: env.PBK_MOCK_STAGING_DB_URL + '?options=wrong' },
  ]) assert.throws(() => expectedRenderMockDb({ ...env, ...change }), /^Error: invalid_mock_staging_binding$/);
});

test('restart evidence requires different boots and one matching mock-only receipt', () => {
  const receipt = { status: 'mock_delivered', liveProviderCalled: false, orderId: 'fixture-hosted-restart' };
  const row = { first_boot: 'before', receipt_count: 1, receipt, result: { status: 'completed', receipt } };
  assert.equal(verifyRestartReceipt(row, 'after'), true);
  assert.equal(verifyRestartReceipt(row, 'before'), false);
  assert.equal(verifyRestartReceipt({ ...row, receipt_count: 2 }, 'after'), false);
  assert.equal(verifyRestartReceipt({ ...row, receipt: { ...receipt, liveProviderCalled: true } }, 'after'), false);
  assert.equal(verifyRestartReceipt({ ...row, result: null }, 'after'), false);
});
