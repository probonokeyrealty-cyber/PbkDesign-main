import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { writeSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { hashFsboAuditEntry } from './ava-fsbo-governance.mjs';
import { connectFsboRestartHandoff } from './fsbo-render-restart-handoff.mjs';
import { dailyChildFlag, isDailyFixtureDatabase, runDailyQuotaInDisposableDatabase, verifyDailyQuota, verifyDailyReset } from './fsbo-render-daily-quota.mjs';
import { prepareReplicaRace, runHostedReplicaRace } from './fsbo-render-replica-race.mjs';
import { prepareCrashParticipant, runHostedReplicaCrashRace } from './fsbo-render-replica-crash.mjs';
import { fsboMockPayload, fsboMockUrl, validFsboToken } from './fixtures/ava-fsbo-staging-contract.mjs';

async function run() {
  const env = process.env;
  const dailyChild = process.argv.includes(dailyChildFlag);
  assert.ok(!dailyChild || typeof process.send === 'function', 'fixture must be forked by the staging runner');
  const testToken = env.PBK_FSBO_FEED_TOKEN;
  const apiKey = env.PBK_BRIDGE_API_KEY;
  const teamPasscode = env.PBK_TEAM_PASSCODE;
  const databaseUrl = env.PBK_FSBO_STAGING_DATABASE_URL;
  const databaseHost = env.PBK_FSBO_STAGING_DATABASE_HOST;
  const revision = env.RENDER_GIT_COMMIT;
  const dailyProbe = /^[a-f0-9]{40}$/.test(revision) && env.PBK_FSBO_DAILY_QUOTA_PROBE;
  const raceProbe = dailyProbe === `${revision}:race`;
  const pairMode = typeof dailyProbe === 'string' ? /^(?:[a-f0-9]{40}):(pair|crash):(\d{13})$/.exec(dailyProbe) : null;
  const pairExpiry = dailyProbe && pairMode && dailyProbe.startsWith(`${revision}:`) ? Number(pairMode[2]) : 0;
  const pairProbe = Number.isSafeInteger(pairExpiry) && pairExpiry > Date.now() && pairExpiry <= Date.now() + 900_000;
  const crashProbe = pairProbe && pairMode[1] === 'crash';
  const crashBoot = crashProbe ? dailyChild ? env.PBK_FSBO_CRASH_PROBE_BOOT : randomUUID() : null;
  const launchEnv = pairProbe && !dailyChild ? { ...env } : null;
  const pairRole = pairProbe && dailyChild && !crashProbe ? env.PBK_FSBO_REPLICA_PROBE_ROLE : null;
  const resetProbe = pairProbe || raceProbe || dailyProbe === `${revision}:reset`;
  const verifyDailyOnBoot = resetProbe || dailyProbe === revision;
  assert.ok(!dailyChild || verifyDailyOnBoot, 'staging fixture requires a matching revision');
  const instance = env.RENDER_INSTANCE_ID;
  const healthPort = Number(env.PORT || 10000);
  assert.ok(env.RENDER === 'true' && env.RENDER_SERVICE_NAME === 'pbk-fsbo-mock-staging' &&
    env.RENDER_SERVICE_TYPE === 'pserv' && env.RENDER_GIT_BRANCH === 'codex/fsbo-render-staging-20261202', 'wrong Render service');
  assert.ok(/^srv-dc882uutlv9c73en6rgg-[a-z0-9-]+$/.test(instance), 'wrong Render instance');
  assert.ok(env.PBK_FSBO_ENABLED === 'false' && env.PBK_FSBO_FEED_URL === fsboMockUrl, 'mock-only configuration required');
  assert.ok([testToken, apiKey, teamPasscode].every(validFsboToken) && new Set([testToken, apiKey, teamPasscode]).size === 3,
    'distinct staging secrets required');
  const database = new URL(databaseUrl);
  assert.ok(/^dpg-[a-z0-9]+-[a-z]$/.test(databaseHost) && database.hostname === databaseHost &&
    (dailyChild ? isDailyFixtureDatabase(database.pathname.slice(1)) : database.pathname === '/pbk_fsbo_staging') &&
    decodeURIComponent(database.username) === 'fsbo_staging', 'wrong staging database');
  const bridgePort = dailyChild && pairProbe ? 17887 : 17886;
  assert.ok(Number.isInteger(healthPort) && healthPort > 1024 && healthPort <= 65535 && ![17886, 17887].includes(healthPort), 'invalid health port');
  assert.ok(!dailyChild || !pairProbe || crashProbe || ['leader', 'peer'].includes(pairRole), 'wrong replica fixture role');
  assert.ok(!crashProbe || /^[a-f0-9-]{36}$/.test(crashBoot), 'wrong crash probe boot identifier');
  if (crashProbe && dailyChild) process.on('disconnect', () => process.exit(86));

  const migrate = url => execFileSync(process.execPath, ['scripts/apply-supabase-migrations.mjs'], {
    stdio: 'inherit', timeout: 120_000,
    env: {
      PBK_MIGRATION_DATABASE_URL: url, PBK_MIGRATION_TARGET: 'render', PBK_MIGRATION_EXPECT_HOST: databaseHost,
      PBK_MIGRATION_APPLY: 'true',
      PBK_MIGRATION_ALLOWLIST: '20261201150000_pbk_advisory_tool_registry.sql,20261202153000_pbk_fsbo_governance.sql',
    },
  });

  if (!dailyChild) migrate(databaseUrl);
  const tls = { connectionString: databaseUrl, ssl: { rejectUnauthorized: false } };
  const handoff = dailyChild ? null : await connectFsboRestartHandoff(new pg.Client(tls), { instance, revision });
  // Wait for the predecessor to fill the minute window before starting the bridge.
  const predecessor = pairProbe ? null : await handoff?.request();
  const dailyProof = dailyChild || pairProbe || predecessor || !verifyDailyOnBoot ? null : await runDailyQuotaInDisposableDatabase({
    databaseUrl, env, entry: fileURLToPath(import.meta.url), migrate,
  });

  // Do not inherit cloud/provider configuration into the bridge.
  const stateDir = await mkdtemp(join(tmpdir(), 'pbk-fsbo-stage-'));
  const nativeFetch = globalThis.fetch;
  let mockStatus = 200;
  let attempts = 0;
  let pendingMocks = 0;
  let crashInsideMock;
  const mockGate = dailyChild && raceProbe ? Promise.withResolvers() : null;
  globalThis.fetch = async (input, options) => {
    const url = new URL(String(input));
    if (url.origin + url.pathname !== fsboMockUrl) throw new Error('Staging HTTP egress denied');
    assert.equal(options?.method, 'GET');
    assert.ok(options?.headers?.authorization === 'Bearer ' + testToken, 'mock token mismatch');
    attempts++;
    if (crashProbe && dailyChild) {
      assert.ok(crashInsideMock, 'crash fixture has not joined the race');
      return crashInsideMock();
    }
    if (mockGate) {
      pendingMocks++;
      try { await Promise.race([mockGate.promise, delay(3000, undefined, { signal: options.signal })]); }
      finally { pendingMocks--; }
    }
    if (pairRole) await delay(1500, undefined, { signal: options.signal });
    return mockStatus === 200 ? Response.json(fsboMockPayload()) : new Response(null, { status: mockStatus });
  };
  const allowed = {
    PATH: env.PATH, HOME: env.HOME, BUILD_REVISION: revision || 'fsbo-staging',
    PBK_OPENCLAW_PORT: String(bridgePort), PBK_OPENCLAW_HOST: '127.0.0.1', PBK_OPENCLAW_STATE_DIR: stateDir,
    PBK_FSBO_ENABLED: 'true', PBK_FSBO_FEED_URL: fsboMockUrl, PBK_FSBO_FEED_TOKEN: testToken,
    PBK_BRIDGE_API_KEY: apiKey, PBK_TEAM_PASSCODE: teamPasscode, PBK_DATABASE_URL: databaseUrl,
    PBK_PUBLIC_AVA_CHAT_ENABLED: 'false', PBK_TELEMETRY_ENABLED: 'false',
  };
  for (const key of Object.keys(env)) if (!Object.hasOwn(allowed, key)) delete env[key];
  for (const [key, value] of Object.entries(allowed)) if (value !== undefined) env[key] = value;
  await import('./openclaw-local-server.mjs');

  const origin = `http://127.0.0.1:${bridgePort}`;
  const founder = { authorization: 'Bearer ' + apiKey };
  const call = (path, options) => nativeFetch(origin + path, { ...options, signal: AbortSignal.timeout(6000) });
  const health = async () => {
    const result = await call('/api/tools/fsbo_search/health', { headers: founder });
    assert.equal(result.status, 200);
    return result.json();
  };
  const deadline = Date.now() + 60_000;
  for (;;) {
    try { await health(); break; }
    catch (error) { if (Date.now() >= deadline) throw error; await delay(250); }
  }
  const pool = new pg.Pool({ ...tls, max: 1 });
  const listen = () => createServer((request, response) => {
    const ready = request.method === 'GET' && request.url === '/healthz';
    response.writeHead(ready ? 200 : 404, { 'content-type': 'application/json' });
    response.end(JSON.stringify(ready ? { ok: true, mode: 'mock-only' } : { ok: false }));
  }).listen(healthPort, '0.0.0.0');
  const audit = async () => {
    const { rows } = await pool.query(`SELECT id, event, previous_hash, event_hash, phase,
      EXTRACT(EPOCH FROM (statement_timestamp() - created_at))::double precision * 1000 AS age_ms
      FROM pbk_governance.fsbo_audit ORDER BY id`);
    let tip = null;
    for (const row of rows) {
      assert.equal(row.previous_hash, tip);
      assert.equal(hashFsboAuditEntry(tip, row.event), row.event_hash);
      assert.ok(![testToken, apiKey, teamPasscode].some(secret => JSON.stringify(row).includes(secret)), 'secret in audit');
      tip = row.event_hash;
    }
    const active = rows.filter(row => row.phase === 'started' && row.age_ms < 60_000);
    return { rows, tip, active, oldestAgeMs: active[0]?.age_ms ?? null };
  };
  try {
    const ask = async () => {
      const payload = Buffer.from(JSON.stringify({ role: 'team', actor: 'FSBO mock verifier',
        expiresAt: Date.now() + 120_000, nonce: randomUUID() })).toString('base64url');
      const signature = createHmac('sha256', apiKey + ':' + teamPasscode).update(payload).digest('base64url');
      const response = await call('/api/assistant/chat', { method: 'POST',
        headers: { 'x-pbk-team-token': `${payload}.${signature}`, 'content-type': 'application/json' },
        body: JSON.stringify({ message: 'Find FSBO in ZIP 90221' }) });
      assert.equal(response.status, 200);
      const result = await response.json();
      assert.ok(![testToken, apiKey, teamPasscode].some(secret => JSON.stringify(result).includes(secret)), 'secret in response');
      return result.toolResult;
    };
    const direct = () => call('/api/tools/fsbo_search', { method: 'POST',
      headers: { ...founder, 'content-type': 'application/json' }, body: '{"zip":"90221"}' });
    const waitForClearMinute = async snapshot => {
      const last = snapshot.rows.at(-1);
      const ms = last ? Math.max(0, 60_000 - last.age_ms) : 0;
      if (ms > 0) await delay(Math.ceil(ms) + 250);
    };
    if (dailyChild) {
      const verify = resetProbe ? verifyDailyReset : verifyDailyQuota;
      const paired = pairRole ? await prepareReplicaRace({ pool, role: pairRole, instance, ask, attempts: () => attempts }) : null;
      const sendParent = message => new Promise((resolve, reject) => process.send(message,
        error => error ? reject(error) : resolve()));
      let proof;
      if (crashProbe) {
        const participant = await prepareCrashParticipant({ pool, instance, boot: crashBoot, audit, ask, direct,
          attempts: () => attempts, waitForClearMinute, cutWinningReplica: winner =>
            sendParent({ type: 'fsbo-crash-winning-replica', winner }) });
        crashInsideMock = participant.enterMock;
        proof = await participant.run();
      } else {
        proof = paired?.peerReceipt ? paired : await verify({ pool, audit, ask, direct, attempts: () => attempts,
          waitForClearMinute, pair: paired?.pair, race: mockGate ? { mockPending: () => pendingMocks > 0, releaseMock: mockGate.resolve } : null });
      }
      await sendParent({ type: 'fsbo-daily-proof', proof });
      process.exit(0);
    }
    const serveHandoff = () => {
      handoff.serve(async target => {
        await waitForClearMinute(await audit());
        const previous = await audit();
        const previousAttempts = attempts;
        for (let i = 0; i < 6; i++) assert.equal((await ask())?.result, 'fsbo_research');
        assert.equal(attempts - previousAttempts, 6);
        const armed = await audit();
        assert.equal(armed.active.length, 6);
        assert.equal(armed.rows.length, previous.rows.length + 12);
        const proof = { revision, instance, target, reservations: armed.active.map(row => row.id),
          auditRows: armed.rows.length, auditTip: armed.tip };
        console.log('FSBO_RESTART_WINDOW_ARMED ' + JSON.stringify(proof));
        return proof;
      });
      listen().once('listening', () => console.log('FSBO_RESTART_WINDOW_READY ' + JSON.stringify({ revision, instance })));
    };
    if (pairProbe) {
      const baseline = await audit();
      serveHandoff();
      if (crashProbe) {
        console.log('FSBO_CRASH_PROBE_READY ' + JSON.stringify({ revision, instance, boot: crashBoot }));
        void runHostedReplicaCrashRace({ databaseUrl, env: launchEnv, entry: fileURLToPath(import.meta.url), migrate,
          key: dailyProbe, boot: crashBoot, onCrash: winner => {
            assert.equal(winner.instance, instance);
            assert.equal(winner.boot, crashBoot);
            assert.equal(winner.phase, 'started');
            assert.equal(winner.mockAttempts, 1);
            writeSync(1, 'FSBO_WINNER_CUT_DURING_MOCK ' + JSON.stringify({ revision, ...winner }) + '\n');
            process.exit(86);
          } }).then(proof => {
          const marker = proof.survivor ? 'FSBO_CRASH_RACE_VERIFIED' : 'FSBO_CRASH_REPLACEMENT_VERIFIED';
          console.log(marker + ' ' + JSON.stringify({ revision, instance, ...proof }));
        }).catch(error => console.error('FSBO_CRASH_PROBE_FAILED', error.name,
          error?.stack?.split('\n').find(line => /\s+at /.test(line))));
        return;
      }
      console.log('FSBO_REPLICA_PROBE_READY ' + JSON.stringify({ revision, instance }));
      void runHostedReplicaRace({ databaseUrl, env: launchEnv, entry: fileURLToPath(import.meta.url), migrate,
        pairKey: dailyProbe }).then(async ({ role, proof }) => {
        const after = await audit();
        assert.equal(after.rows.length, baseline.rows.length);
        assert.equal(after.tip, baseline.tip);
        const marker = role === 'leader' ? 'FSBO_DAILY_REPLICA_RACE_VERIFIED' : 'FSBO_DAILY_REPLICA_PEER_VERIFIED';
        console.log(marker + ' ' + JSON.stringify({ revision, instance, ...proof,
          ...(role === 'leader' ? { disposableDatabaseDropped: true } : {}) }));
      }).catch(error => console.error('FSBO_REPLICA_PROBE_FAILED', error.name,
        error?.stack?.split('\n').find(line => /\s+at /.test(line))));
      return;
    }
    const inherited = await audit();
    if (dailyProof) {
      assert.equal(inherited.tip, dailyProof.stagingTip);
      assert.equal(inherited.rows.length, dailyProof.stagingRows);
      const marker = raceProbe ? 'FSBO_DAILY_RACE_VERIFIED' : resetProbe ? 'FSBO_DAILY_RESET_VERIFIED' : 'FSBO_DAILY_WINDOW_VERIFIED';
      console.log(marker + ' ' + JSON.stringify({ revision, instance, ...dailyProof, disposableDatabaseDropped: true }));
      serveHandoff();
      return;
    }
    if (predecessor) {
      assert.equal(predecessor.target, instance);
      assert.notEqual(predecessor.instance, instance);
      assert.equal(inherited.active.length, 6);
      assert.ok(inherited.oldestAgeMs < 57_000, 'probe must run within the original quota window');
      assert.deepEqual(inherited.active.map(row => row.id), predecessor.reservations);
      assert.equal(inherited.rows.length, predecessor.auditRows);
      assert.equal(inherited.tip, predecessor.auditTip);
      assert.equal((await ask())?.result, 'fsbo_search_quota_exceeded');
      const result = await direct();
      assert.equal(result.status, 429);
      assert.equal(result.headers.get('retry-after'), '60');
      assert.equal(attempts, 0, 'inherited quota must block requests before the mock feed');
      const unchanged = await audit();
      assert.deepEqual(unchanged.active.map(row => row.id), inherited.active.map(row => row.id));
      assert.equal(unchanged.rows.length, inherited.rows.length);
      assert.equal(unchanged.tip, inherited.tip);
      console.log('FSBO_RESTART_WINDOW_VERIFIED ' + JSON.stringify({ revision, instance, predecessor: predecessor.instance,
        reservations: unchanged.active.map(row => row.id), oldestAgeMs: Math.ceil(unchanged.oldestAgeMs),
        chatQuotaBlocked: true, directQuotaStatus: result.status, mockAttempts: attempts,
        auditRows: unchanged.rows.length, auditTip: unchanged.tip, auditChainVerified: true }));
      serveHandoff();
      return;
    }

    const lastRow = inherited.rows.at(-1);
    await waitForClearMinute(inherited);
    const priorReservations = inherited.rows.filter(row => row.phase === 'started').slice(-6);
    const hadFullMinute = priorReservations.length === 6 && priorReservations[0].age_ms - priorReservations[5].age_ms < 60_000;
    if (hadFullMinute) {
      const cleared = await audit();
      assert.equal(cleared.active.length, 0, 'the old minute window must have fully expired');
      assert.equal(cleared.rows.length, inherited.rows.length);
      assert.equal(cleared.tip, inherited.tip);
      const found = await ask();
      assert.equal(found?.result, 'fsbo_research');
      assert.equal(found.candidates.length, 5);
      assert.equal(found.received, 6);
      assert.equal(attempts, 1);
      const updated = await audit();
      const additions = updated.rows.slice(cleared.rows.length);
      assert.deepEqual(additions.map(row => row.phase), ['started', 'finished']);
      const [reservation, outcome] = additions;
      assert.deepEqual(updated.active.map(row => row.id), [reservation.id]);
      assert.equal(outcome.event.requestId, reservation.event.requestId);
      assert.ok(outcome.event.ok && outcome.event.result === 'fsbo_research');
      assert.equal(reservation.previous_hash, cleared.tip);
      assert.equal(outcome.previous_hash, reservation.event_hash);
      assert.equal(updated.tip, outcome.event_hash);
      console.log('FSBO_EXPIRED_WINDOW_VERIFIED ' + JSON.stringify({ revision, instance,
        priorReservations: priorReservations.map(row => row.id), activeBefore: cleared.active.length,
        avaChatResult: found.result, candidates: found.candidates.length, mockAttempts: attempts,
        auditRowsBefore: cleared.rows.length, auditRowsAfter: updated.rows.length, priorAuditTip: cleared.tip,
        appended: additions.map(row => ({ id: row.id, phase: row.phase, previous: row.previous_hash, hash: row.event_hash })),
        auditTip: updated.tip, auditChainVerified: true }));
      serveHandoff();
      return;
    }
    const initialHealth = (await health()).status;
    assert.ok(['unverified', 'healthy', 'degraded'].includes(initialHealth), 'governance not ready');
    const found = await ask();
    assert.equal(found?.result, 'fsbo_research');
    assert.equal(found.candidates.length, 5);
    assert.equal(found.received, 6);
    assert.equal((await health()).status, 'healthy');
    mockStatus = 503;
    assert.equal((await ask())?.result, 'fsbo_feed_unavailable');
    const degraded = await health();
    assert.equal(degraded.status, 'degraded');
    assert.equal(degraded.lastHttpStatus, 503);
    mockStatus = 200;
    for (let i = 0; i < 4; i++) assert.equal((await ask())?.result, 'fsbo_research');
    assert.equal((await health()).status, 'healthy');
    assert.equal((await ask())?.result, 'fsbo_search_quota_exceeded');
    const limited = await direct();
    assert.equal(limited.status, 429);
    assert.equal(limited.headers.get('retry-after'), '60');
    assert.equal(attempts, 6);
    const armed = await audit();
    const recorded = armed.rows.filter(row => BigInt(row.id) > BigInt(lastRow?.id ?? 0));
    assert.equal(recorded.length, 12);
    assert.equal(recorded.filter(row => row.event.type === 'fsbo.search').length, 6);
    assert.equal(recorded.filter(row => row.event.httpStatus === 503).length, 1);
    const evidence = { revision, mode: 'mock-only', initialHealth, health: ['healthy', 'degraded', 'healthy'],
      mockAttempts: attempts, chatQuotaBlocked: true, directQuotaStatus: 429, auditRows: recorded.length, auditChainVerified: true };
    console.log('FSBO_STAGING_VERIFIED ' + JSON.stringify(evidence));
    serveHandoff();
  } catch (error) {
    await pool.end();
    throw error;
  }
}

run().catch(error => {
  // Avoid serializing error values that could carry test credentials.
  console.error('FSBO_STAGING_FAILED', error?.name, error?.stack?.split('\n').find(line => /\s+at /.test(line)));
  process.exit(1);
});
