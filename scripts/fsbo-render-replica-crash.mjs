import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const table = 'pbk_governance.fsbo_replica_crash_probe';
const waitMs = 210_000;

async function until(read, timeout, failure) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await read();
    if (value) return value;
    await delay(100);
  }
  throw new Error(failure);
}

export async function runHostedReplicaCrashRace({ databaseUrl, env, entry, migrate, key, boot, onCrash }) {
  const { default: pg } = await import('pg');
  const { isDailyFixtureDatabase, copyAudit, snapshot, runDailyFixtureChild } = await import('./fsbo-render-daily-quota.mjs');
  const clientFor = url => new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  const canonical = new URL(databaseUrl);
  assert.equal(canonical.hostname, 'dpg-dc881l6c6qcc7397mmjg-a');
  assert.equal(canonical.pathname, '/pbk_fsbo_staging');
  const name = 'pbk_fsbo_daily_probe_' + createHash('sha256').update(key).digest('hex').slice(0, 20);
  assert.ok(isDailyFixtureDatabase(name));
  const probe = new URL(canonical);
  probe.pathname = '/' + name;
  const source = clientFor(canonical.href);
  const lock = 'hashtext($1), 130072';
  const drop = () => source.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  let ownsTest = false;
  await source.connect();
  try {
    const before = await snapshot(source);
    assert.ok(before.tip);
    await source.query(`SELECT pg_advisory_lock(${lock})`, [key]);
    try {
      const found = await source.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
      if (!found.rowCount) {
        await source.query(`CREATE DATABASE "${name}"`);
        ownsTest = true;
        migrate(probe.href);
        const target = clientFor(probe.href);
        await target.connect();
        try {
          await copyAudit(target, before.rows);
          assert.equal((await snapshot(target)).tip, before.tip);
          await target.query(`CREATE TABLE ${table} (key text PRIMARY KEY, data jsonb NOT NULL)`);
        } finally { await target.end(); }
      } else ownsTest = true;
    } finally { await source.query(`SELECT pg_advisory_unlock(${lock})`, [key]); }
    const proof = await runDailyFixtureChild(entry, { ...env, PBK_FSBO_CRASH_PROBE_BOOT: boot }, probe.href, 360_000, onCrash);
    const after = await snapshot(source);
    assert.deepEqual(after.rows, before.rows);
    if (proof.survivor) {
      assert.equal(proof.clonedRows, before.rows.length);
      assert.equal(proof.clonedTip, before.tip);
      await drop();
      return { ...proof, stagingRows: after.rows.length, stagingTip: after.tip, stagingAuditUnchanged: true, disposableDatabaseDropped: true };
    }
    assert.ok(proof.replacement);
    return proof;
  } catch (error) {
    if (ownsTest) await drop();
    throw error;
  } finally { await source.end(); }
}

export function assertInterruptedAudit(baseline, view) {
  assert.equal(view.rows.length, baseline.auditRows + 1);
  const reservation = view.rows.at(-1);
  assert.equal(reservation.phase, 'started');
  assert.equal(reservation.event.type, 'fsbo.search.started');
  assert.equal(reservation.previous_hash, baseline.auditTip);
  assert.equal(reservation.event_hash, view.tip);
  return { auditRows: view.rows.length, auditTip: view.tip, reservationId: reservation.id, phase: reservation.phase };
}

