import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const table = 'pbk_governance.fsbo_replica_probe';
const peerTimeout = 210_000;

async function until(read, ms, failure) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const value = await read();
    if (value) return value;
    await delay(150);
  }
  throw new Error(failure);
}

export async function runHostedReplicaRace({ databaseUrl, env, entry, migrate, pairKey }) {
  const { default: pg } = await import('pg');
  const { isDailyFixtureDatabase, runDailyFixtureChild, runDailyQuotaInDisposableDatabase } = await import('./fsbo-render-daily-quota.mjs');
  const clientFor = url => new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  const canonical = new URL(databaseUrl);
  assert.equal(canonical.pathname, '/pbk_fsbo_staging');
  assert.equal(canonical.hostname, 'dpg-dc881l6c6qcc7397mmjg-a');
  const databaseName = 'pbk_fsbo_daily_probe_' + createHash('sha256').update(pairKey).digest('hex').slice(0, 20);
  assert.ok(isDailyFixtureDatabase(databaseName));
  const election = clientFor(databaseUrl);
  await election.connect();
  const start = (url, role) => runDailyFixtureChild(entry, { ...env, PBK_FSBO_REPLICA_PROBE_ROLE: role }, url, 275_000);
  try {
    const { rows: [{ leader }] } = await election.query('SELECT pg_try_advisory_lock(hashtext($1), 130071) AS leader', [pairKey]);
    if (leader) {
      const proof = await runDailyQuotaInDisposableDatabase({ databaseUrl, env, entry, migrate, databaseName,
        runProbe: async url => {
          const control = clientFor(url);
          await control.connect();
          try { await control.query(`CREATE TABLE ${table} (key text PRIMARY KEY, data jsonb NOT NULL)`); }
          finally { await control.end(); }
          return start(url, 'leader');
        },
      });
      return { role: 'leader', proof };
    }

    const probe = new URL(canonical);
    probe.pathname = '/' + databaseName;
    await until(async () => {
      const { rowCount } = await election.query('SELECT 1 FROM pg_database WHERE datname = $1', [databaseName]);
      if (!rowCount) return false;
      const control = clientFor(probe.href);
      try {
        await control.connect();
        const { rows: [{ ready }] } = await control.query('SELECT to_regclass($1) IS NOT NULL AS ready', [table]);
        return ready;
      } catch (error) {
        if (error.code === '3D000') return false;
        throw error;
      } finally { await control.end(); }
    }, peerTimeout, 'Replica scratch database did not become ready');
    return { role: 'peer', proof: await start(probe.href, 'peer') };
  } finally { await election.end(); }
}

export async function prepareReplicaRace({ pool, role, instance, ask, attempts }) {
  assert.ok(['leader', 'peer'].includes(role));
  const publish = (key, data) => pool.query(`INSERT INTO ${table} (key, data) VALUES ($1,$2)`, [key, data]);
  const read = async key => (await pool.query(`SELECT data FROM ${table} WHERE key = $1`, [key])).rows[0]?.data;
  const now = async () => (await pool.query('SELECT extract(epoch FROM clock_timestamp())::float8 * 1000 AS ms')).rows[0].ms;
  const readyKey = `ready:${role}`;
  await publish(readyKey, { instance });
  const execute = async release => {
    await delay(Math.max(0, Math.ceil(release.at - await now())));
    const startedAt = await now();
    const reply = await ask();
    const finishedAt = await now();
    return { role, instance, startedAt, finishedAt, mockAttempts: attempts(), reply: { result: reply?.result,
      ...(reply?.candidates ? { candidates: reply.candidates.map(() => true) } : {}) } };
  };
  if (role === 'peer') {
    const release = await until(() => read('release'), peerTimeout, 'Replica release was not received');
    assert.notEqual(release.leader, instance);
    const result = await execute(release);
    await publish('result:peer', result);
    return { peerReceipt: { instance, result: result.reply.result, mockAttempts: result.mockAttempts } };
  }
  const peer = await until(() => read('ready:peer'), peerTimeout, 'Second Render replica did not join');
  assert.notEqual(peer.instance, instance);
  return { pair: async () => {
    const release = { at: await now() + 1000, leader: instance };
    await publish('release', release);
    const [own, remote] = await Promise.all([execute(release), until(() => read('result:peer'), 15_000, 'Second replica did not report')]);
    assert.equal(remote.instance, peer.instance);
    assert.equal(remote.role, 'peer');
    assert.ok(own.startedAt < remote.finishedAt && remote.startedAt < own.finishedAt, 'replica requests must overlap');
    return [own, remote];
  } };
}
