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

export async function snapshot(client) {
  const { rows } = await client.query(`SELECT * FROM ${table} ORDER BY id`);
  return { rows, tip: auditTip(rows) };
}

export async function copyAudit(target, rows) {
  for (const r of rows) {
    await target.query(`INSERT INTO ${table} (id, workspace, request_id, phase, operator_bucket,
      previous_hash, event_hash, event, created_at) OVERRIDING SYSTEM VALUE VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [r.id, r.workspace, r.request_id, r.phase, r.operator_bucket, r.previous_hash, r.event_hash, r.event, r.created_at]);
  }
  if (rows.length) await target.query(`SELECT setval(pg_get_serial_sequence($1, 'id'), $2::bigint)`, [table, rows.at(-1).id]);
}

export function runDailyFixtureChild(entry, env, scratchUrl, timeout = 155_000, onCrash) {
  return new Promise((resolve, reject) => {
    const child = fork(entry, [dailyChildFlag], {
      env: { ...env, PBK_FSBO_STAGING_DATABASE_URL: scratchUrl }, stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    });
    let proof;
    const deadline = setTimeout(() => child.kill('SIGKILL'), timeout);
    child.on('message', message => {
      if (message?.type === 'fsbo-daily-proof') proof = message.proof;
      if (message?.type === 'fsbo-crash-winning-replica' && onCrash) {
        try { onCrash(message.winner); } catch (error) { child.kill('SIGKILL'); reject(error); }
      }
    });
    child.once('error', error => { clearTimeout(deadline); reject(error); });
    child.once('close', code => {
      clearTimeout(deadline);
      if (code === 0 && proof) resolve(proof);
      else reject(new Error('Disposable FSBO daily probe did not complete'));
    });
  });
}

export async function runDailyQuotaInDisposableDatabase({ databaseUrl, env, entry, migrate, databaseName, runProbe }) {
  const canonicalUrl = new URL(databaseUrl);
  assert.equal(canonicalUrl.pathname, '/pbk_fsbo_staging');
  assert.equal(canonicalUrl.hostname, 'dpg-dc881l6c6qcc7397mmjg-a');
  const canonical = new pg.Client({ connectionString: databaseUrl, ssl: { rejectUnauthorized: false } });
  const name = databaseName ?? dbPrefix + randomUUID().replaceAll('-', '').slice(0, 20);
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
    const proof = await (runProbe ? runProbe(scratchUrl.href) : runDailyFixtureChild(entry, env, scratchUrl.href));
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

export async function counters(pool) {
  const { rows: [row] } = await pool.query(`SELECT count(*)::int AS daily,
    count(*) FILTER (WHERE created_at > statement_timestamp() - interval '1 minute')::int AS minute,
    COALESCE(EXTRACT(EPOCH FROM (max(created_at) + interval '1 minute' - statement_timestamp())) * 1000, 0)::float8 AS wait_ms,
    statement_timestamp() AS checked_at FROM ${table} WHERE phase='started' AND workspace='pbk'
    AND created_at > statement_timestamp() - interval '1 day'`);
  return row;
}

async function seedReservations(pool, tip, count, timestampFor) {
  for (let i = 0; i < count; i++) {
    const occurredAt = timestampFor(i).toISOString();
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
}

export async function verifyDailyQuota({ pool, audit, ask, direct, attempts, waitForClearMinute }) {
  await waitForClearMinute(await audit());
  const cloned = await audit();
  const baseline = await counters(pool);
  assert.equal(baseline.minute, 0);
  const synthetic = 199 - baseline.daily;
  assert.ok(synthetic >= 5 && synthetic <= 199, 'unexpected daily fixture history');
  await seedReservations(pool, cloned.tip, synthetic, i =>
    new Date(baseline.checked_at.getTime() - (i >= synthetic - 5 ? 0 : 120_000)));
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

export async function prepareFinalDailySlot({ pool, audit, ask, direct, attempts, waitForClearMinute }) {
  await waitForClearMinute(await audit());
  const cloned = await audit();
  const baseline = await counters(pool);
  assert.equal(baseline.minute, 0);
  const synthetic = 200 - baseline.daily;
  assert.ok(synthetic >= 1 && synthetic <= 200, 'unexpected daily fixture history');
  // Seed the boundary, but let PostgreSQL's real clock advance across it.
  const { rows: [{ created_at: boundary }] } = await pool.query(
    "SELECT clock_timestamp() - interval '1 day' + interval '25 seconds' AS created_at");
  await seedReservations(pool, cloned.tip, synthetic, i =>
    i === 0 ? boundary : new Date(baseline.checked_at.getTime() - 120_000));
  const capped = await counters(pool);
  assert.equal(capped.daily, 200);
  assert.equal(capped.minute, 0);
  const capAudit = await audit();
  assert.equal(capAudit.rows.length, cloned.rows.length + synthetic * 2);
  assert.equal(capAudit.rows[cloned.rows.length].previous_hash, cloned.tip);
  assert.equal((await ask())?.result, 'fsbo_search_quota_exceeded');
  const blocked = await direct();
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get('retry-after'), '86400');
  assert.equal(attempts(), 0);
  const { rows: [{ remaining_ms: remaining }] } = await pool.query(
    "SELECT (EXTRACT(EPOCH FROM ($1::timestamptz + interval '1 day' - statement_timestamp())) * 1000)::float8 AS remaining_ms", [boundary]);
  assert.ok(remaining > 0 && remaining <= 25_000, 'expiry probe must straddle the 24-hour cutoff');
  await delay(Math.ceil(remaining) + 250);
  const opened = await counters(pool);
  assert.equal(opened.daily, 199);
  assert.equal(opened.minute, 0);
  const expired = await audit();
  assert.equal(expired.rows.length, capAudit.rows.length);
  assert.equal(expired.tip, capAudit.tip);
  return { cloned, capped, opened, expired, blockedStatus: blocked.status };
}

export async function verifyDailyReset({ pool, audit, ask, direct, attempts, waitForClearMinute, race, pair }) {
  const { cloned, capped, opened, expired, blockedStatus } = await prepareFinalDailySlot({ pool, audit, ask, direct, attempts, waitForClearMinute });
  const concurrentRequests = pair ? 2 : race ? 8 : 1;
  let blockedWhileMockPending = 0;
  const paired = pair ? await pair() : null;
  const replies = paired ? paired.map(replica => replica.reply) : await Promise.all(Array.from({ length: concurrentRequests }, async () => {
    const reply = await ask();
    if (race?.mockPending() && reply?.result === 'fsbo_search_quota_exceeded') {
      blockedWhileMockPending++;
      if (blockedWhileMockPending === concurrentRequests - 1) race.releaseMock();
    }
    return reply;
  }));
  const admitted = replies.filter(reply => reply?.result === 'fsbo_research');
  const quotaBlocked = replies.filter(reply => reply?.result === 'fsbo_search_quota_exceeded').length;
  assert.equal(admitted.length, 1);
  assert.equal(quotaBlocked, concurrentRequests - 1);
  if (race) assert.ok(blockedWhileMockPending > 0, 'a losing request must overlap the winning mock search');
  const [found] = admitted;
  assert.equal(found.candidates.length, 5);
  const mockAttempts = paired ? paired.reduce((sum, replica) => sum + replica.mockAttempts, 0) : attempts();
  assert.equal(mockAttempts, 1);
  const renewed = await counters(pool);
  assert.equal(renewed.daily, 200);
  assert.equal(renewed.minute, 1);
  const final = await audit();
  const additions = final.rows.slice(expired.rows.length);
  assert.deepEqual(additions.map(row => row.phase), ['started', 'finished']);
  const [reservation, outcome] = additions;
  assert.equal(outcome.event.requestId, reservation.event.requestId);
  assert.ok(outcome.event.ok && outcome.event.result === 'fsbo_research');
  assert.equal(reservation.previous_hash, expired.tip);
  assert.equal(outcome.previous_hash, reservation.event_hash);
  assert.equal(final.tip, outcome.event_hash);
  return { clonedTip: cloned.tip, clonedRows: cloned.rows.length, dailyAtCap: capped.daily,
    minuteAtCap: capped.minute, dailyAfterExpiry: opened.daily, minuteAfterExpiry: opened.minute,
    dailyAfterSearch: renewed.daily, minuteAfterSearch: renewed.minute, chatBlockedBeforeExpiry: true,
    directStatusBeforeExpiry: blockedStatus, avaChatResult: found.result, candidates: found.candidates.length,
    concurrentRequests, admitted: admitted.length, quotaBlocked, blockedWhileMockPending, mockAttempts,
    ...(paired ? { replicas: paired.map(({ reply, ...replica }) => ({ ...replica, result: reply.result })) } : {}),
    fixtureRowsBefore: expired.rows.length, fixtureRowsAfter: final.rows.length,
    fixtureAuditTipBefore: expired.tip, fixtureAuditTipAfter: final.tip, fixtureAuditChainVerified: true,
    appended: additions.map(row => ({ id: row.id, phase: row.phase, previous: row.previous_hash, hash: row.event_hash })) };
}