export async function prepareCrashParticipant({ pool, instance, boot, audit, ask, direct, attempts, waitForClearMinute, cutWinningReplica }) {
  const { counters, prepareFinalDailySlot } = await import('./fsbo-render-daily-quota.mjs');
  const publish = (key, data, client = pool) => client.query(`INSERT INTO ${table} (key,data) VALUES ($1,$2)`, [key, data]);
  const read = async (key, client = pool) => (await client.query(`SELECT data FROM ${table} WHERE key = $1`, [key])).rows[0]?.data;
  const now = async () => (await pool.query('SELECT extract(epoch FROM clock_timestamp())::float8 * 1000 AS ms')).rows[0].ms;
  const here = { instance, boot };
  const registration = await pool.connect();
  let role;
  try {
    await registration.query('BEGIN');
    await registration.query('SELECT pg_advisory_xact_lock(1179861583, 130073)');
    const cut = await read('cut', registration);
    if (cut) {
      assert.notEqual(cut.boot, boot);
      assert.notEqual((await read('loser', registration)).boot, boot);
      role = 'replacement';
    } else role = await read('ready:leader', registration) ? 'peer' : 'leader';
    await publish(`ready:${role}`, here, registration);
    await registration.query('COMMIT');
  } catch (error) {
    await registration.query('ROLLBACK');
    throw error;
  } finally { registration.release(); }

  let startedAt;
  const blocked = async () => {
    assert.equal((await ask())?.result, 'fsbo_search_quota_exceeded');
    assert.equal(attempts(), 0);
  };
  return {
    async enterMock() {
      assert.notEqual(role, 'replacement');
      assert.ok(startedAt, 'mock entry must follow race release');
      assert.equal(attempts(), 1);
      const baseline = await read('release');
      const reserved = assertInterruptedAudit(baseline, await audit());
      assert.equal((await counters(pool)).daily, 200);
      const winner = { ...here, ...reserved, startedAt, enteredAt: await now(), mockAttempts: 1 };
      await publish('winner', winner);
      const loser = await until(() => read('loser'), 3500, 'Peer was not blocked while the winner was in flight');
      assert.notEqual(loser.instance, instance);
      assert.ok(loser.startedAt <= winner.enteredAt + 1500 && winner.startedAt < loser.finishedAt);
      await publish('cut', { ...winner, cutAt: await now() });
      await cutWinningReplica(winner);
      return new Promise(() => {});
    },
    async run() {
      if (role === 'replacement') {
        const cut = await read('cut');
        const baseline = await read('release');
        const before = assertInterruptedAudit(baseline, await audit());
        assert.equal(before.auditTip, cut.auditTip);
        assert.equal((await counters(pool)).daily, 200);
        await blocked();
        const after = assertInterruptedAudit(baseline, await audit());
        assert.deepEqual(after, before);
        const replacement = { ...here, ...after, originalBoot: cut.boot, daily: 200, quotaBlocked: true, mockAttempts: 0,
          verifiedAt: await now() };
        await publish('replacement', replacement);
        return { replacement };
      }
      if (role === 'leader') {
        const peer = await until(() => read('ready:peer'), waitMs, 'Second replica did not join the crash test');
        assert.notEqual(peer.instance, instance);
        const { expired, cloned } = await prepareFinalDailySlot({ pool, audit, ask, direct, attempts, waitForClearMinute });
        await publish('release', { at: await now() + 1000, auditRows: expired.rows.length, auditTip: expired.tip,
          clonedRows: cloned.rows.length, clonedTip: cloned.tip });
      }
      const baseline = await until(() => read('release'), waitMs, 'Crash race was not released');
      await delay(Math.max(0, Math.ceil(baseline.at - await now())));
      startedAt = await now();
      await blocked();
      const survivor = { ...here, startedAt, finishedAt: await now(), mockAttempts: 0, quotaBlocked: true };
      const winner = await until(() => read('winner'), 2500, 'The competing replica did not reach the mock feed');
      assert.notEqual(winner.instance, instance);
      await publish('loser', survivor);
      const replacement = await until(() => read('replacement'), waitMs, 'Render did not restart the winning replica in time');
      const cut = await read('cut');
      assert.equal(cut.boot, winner.boot);
      assert.notEqual(replacement.boot, cut.boot);
      assert.notEqual(replacement.boot, boot);
      assert.equal(replacement.originalBoot, cut.boot);
      assert.ok(replacement.quotaBlocked && replacement.mockAttempts === 0);
      assert.ok(replacement.verifiedAt > cut.cutAt);
      assert.equal((await counters(pool)).daily, 200);
      await blocked();
      const result = assertInterruptedAudit(baseline, await audit());
      assert.equal(result.auditTip, winner.auditTip);
      assert.equal(result.auditTip, replacement.auditTip);
      assert.equal(result.reservationId, winner.reservationId);
      return { winner: cut, survivor: { ...survivor, retryBlocked: true, retriedAt: await now() }, replacement,
        concurrentRequests: 2, mockAttempts: 1, dailyAfterRestart: 200, fixtureRowsBefore: baseline.auditRows,
        fixtureAuditTipBefore: baseline.auditTip, fixtureAudit: result, fixtureAuditChainVerified: true,
        clonedRows: baseline.clonedRows, clonedTip: baseline.clonedTip, fabricatedOutcome: false };
    },
  };
}
