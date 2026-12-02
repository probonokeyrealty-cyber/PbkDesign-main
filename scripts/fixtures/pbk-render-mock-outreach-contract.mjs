import { isDeepStrictEqual } from 'node:util';

export const mockDatabase = 'pbk_mock_outreach_staging';
export const mockDatabaseUser = 'pbk_mock_staging_worker';
export const mockOrderId = 'fixture-hosted-restart';

export function expectedRenderMockDb(env) {
  let url;
  try { url = new URL(env.PBK_MOCK_STAGING_DB_URL); } catch { /* Fail closed below. */ }
  if (!url || !['postgres:', 'postgresql:'].includes(url.protocol) ||
      env.RENDER !== 'true' || env.RENDER_SERVICE_NAME !== 'pbk-mock-outreach-staging-worker' ||
      env.RENDER_GIT_BRANCH !== 'codex/mock-outreach-pg-staging-20261202' ||
      env.RENDER_EXTERNAL_URL || env.RENDER_EXTERNAL_HOSTNAME ||
      env.PBK_DATABASE_URL || env.DATABASE_URL || env.SUPABASE_URL ||
      !/^dpg-[a-z0-9]+$/.test(env.PBK_MOCK_STAGING_DB_ID ?? '') ||
      url.hostname !== env.PBK_MOCK_STAGING_DB_ID + '-a' ||
      url.username !== mockDatabaseUser || url.pathname !== '/' + mockDatabase ||
      !url.password || url.search || url.hash || (url.port && url.port !== '5432')) {
    throw new Error('invalid_mock_staging_binding');
  }
  return url;
}

export function verifyRestartReceipt(row, currentBoot) {
  return Boolean(row?.first_boot && row.first_boot !== currentBoot &&
    row.receipt_count === 1 && row.receipt?.status === 'mock_delivered' &&
    row.receipt.orderId === mockOrderId && row.receipt.liveProviderCalled === false &&
    row.result?.status === 'completed' && isDeepStrictEqual(row.receipt, row.result.receipt));
}
