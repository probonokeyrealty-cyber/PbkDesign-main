import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';
import { hashFsboAuditEntry } from './ava-fsbo-governance.mjs';

const table = 'pbk_governance.fsbo_audit';
const dbPrefix = 'pbk_fsbo_daily_probe_';
export const dailyChildFlag = '--fsbo-daily-quota-child';
export const isDailyFixtureDatabase = name => /^pbk_fsbo_daily_probe_[a-f0-9]{20}$/.test(name);

function auditTip(rows) {
  let tip = null;
  for (const row of rows) {
    assert.equal(row.previous_hash, tip);
    assert.equal(hashFsboAuditEntry(tip, row.event), row.event_hash);
    tip = row.event_hash;
  }
  return tip;
}

async function snapshot(client) {
  const { rows } = await client.query(`SELECT * FROM ${table} ORDER BY id`);
  return { rows, tip: auditTip(rows) };
}

async function copyAudit(target, rows) {
  for (const r of rows) {
    await target.query(`INSERT INTO ${table} (id, workspace, request_id, phase, operator_bucket,
      previous_hash, event_hash, event, created_at) OVERRIDING SYSTEM VALUE VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [r.id, r.workspace, r.request_id, r.phase, r.operator_bucket, r.previous_hash, r.event_hash, r.event, r.created_at]);
  }
  if (rows.length) await target.query(`SELECT setval(pg_get_serial_sequence($1, 'id'), $2::bigint)`, [table, rows.at(-1).id]);
}

function runChild(entry, env, scratchUrl) {
  return new Promise((resolve, reject) => {
    const child = fork(entry, [dailyChildFlag], {
      env: { ...env, PBK_FSBO_STAGING_DATABASE_URL: scratchUrl }, stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    });
    let proof;
    const deadline = setTimeout(() => child.kill('SIGKILL'), 155_000);
    child.on('message', message => { if (message?.type === 'fsbo-daily-proof') proof = message.proof; });
    child.once('error', error => { clearTimeout(deadline); reject(error); });
    child.once('close', code => {
      clearTimeout(deadline);
      if (code === 0 && proof) resolve(proof);
      else reject(new Error('Disposable FSBO daily probe did not complete'));
    });
  });
}

export async function runDailyQuotaInDisposableDatabase({ databaseUrl, env, entry, migrate }) {
  const canonicalUrl = new URL(databaseUrl);
  assert.equal(canonicalUrl.pathname, '/pbk_fsbo_staging');
  assert.equal(canonicalUrl.hostname, 'dpg-dc881l6c6qcc7397mmjg-a');
  const canonical = new pg.Client({ connectionString: databaseUrl, ssl: { rejectUnauthorized: false } });
  const name = dbPrefix + randomUUID().replaceAll('-', '').slice(0, 20);
  assert.ok(isDailyFixtureDatabase(name));
  const scratchUrl = new URL(canonicalUrl);
  scratchUrl.pathname = '/' + name;
  let created = false;
  await canonical.connect();
  try {
    const before = await snapshot(canonical);
    assert.ok(before.tip, 'existing staging audit chain is required');
    await canonical.query(`CREATE DATABASE "${name}"`);
    created = true;
    migrate(scratchUrl.href);
    const target = new pg.Client({ connectionString: scratchUrl.href, ssl: { rejectUnauthorized: false } });
    await target.connect();
    try {
      await copyAudit(target, before.rows);
      assert.equal((await snapshot(target)).tip, before.tip);
    } finally { await target.end(); }
    const proof = await runChild(entry, env, scratchUrl.href);
    assert.equal(proof.clonedTip, before.tip);
    assert.equal(proof.clonedRows, before.rows.length);
    const after = await snapshot(canonical);
    assert.deepEqual(after.rows, before.rows);
    return { ...proof, stagingRows: after.rows.length, stagingTip: after.tip, stagingAuditUnchanged: true };
  } finally {
    try { if (created) await canonical.query(`DROP DATABASE "${name}" WITH (FORCE)`); }
    finally { await canonical.end(); }
  }
}

async function counters(pool) {
  const { rows: [row] } = await pool.query(`SELECT count(*)::int AS daily,
    count(*) FILTER (WHERE created_at > statement_timestamp() - interval '1 minute')::int AS minute,
    COALESCE(EXTRACT(EPOCH FROM (max(created_at) + interval '1 minute' - statement_timestamp())) * 1000, 0)::float8 AS wait_ms,
    statement_timestamp() AS checked_at FROM ${table} WHERE phase='started' AND workspace='pbk'
    AND created_at > statement_timestamp() - interval '1 day'`);
  return row;
}

export async function verifyDailyQuota({ pool, audit, ask, direct, attempts, waitForClearMinute }) {
  await waitForClearMinute(await audit());
  const cloned = await audit();
  const baseline = await counters(pool);
  assert.equal(baseline.minute, 0);
  const synthetic = 199 - baseline.daily;
  assert.ok(synthetic >= 5 && synthetic <= 199, 'unexpected daily fixture history');
  let tip = cloned.tip;
  for (let i = 0; i < synthetic; i++) {
    const recent = i >= synthetic - 5;
    const occurredAt = new Date(baseline.checked_at.getTime() - (recent ? 0 : 120_000)).toISOString();
    const requestId = randomUUID();
    for (const phase of ['started', 'finished']) {
      const event = { requestId, workspace: 'pbk', operatorBucket: 'team', scope: { type: 'zip', value: '90221' },
        occurredAt, type: phase === 'started' ? 'fsbo.search.started' : 'fsbo.search', fixture: 'daily-quota-probe',
        ...(phase === 'finished' ? { ok: true, result: 'fsbo_research' } : {}) };
      const hash = hashFsboAuditEntry(tip, event);
      await pool.query(`INSERT INTO ${table} (workspace,request_id,phase,operator_bucket,previous_hash,event_hash,event,created_at)
        VALUES ('pbk',$1,$2,'team',$3,$4,$5,$6)`, [requestId, phase, tip, hash, event, occurredAt]);
      tip = hash;
    }
  }
  const before = await counters(pool);
  assert.equal(before.daily, 199);
  assert.equal(before.minute, 5);
  assert.equal((await ask())?.result, 'fsbo_research');
  assert.equal(attempts(), 1);
  const capped = await counters(pool);
  assert.equal(capped.daily, 200);
  assert.equal(capped.minute, 6);
  const capAudit = await audit();
  assert.equal(capAudit.rows.length, cloned.rows.length + 2 * (synthetic + 1));
  assert.equal(capAudit.rows[cloned.rows.length].previous_hash, cloned.tip);
  const assertBlocked = async () => {
    assert.equal((await ask())?.result, 'fsbo_search_quota_exceeded');
    const response = await direct();
    assert.equal(response.status, 429);
    assert.equal(response.headers.get('retry-after'), '86400');
    assert.equal(attempts(), 1);
  };
  await assertBlocked();
  await delay(Math.max(0, Math.ceil((await counters(pool)).wait_ms)) + 250);
  const cleared = await counters(pool);
  assert.equal(cleared.minute, 0);
  assert.equal(cleared.daily, 200);
  await assertBlocked();
  const final = await audit();
  assert.equal(final.rows.length, capAudit.rows.length);
  assert.equal(final.tip, capAudit.tip);
  return { clonedTip: cloned.tip, clonedRows: cloned.rows.length, dayBefore: before.daily,
    cappedDaily: capped.daily, minuteAtCap: capped.minute, dailyAfterReset: cleared.daily, minuteAfterReset: cleared.minute,
    mockAttempts: attempts(), chatBlockedBefore: true, chatBlockedAfter: true, directRetryAfterSeconds: 86400,
    fixtureRows: final.rows.length, fixtureAuditChainVerified: true, blockedCallsAppendedNoRows: true };
}
