import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = process.cwd();
const bridge = readFileSync(resolve(root, 'scripts/openclaw-local-server.mjs'), 'utf8').replace(
  /\r\n/g,
  '\n'
);
const renderYaml = readFileSync(resolve(root, 'render.yaml'), 'utf8').replace(/\r\n/g, '\n');
const snapshotWriter = readFileSync(resolve(root, 'scripts/postgres-state-snapshot.mjs'), 'utf8');

assert(
  /const PG_TRANSIENT_GRACE_MS = 0;/.test(bridge),
  'Production Postgres health must not use a transient grace window that marks a failed DB as ready.'
);
assert(
  /const ready = DATABASE_URL \? postgresHealth\.ready === true : false;/.test(bridge),
  'Postgres health readiness must be true only after a successful direct database check.'
);
assert(
  !/transient_postgres_recovering/.test(bridge) &&
    !/runtime falls back where supported/.test(bridge) &&
    !/bridge is treating this as recoverable/.test(bridge),
  'Production health copy must not describe Postgres failures as recoverable fallback states.'
);
assert(
  /const PG_KEEPALIVE_INTERVAL_MS/.test(bridge) &&
    /function startPostgresKeepAlive/.test(bridge) &&
    /SELECT 1 AS ok/.test(bridge) &&
    /startPostgresKeepAlive\(\);/.test(bridge),
  'The bridge must actively keep the Postgres pool warm and update health from a direct keepalive query.'
);
assert(
  /function getStatePersistRetryAttempts/.test(bridge) &&
    /IS_HOSTED \? 5 : 1/.test(bridge) &&
    /PBK_STATE_PERSIST_RETRY_ATTEMPTS/.test(bridge) &&
    /await writePostgresStateSnapshot\(pool, candidate, \{\s*maxAttempts,\s*rexLeadImports,\s*delay: \(retryAttempt\) => sleep\(getStatePersistRetryDelayMs\(retryAttempt\)\)/.test(bridge) &&
    /if \(attempt === maxAttempts \|\| !isRetryablePostgresSnapshotError\(error\)\) throw error;/.test(snapshotWriter),
  'Hosted snapshot writes must use the dedicated, bounded retry helper.'
);
assert(
  /const \{ serialized, expectedVersion: version \} = candidate;/.test(snapshotWriter) &&
    /PBK_POSTGRES_SNAPSHOT_VERSION_REQUIRED/.test(snapshotWriter) &&
    !/if \(version === undefined\)/.test(snapshotWriter) &&
    /ON CONFLICT \(id\) DO NOTHING/.test(snapshotWriter) &&
    /WHERE id = 'singleton' AND xmin::text = \$2`;\s*const params = version === null \? \[serialized\] : \[serialized, version\];/.test(snapshotWriter) &&
    /SELECT data = \$1::jsonb AS matches, xmin::text AS version/.test(snapshotWriter) &&
    /if \(proof.outcome === 'committed'\) return \{ attempts: attempt, version: proof.version \}/.test(snapshotWriter) &&
    /PBK_POSTGRES_SNAPSHOT_CONFLICT/.test(snapshotWriter),
  'The snapshot helper must retry the same row version and recognize a committed payload without replacing a concurrent write.'
);
const queryPgRowsSource = bridge.match(/async function queryPgRows\(sql = '', params = \[\]\) \{[\s\S]*?\n\}/)?.[0] || '';
assert(
  (queryPgRowsSource.match(/await pool\.query\s*\(/g) || []).length === 1 &&
    !/\b(?:for|while)\s*\(|getStatePersistRetryAttempts|withPostgresConnectionRetry|writePostgresStateSnapshot|await sleep/.test(queryPgRowsSource) &&
    /retryAttempts: 1/.test(queryPgRowsSource) &&
    /retryable: false/.test(queryPgRowsSource) &&
    /executionOutcome: error\?\.executionOutcome \|\| 'unknown'/.test(queryPgRowsSource),
  'General Postgres callers must not replay submitted or timed-out SQL.'
);
assert(
  /async function persistApprovalRecordToPg\(approval = \{\}\)/.test(bridge) &&
    /INSERT INTO public\.approvals/.test(bridge) &&
    /async function loadApprovalRecordsFromPg/.test(bridge) &&
    /postgres:approvals\+bridge-state/.test(bridge),
  'Approval board create/read paths must use normalized Postgres approval rows instead of relying only on the large bridge_state snapshot.'
);
const createApprovalStart = bridge.indexOf('async createApproval(');
const createApprovalEnd = bridge.indexOf('\n\n  async createApprovalTask', createApprovalStart);
assert(createApprovalStart >= 0 && createApprovalEnd > createApprovalStart, 'createApproval handler must be present.');
const createApprovalSource = bridge.slice(createApprovalStart, createApprovalEnd);
assert(
  createApprovalSource.indexOf('await persistApprovalRecordToPg(approval)') >= 0 &&
    createApprovalSource.indexOf('await persistApprovalRecordToPg(approval)') <
      createApprovalSource.indexOf('await persistState(state)') &&
    /statePersist/.test(createApprovalSource),
  'Approval creation must write the small durable approval row before attempting the large state snapshot.'
);
const approvalCallbackStart = bridge.indexOf("if (normalizedEvent === 'approval-callback')");
const approvalCallbackEnd = bridge.indexOf("\n\n  if (normalizedEvent === 'recording-capture'", approvalCallbackStart);
assert(
  approvalCallbackStart >= 0 && approvalCallbackEnd > approvalCallbackStart,
  'approval callback handler must be present.'
);
const approvalCallbackSource = bridge.slice(approvalCallbackStart, approvalCallbackEnd);
assert(
  /const approvalPersistence = await persistApprovalRecordToPg\(approval\);/.test(
    approvalCallbackSource
  ) && /statePersist/.test(approvalCallbackSource),
  'Approval decisions must persist the small durable approval row before depending on bridge_state.'
);
const sendDocuSignStart = bridge.indexOf('async sendDocuSign(params = {})');
const sendDocuSignEnd = bridge.indexOf('\n\n  async sendContract', sendDocuSignStart);
assert(sendDocuSignStart >= 0 && sendDocuSignEnd > sendDocuSignStart, 'sendDocuSign handler must be present.');
const sendDocuSignSource = bridge.slice(sendDocuSignStart, sendDocuSignEnd);
assert(
  /status: params\.status \|\| 'draft'/.test(bridge) &&
    /envelopeId: params\.envelopeId \|\| ''/.test(bridge) &&
    !/envelopeId: params\.envelopeId \|\| `env-/.test(bridge) &&
    /dryRun: params\.dryRun === true/.test(bridge) &&
    /signers: Array\.isArray\(params\.signers\)/.test(bridge) &&
    /docusignRequest: params\.docusignRequest \|\| buildDocuSignSendRequest\(params, params\)/.test(bridge),
  'Contract records must default to draft with no envelope id until DocuSign returns a real provider envelope.'
);
assert(
    /function shouldQueueDocuSignEnvelopeSend/.test(bridge) &&
    /function buildDocuSignSendRequest/.test(bridge) &&
    /function scheduleDocuSignEnvelopeJob/.test(bridge) &&
    /async function processDocuSignEnvelopeJob/.test(bridge) &&
    /async function claimDocuSignEnvelopeJob/.test(bridge) &&
    /async function runDueDocuSignEnvelopeJobs/.test(bridge) &&
    sendDocuSignSource.indexOf('buildQueuedDocuSignContract(contract, params, jobId)') >= 0 &&
    sendDocuSignSource.indexOf('buildQueuedDocuSignContract(contract, params, jobId)') <
      sendDocuSignSource.indexOf('scheduleDocuSignEnvelopeJob'),
  'Live DocuSign sends must persist a durable pending contract and queue provider work before background reconciliation.'
);
assert(
  /const DOCUSIGN_ENVELOPE_TIMEOUT_MS/.test(bridge) &&
    /function buildDocuSignEnvelopeTimeoutResult/.test(bridge) &&
    /async function fetchDocuSignEnvelopeCreate/.test(bridge) &&
    /const deadlineAt = startedAt \+ DOCUSIGN_ENVELOPE_TIMEOUT_MS/.test(bridge) &&
    /signal: controller\.signal/.test(bridge) &&
    /DocuSign envelope timed out after/.test(bridge),
  'DocuSign envelope creation must use a bounded end-to-end timeout so Render returns controlled provider errors instead of proxy 502s.'
);
assert(
  /contract\.status = 'provider-error';/.test(sendDocuSignSource) &&
    /contract\.envelopeId = '';/.test(sendDocuSignSource) &&
    /const responseEnvelopeId = String\(response\.envelope\?\.envelopeId \|\| ''\)\.trim\(\);/.test(sendDocuSignSource) &&
    /if \(response\.ok && responseEnvelopeId\)/.test(sendDocuSignSource) &&
    /const confirmedEnvelopeId = String\(response\.envelope\?\.envelopeId \|\| ''\)\.trim\(\);/.test(bridge) &&
    /if \(response\.ok && confirmedEnvelopeId\)/.test(bridge) &&
    /'X-DocuSign-Idempotency-Key'/.test(bridge),
  'DocuSign provider failures must not leave contracts marked sent with placeholder envelope ids.'
);
assert(
  /result: 'docusign_job_already_completed'/.test(bridge) &&
    /result: 'docusign_job_already_processing'/.test(bridge) &&
    /result: 'docusign_job_claim_failed'/.test(bridge) &&
    /COALESCE\(payload #>> '\{docusignJob,status\}', ''\) NOT IN \('processing', 'completed'\)/.test(bridge) &&
    /params: contract\.docusignRequest \|\| contract/.test(bridge),
  'DocuSign reconciliation must preserve original send intent and avoid duplicate provider sends.'
);
assert(
  /let statePersist = \{ ok: true \};/.test(sendDocuSignSource) &&
    /live \? 'state_snapshot_background' : 'docusign_async_state_snapshot'/.test(sendDocuSignSource) &&
    /persistStateInBackground\(live \? 'docusign live state snapshot' : 'docusign async queue snapshot'\)/.test(sendDocuSignSource) &&
    /statePersist,/.test(sendDocuSignSource),
  'Live and queued DocuSign sends must return after contract persistence and move the secondary state snapshot to background work.'
);
assert(
  /result: queued \? 'docusign_queued'/.test(sendDocuSignSource) &&
    /accepted: queued/.test(sendDocuSignSource) &&
    /queued: queued/.test(sendDocuSignSource) &&
    /if \(result\?\.accepted === true \|\| result\?\.queued === true \|\| result\?\.result === 'docusign_queued'\) return 202;/.test(
      bridge
    ) &&
    /pathname === '\/api\/contracts\/docusign\/run-due'/.test(bridge) &&
    /request\.method === 'GET'/.test(bridge) &&
    /await loadContractForDocuSignJob\(contractDeleteMatch\.groups\.id\)/.test(bridge) &&
    /const responseContract = result\.contract/.test(bridge) &&
    /contract: updatedContract/.test(bridge),
  'DocuSign async sends must return an accepted queued response, route as 202, and expose reconciliation/status endpoints.'
);
assert(
  /const PG_QUERY_TIMEOUT_MS/.test(bridge) &&
    /const PG_STATEMENT_TIMEOUT_MS/.test(bridge) &&
    /const PG_LOCK_TIMEOUT_MS/.test(bridge) &&
    /const PG_IDLE_IN_TRANSACTION_SESSION_TIMEOUT_MS/.test(bridge) &&
    /PBK_PG_CONNECTION_TIMEOUT_MS \|\| \(IS_HOSTED \? 6000 : 5000\)/.test(bridge) &&
    /PBK_PG_QUERY_TIMEOUT_MS \|\| \(IS_HOSTED \? 12000 : 5000\)/.test(bridge) &&
    /query_timeout:\s*PG_QUERY_TIMEOUT_MS/.test(bridge) &&
    /statement_timeout:\s*PG_STATEMENT_TIMEOUT_MS/.test(bridge) &&
    /lock_timeout:\s*PG_LOCK_TIMEOUT_MS/.test(bridge) &&
    /idle_in_transaction_session_timeout:\s*PG_IDLE_IN_TRANSACTION_SESSION_TIMEOUT_MS/.test(
      bridge
    ),
  'Hosted Postgres operations must have bounded client, statement, lock, and idle-transaction timeouts.'
);
assert(
  /function getPgPoolPressureSnapshot/.test(bridge) &&
    /waitingCount/.test(bridge) &&
    /idleCount/.test(bridge) &&
    /totalCount/.test(bridge) &&
    /hardCap: PG_POOL_HARD_CAP/.test(bridge) &&
    /poolHardCap: PG_POOL_HARD_CAP/.test(bridge) &&
    /poolPressure: getPgPoolPressureSnapshot\(\)/.test(bridge),
  'Postgres health must expose pool pressure so connection exhaustion cannot hide behind generic timeouts.'
);
assert(
  /const PG_POOL_HARD_CAP/.test(bridge) &&
    /PBK_PG_POOL_HARD_CAP \|\| \(IS_HOSTED \? 4 : 20\)/.test(bridge) &&
    /PBK_PG_POOL_MAX \|\| \(IS_HOSTED \? 4 : 10\)/.test(bridge) &&
    /Number\(process\.env\.PBK_PG_POOL_MIN \|\| 0\)/.test(bridge),
  'Hosted bridge must cap Postgres pools to protect small Render databases even when env vars are missing.'
);
assert(
  !/PBK_PG_CONNECTION_TIMEOUT_MS\s*\n\s*value:\s*"10000"/.test(renderYaml) &&
    /PBK_PG_POOL_MAX\s*\n\s*value:\s*"4"/.test(renderYaml) &&
    /PBK_PG_POOL_MIN\s*\n\s*value:\s*"0"/.test(renderYaml) &&
    /PBK_PG_POOL_HARD_CAP\s*\n\s*value:\s*"4"/.test(renderYaml) &&
    /PBK_PG_CONNECTION_TIMEOUT_MS\s*\n\s*value:\s*"6000"/.test(renderYaml) &&
    /PBK_PG_QUERY_TIMEOUT_MS\s*\n\s*value:\s*"12000"/.test(renderYaml) &&
    /PBK_PG_OPERATION_TIMEOUT_MS\s*\n\s*value:\s*"15000"/.test(renderYaml) &&
    /PBK_PG_STATEMENT_TIMEOUT_MS\s*\n\s*value:\s*"12000"/.test(renderYaml) &&
    /PBK_PG_LOCK_TIMEOUT_MS\s*\n\s*value:\s*"1000"/.test(renderYaml) &&
    /PBK_PG_IDLE_IN_TRANSACTION_SESSION_TIMEOUT_MS\s*\n\s*value:\s*"10000"/.test(
      renderYaml
    ) &&
    /PBK_PG_KEEPALIVE_INITIAL_DELAY_MS\s*\n\s*value:\s*"2000"/.test(renderYaml) &&
    /PBK_PG_KEEPALIVE_INTERVAL_MS\s*\n\s*value:\s*"10000"/.test(renderYaml) &&
    /PBK_PG_TRANSIENT_GRACE_MS\s*\n\s*value:\s*"0"/.test(renderYaml),
  'Render Postgres env must use bounded fail-closed timeouts and no transient readiness grace.'
);

const ensurePgSchemaStart = bridge.indexOf('async function ensurePgSchema()');
const ensurePgSchemaEnd = bridge.indexOf('async function ensureCallEmbeddingsSchema', ensurePgSchemaStart);
assert(ensurePgSchemaStart >= 0 && ensurePgSchemaEnd > ensurePgSchemaStart, 'ensurePgSchema must be present.');
const ensurePgSchemaSource = bridge.slice(ensurePgSchemaStart, ensurePgSchemaEnd);
assert(
  !/continuing with runtime fallback/.test(ensurePgSchemaSource) &&
    !/return embeddingsReady \|\| warManualReady;/.test(ensurePgSchemaSource),
  'Postgres schema failures must fail closed instead of declaring partial runtime fallback readiness.'
);

const loadStateStart = bridge.indexOf('async function loadState()');
const loadStateEnd = bridge.indexOf('async function recordPbkToolUsage', loadStateStart);
assert(loadStateStart >= 0 && loadStateEnd > loadStateStart, 'loadState must be present.');
const loadStateSource = bridge.slice(loadStateStart, loadStateEnd);
const dbLoadBranch = loadStateSource.slice(
  loadStateSource.indexOf('if (DATABASE_URL) {'),
  loadStateSource.indexOf('\n\n  const runtimeState = await loadStateFromRuntimeFile()')
);
assert(
    !/runtime-file-fallback/.test(dbLoadBranch) &&
    !/runtime-default-fallback/.test(dbLoadBranch) &&
    !/loadStateFromRuntimeFile/.test(dbLoadBranch) &&
    /new Error\('postgres_state_load_required'\)/.test(dbLoadBranch) &&
    /throw error;/.test(dbLoadBranch),
  'Hosted Postgres state load must fail closed instead of loading runtime file/default fallbacks.'
);

const persistStateStart = bridge.indexOf('async function persistState(nextState');
const persistStateEnd = bridge.indexOf('async function persistCampaignRecord', persistStateStart);
assert(persistStateStart >= 0 && persistStateEnd > persistStateStart, 'persistState must be present.');
const persistStateSource = bridge.slice(persistStateStart, persistStateEnd);
const dbPersistBranch = persistStateSource.slice(
  persistStateSource.indexOf('if (DATABASE_URL) {'),
  persistStateSource.indexOf('\n  await ensureRuntimeDir();')
);
assert(
  /new Error\('postgres_state_persist_required'\)/.test(dbPersistBranch) &&
    /throw error;/.test(dbPersistBranch) &&
    !/runtime-file-fallback/.test(dbPersistBranch) &&
    !/writeFile\(STATE_FILE/.test(dbPersistBranch),
  'Hosted Postgres state persist must fail closed instead of writing a runtime-file fallback.'
);

const getBrainStateStart = bridge.indexOf('async getBrainState(params = {})');
const getBrainStateEnd = bridge.indexOf('\n\n  async launchBrowserResearch', getBrainStateStart);
assert(
  getBrainStateStart >= 0 && getBrainStateEnd > getBrainStateStart,
  'getBrainState handler must be present.'
);
const getBrainStateSource = bridge.slice(getBrainStateStart, getBrainStateEnd);
assert(
  /const isReadOnlyBrainQuery\s*=[\s\S]*isReadableSummaryIntent[\s\S]*params\.readOnly === true[\s\S]*params\.noProviderWrites === true[\s\S]*params\.providerWrites === false/.test(
    getBrainStateSource
  ) &&
    /const persistBrainState = async \(\) => \{\s*if \(!isReadOnlyBrainQuery\) await persistState\(state\);\s*\};/.test(
      getBrainStateSource
    ) &&
    /const storeBrainMemory = async \(result\) => \{[\s\S]*Read-only Brain request/.test(
      getBrainStateSource
    ),
  'Hosted read-only Brain summaries must not persist full runtime state or create durable Rex memory.'
);

console.log('[postgres-no-fallback-smoke] ok');
