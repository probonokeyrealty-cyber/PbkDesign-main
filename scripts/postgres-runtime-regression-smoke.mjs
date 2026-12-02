import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import Pool from 'pg-pool';
import { PGlite } from '@electric-sql/pglite';
import { withPgTransaction } from './skill-governance-store.mjs';
import { createCoalescedPersistence } from './background-persistence.mjs';
import { isRetryablePostgresSnapshotError, writePostgresStateSnapshot } from './postgres-state-snapshot.mjs';

// Run with node --test. Extract only database helpers; no bridge startup, .env, or sockets.
const source = readFileSync(new URL('./openclaw-local-server.mjs', import.meta.url), 'utf8');
const ast = ts.createSourceFile('bridge.mjs', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const functions = new Map(ast.statements.filter(ts.isFunctionDeclaration).map((node) => [node.name.text, node.getText(ast)]));
const pgConstants = ast.statements.filter((node) => ts.isVariableStatement(node)
  && node.declarationList.declarations.every((declaration) => declaration.name.getText(ast).startsWith('PG_')))
  .map((node) => node.getText(ast)).join('\n');
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const connectionError = () => Object.assign(new Error('Connection terminated unexpectedly'), { code: 'ECONNRESET' });

function load(context, names) {
  if (names.includes('persistStateToDb')) {
    load(context, ['writeStateToDb']);
    context.stateDbWriteQueue = createCoalescedPersistence({ persist: context.writeStateToDb });
  }
  for (const name of names) {
    assert.ok(functions.has(name), `Missing bridge function: ${name}`);
    vm.runInContext(functions.get(name), context);
  }
}

function runtime(t, {
  connectDelay = 0, queryDelay = 0, connectError = () => null,
  execute = () => ({ rows: [{ ok: 1 }], rowCount: 1 }),
  emitQueryError = false, env = {},
} = {}) {
  const acquired = new Set();
  const timers = new Set();
  const counters = { connections: 0, queries: 0, completions: 0, releases: 0, discarded: 0 };
  function later(callback, delay) {
    const timer = setTimeout(() => { timers.delete(timer); callback(); }, delay);
    timers.add(timer);
  }
  class IsolatedClient extends EventEmitter {
    constructor() {
      super();
      this._queryable = true;
      this._ending = false;
    }
    connect(callback) {
      const error = connectError(++counters.connections);
      later(() => callback(error), connectDelay);
    }
    query(sql, values, callback) {
      if (typeof values === 'function') { callback = values; values = undefined; }
      if (!callback) {
        return new Promise((resolve, reject) => {
          this.query(sql, values, (error, result) => error ? reject(error) : resolve(result));
        });
      }
      counters.queries += 1;
      later(() => {
        counters.completions += 1;
        let result;
        let error;
        try { result = execute(sql, values); }
        catch (caught) { error = caught; }
        if (error && emitQueryError) this.emit('error', error);
        callback(error, result);
      }, queryDelay);
    }
    end(callback) { this.emit('end'); callback?.(); }
    isConnected() { return true; }
  }
  class IsolatedPool extends Pool {
    constructor(options) {
      super({ ...options, Client: IsolatedClient });
      this.on('acquire', (client) => acquired.add(client));
      this.on('release', (error, client) => {
        acquired.delete(client);
        counters.releases += 1;
        if (error) counters.discarded += 1;
      });
    }
  }
  const context = vm.createContext({
    console: { warn() {}, error() {}, log() {} }, setTimeout, clearTimeout, Buffer, URL,
    process: { env: { PBK_PG_POOL_MAX: '1', PBK_PG_OPERATION_TIMEOUT_MS: '1000',
      PBK_PG_QUERY_RETRY_BASE_DELAY_MS: '50', PBK_STATE_PERSIST_RETRY_BASE_MS: '50', ...env } },
    IS_HOSTED: true, DATABASE_URL: 'postgres://isolated@localhost/never-connected', USE_SPLIT_SNAPSHOT: false,
    PgPool: IsolatedPool, __pgPool: null, postgresHealth: {},
    controlledExecution: { getStore: () => undefined },
    isoNow: () => new Date().toISOString(), sleep: pause,
    stateDbPersistWarned: false, activityLogPersistenceWarned: false,
    runtimeStateProvenance: {}, lastStateDbPersist: {},
    postgresJsonStringify: JSON.stringify, ensureActivityLogSchema: async () => {},
    isRetryablePostgresSnapshotError, writePostgresStateSnapshot,
  });
  vm.runInContext(pgConstants, context);
  load(context, ['markPostgresHealth', 'isBoundedPostgresOperationTimeout', 'isPostgresPoolPressureError',
    'isTransientPostgresConnectionError', 'getPostgresOperationTimeoutMs', 'createPostgresDeadlineError',
    'withPostgresOperationDeadline', 'withPostgresConnectionRetry', 'getPgPool',
    'getStatePersistRetryAttempts',
    'getStatePersistRetryDelayMs', 'queryPgRows']);
  context.getPostgresHealthMeta = () => context.postgresHealth;
  t.after(async () => {
    for (const timer of timers) clearTimeout(timer);
    for (const client of acquired) client.release(true);
    if (context.__pgPool) await context.__pgPool.end();
  });
  return { context, counters, pool: context.getPgPool() };
}

test('promise query preserves result and releases its client', async (t) => {
  const { pool, counters } = runtime(t);
  const result = await pool.query('SELECT 1');
  assert.equal(result.rows[0].ok, 1);
  assert.equal(pool.idleCount, 1);
  assert.equal(counters.releases, 1);
});

test('query callback overloads return undefined and deliver exactly once', async (t) => {
  const fixture = runtime(t, { execute: (sql, values) => ({ rows: [{ sql, values }] }) });
  for (const args of [['SELECT 1'], ['SELECT $1', [42]], [{ text: 'SELECT $1', name: 'isolated-query' }, [42]]]) {
    let calls = 0;
    await new Promise((resolve, reject) => {
      const returned = fixture.pool.query(...args, (error, result) => {
        calls += 1;
        if (error) return reject(error);
        try {
          assert.equal(result.rows[0].sql, args[0]);
          assert.equal(result.rows[0].values, args[1]);
          resolve();
        } catch (caught) { reject(caught); }
      });
      assert.equal(returned, undefined);
      assert.equal(calls, 0);
    });
    assert.equal(calls, 1);
  }
  assert.equal(fixture.counters.releases, 3);
});

test('connect callback receives client and release; return value is undefined', async (t) => {
  const { pool, counters } = runtime(t);
  let calls = 0;
  await new Promise((resolve, reject) => {
    const returned = pool.connect((error, client, release) => {
      calls += 1;
      if (error) return reject(error);
      try {
        assert.equal(release, client.release);
        release();
        resolve();
      } catch (caught) { reject(caught); }
    });
    assert.equal(returned, undefined);
  });
  assert.equal(calls, 1);
  assert.equal(counters.releases, 1);
});

test('callback execution error updates health without replaying SQL', async (t) => {
  const fixture = runtime(t, { execute: () => { throw connectionError(); } });
  const error = await new Promise((resolve) => {
    assert.equal(fixture.pool.query('UPDATE isolated SET value = value + 1', resolve), undefined);
  });
  assert.equal(error.code, 'ECONNRESET');
  assert.equal(error.executionOutcome, 'unknown');
  assert.equal(fixture.context.postgresHealth.ready, false);
  assert.equal(fixture.counters.queries, 1);
  assert.equal(fixture.counters.releases, 1);
});

test('promise connect releases a late acquisition after its deadline', async (t) => {
  const { pool, counters } = runtime(t, { connectDelay: 1250, env: { PBK_PG_CONNECTION_TIMEOUT_MS: '3000' } });
  await assert.rejects(pool.connect(), { code: 'PBK_POSTGRES_OPERATION_TIMEOUT', executionOutcome: 'not_submitted' });
  await pause(350);
  assert.equal(pool.totalCount, 0);
  assert.equal(counters.releases, 1);
  assert.equal(counters.discarded, 1);
  assert.equal(counters.connections, 1);
});

test('callback connect times out once and releases its late client', async (t) => {
  const { pool, counters } = runtime(t, { connectDelay: 1250, env: { PBK_PG_CONNECTION_TIMEOUT_MS: '3000' } });
  let calls = 0;
  const error = await new Promise((resolve) => {
    assert.equal(pool.connect((error, client, release) => {
      calls += 1;
      assert.equal(client, undefined);
      assert.equal(typeof release, 'function');
      resolve(error);
    }), undefined);
  });
  assert.equal(error.code, 'PBK_POSTGRES_OPERATION_TIMEOUT');
  await pause(350);
  assert.equal(calls, 1);
  assert.equal(pool.totalCount, 0);
  assert.equal(counters.releases, 1);
});

test('execution deadline discards client and reports unknown, even if late work commits', async (t) => {
  let committed = 0;
  const fixture = runtime(t, {
    connectDelay: 600, queryDelay: 700,
    env: { PBK_PG_CONNECTION_TIMEOUT_MS: '1000', PBK_PG_QUERY_TIMEOUT_MS: '1000' },
    execute: () => { committed += 1; return { rows: [] }; },
  });
  await assert.rejects(fixture.pool.query('UPDATE isolated SET value = value + 1'), {
    code: 'PBK_POSTGRES_OPERATION_TIMEOUT', executionOutcome: 'unknown', postgresRetryHandled: true,
  });
  assert.equal(committed, 0);
  assert.equal(fixture.pool.totalCount, 0);
  await pause(400);
  assert.equal(committed, 1, 'Dropping a socket cannot establish whether a write committed');
  assert.equal(fixture.counters.queries, 1);
  assert.equal(fixture.counters.releases, 1);
});

test('callback query deadline delivers one error and suppresses late success', async (t) => {
  const { pool, counters } = runtime(t, { queryDelay: 1200 });
  let calls = 0;
  const error = await new Promise((resolve) => {
    assert.equal(pool.query('SELECT 1', (error) => { calls += 1; resolve(error); }), undefined);
  });
  assert.equal(error.code, 'PBK_POSTGRES_OPERATION_TIMEOUT');
  assert.equal(error.executionOutcome, 'unknown');
  await pause(300);
  assert.equal(calls, 1);
  assert.equal(counters.releases, 1);
  assert.equal(pool.totalCount, 0);
});

test('query checkout timeout never dispatches SQL when acquisition arrives late', async (t) => {
  const { pool, counters } = runtime(t, { connectDelay: 1250 });
  await assert.rejects(pool.query('UPDATE isolated SET value = value + 1'), {
    code: 'PBK_POSTGRES_OPERATION_TIMEOUT', executionOutcome: 'not_submitted',
  });
  await pause(350);
  assert.equal(counters.queries, 0);
  assert.equal(counters.releases, 1);
  assert.equal(pool.totalCount, 0);
});

test('timed-out queued acquisition is released when its holder returns the client', async (t) => {
  const { pool, counters } = runtime(t, { env: { PBK_PG_CONNECTION_TIMEOUT_MS: '3000' } });
  const holder = await pool.connect();
  await assert.rejects(pool.query('UPDATE isolated SET value = value + 1'), {
    code: 'PBK_POSTGRES_OPERATION_TIMEOUT', executionOutcome: 'not_submitted',
  });
  assert.equal(pool.waitingCount, 1);
  holder.release();
  await pause(50);
  assert.equal(pool.waitingCount, 0);
  assert.equal(pool.totalCount, 0);
  assert.equal(counters.queries, 0);
  assert.equal(counters.releases, 2);
});

test('a query deadline that wins before checkout still discards the late client', async (t) => {
  const { context, pool, counters } = runtime(t, { env: { PBK_PG_CONNECTION_TIMEOUT_MS: '3000' } });
  const holder = await pool.connect();
  let now = 100;
  context.Date = { now: () => now };
  const deadlines = [];
  context.setTimeout = (onDeadline) => deadlines.push(onDeadline);
  context.clearTimeout = () => {};

  const query = pool.query('UPDATE isolated SET value = value + 1');
  assert.equal(pool.waitingCount, 1);
  assert.equal(deadlines.length, 2);
  // Let the query timer win while the wall clock is still short of the checkout deadline.
  now = 1099;
  deadlines[1]();
  await assert.rejects(query, {
    code: 'PBK_POSTGRES_OPERATION_TIMEOUT', executionOutcome: 'not_submitted',
  });
  holder.release();
  await new Promise(setImmediate);

  assert.equal(pool.waitingCount, 0);
  assert.equal(counters.queries, 0);
  assert.equal(counters.releases, 2);
  assert.equal(counters.discarded, 1);
  assert.equal(pool.totalCount, 0);
});

test('retry backoff shares the operation deadline and cannot launch a late retry', async (t) => {
  const fixture = runtime(t, { connectError: connectionError, env: { PBK_PG_QUERY_RETRY_BASE_DELAY_MS: '1000' } });
  await assert.rejects(fixture.pool.query('SELECT 1'), {
    code: 'PBK_POSTGRES_OPERATION_TIMEOUT', executionOutcome: 'not_submitted',
  });
  await pause(50);
  assert.equal(fixture.counters.connections, 1);
  assert.equal(fixture.counters.queries, 0);
});

for (const remainingMs of [999, 1000]) test(`backoff cannot fit ${remainingMs}ms remaining even if a timer wakes early`, async (t) => {
  const fixture = runtime(t, { env: { PBK_PG_QUERY_RETRY_BASE_DELAY_MS: '1000' } });
  let now = 100;
  let attempts = 0;
  let sleeps = 0;
  fixture.context.Date = { now: () => now };
  fixture.context.sleep = async () => { sleeps++; now = 1099; };
  await assert.rejects(fixture.context.withPostgresConnectionRetry(async () => {
    attempts++;
    if (attempts === 1) throw connectionError();
    return 'must not retry';
  }, 'deadline boundary', { deadlineAt: 100 + remainingMs }), {
    code: 'PBK_POSTGRES_OPERATION_TIMEOUT', executionOutcome: 'not_submitted', timeout: true, postgresRetryHandled: true,
  });
  assert.equal(attempts, 1);
  assert.equal(sleeps, 0);
});

for (const oversleep of [false, true]) test(`fitting backoff ${oversleep ? 'cannot retry after oversleep' : 'allows an in-budget retry'}`, async (t) => {
  const fixture = runtime(t, { env: { PBK_PG_QUERY_RETRY_BASE_DELAY_MS: '1000' } });
  let now = 100;
  let attempts = 0;
  fixture.context.Date = { now: () => now };
  fixture.context.sleep = async (delay) => { assert.equal(delay, 1000); now = oversleep ? 1200 : 1100; };
  const operation = fixture.context.withPostgresConnectionRetry(async () => {
    attempts++;
    if (attempts === 1) throw connectionError();
    return 'retried in budget';
  }, 'deadline boundary', { deadlineAt: 1150 });
  if (oversleep) await assert.rejects(operation, { code: 'PBK_POSTGRES_OPERATION_TIMEOUT', executionOutcome: 'not_submitted' });
  else assert.equal(await operation, 'retried in budget');
  assert.equal(attempts, oversleep ? 1 : 2);
});

test('non-idempotent script exposure is not replayed after a lost acknowledgment', async (t) => {
  let usageCount = 0;
  const fixture = runtime(t, { execute(sql) {
    assert.match(sql, /usage_count = COALESCE\(usage_count, 0\) \+ 1/);
    usageCount += 1;
    throw connectionError();
  } });
  load(fixture.context, ['persistContextAwareScriptExposureToPg']);
  const result = await fixture.context.persistContextAwareScriptExposureToPg({ selectedScript: { id: 'isolated-script' } });
  assert.equal(result, false);
  assert.equal(usageCount, 1);
});

test('queryPgRows has no outer retry after dispatch', async (t) => {
  const fixture = runtime(t, { execute: () => { throw connectionError(); } });
  const result = await fixture.context.queryPgRows('SELECT 1');
  assert.equal(result.ok, false);
  assert.equal(result.retryAttempts, 1);
  assert.equal(result.retryable, false);
  assert.equal(result.executionOutcome, 'unknown');
  assert.equal(fixture.counters.queries, 1);
});

test('queryPgRows exhausts a single acquisition retry budget, not 3 x 5', async (t) => {
  const fixture = runtime(t, { connectError: connectionError });
  const result = await fixture.context.queryPgRows('SELECT 1');
  assert.equal(result.ok, false);
  assert.equal(result.executionOutcome, 'not_submitted');
  assert.equal(fixture.counters.connections, 3);
  assert.equal(fixture.counters.queries, 0);
});

test('recoverable acquisition failures retry before exactly one write', async (t) => {
  const fixture = runtime(t, { connectError: (attempt) => attempt < 3 ? connectionError() : null });
  await fixture.pool.query('UPDATE isolated SET value = value + 1');
  assert.equal(fixture.counters.connections, 3);
  assert.equal(fixture.counters.queries, 1);
  assert.equal(fixture.context.postgresHealth.ready, true);
});

test('state persistence bounds snapshot recovery when connections cannot be acquired', async (t) => {
  const fixture = runtime(t, {
    connectError: connectionError,
    env: { PBK_STATE_PERSIST_RETRY_ATTEMPTS: '2' },
  });
  load(fixture.context, ['persistActivityLogRecords', 'buildStatePersistenceDiagnostics', 'persistStateToDb']);
  assert.equal(await fixture.context.persistStateToDb({ status: {}, activity: [] }), false);
  assert.equal(fixture.context.lastStateDbPersist.ok, false);
  assert.equal(fixture.context.lastStateDbPersist.retryable, true);
  assert.equal(fixture.context.lastStateDbPersist.retryAttempts, 2);
  assert.equal(fixture.counters.connections, 6);
  assert.equal(fixture.counters.queries, 0);
});

test('state persistence reconciles an ambiguous write using the original row version', async (t) => {
  const state = { status: {}, activity: [] };
  const serialized = JSON.stringify(state);
  let version = '123';
  let saved;
  let writes = 0;
  const fixture = runtime(t, { execute(sql, values) {
    if (/^SELECT xmin/.test(sql)) return { rows: [{ version }] };
    if (/^SELECT data =/.test(sql)) {
      assert.deepEqual(Array.from(values), [serialized]);
      return { rows: [{ matches: saved === values[0] }] };
    }
    assert.match(sql, /UPDATE bridge_state[\s\S]*xmin::text = \$2/);
    assert.deepEqual(Array.from(values), [serialized, '123']);
    writes += 1;
    if (version !== values[1]) return { rowCount: 0 };
    version = '124';
    saved = values[0];
    throw connectionError();
  } });
  load(fixture.context, ['persistActivityLogRecords', 'buildStatePersistenceDiagnostics', 'persistStateToDb']);
  assert.equal(await fixture.context.persistStateToDb(state), true);
  assert.equal(fixture.context.lastStateDbPersist.retryAttempts, 2);
  assert.equal(writes, 2);
  assert.equal(fixture.counters.queries, 4);
  assert.equal(version, '124');
  assert.equal(saved, serialized);
});

test('invalid retry configuration cannot skip SQL and report persistence success', async (t) => {
  const fixture = runtime(t, { env: {
    PBK_STATE_PERSIST_RETRY_ATTEMPTS: 'invalid', PBK_STATE_PERSIST_RETRY_BASE_MS: 'invalid',
    PBK_PG_QUERY_RETRY_ATTEMPTS: 'invalid', PBK_PG_QUERY_RETRY_BASE_DELAY_MS: 'invalid',
  } });
  load(fixture.context, ['persistActivityLogRecords', 'buildStatePersistenceDiagnostics', 'persistStateToDb']);
  assert.equal(fixture.context.getStatePersistRetryAttempts(), 5);
  assert.equal(fixture.context.getStatePersistRetryDelayMs('invalid'), 500);
  assert.equal(await fixture.context.persistStateToDb({ status: {}, activity: [] }), true);
  assert.equal(fixture.counters.queries, 2);
  assert.equal(fixture.context.lastStateDbPersist.ok, true);
  const failed = runtime(t, { connectError: connectionError, env: { PBK_PG_QUERY_RETRY_ATTEMPTS: 'invalid' } });
  await assert.rejects(failed.pool.query('SELECT 1'), { code: 'ECONNRESET' });
  assert.equal(failed.counters.connections, 3);
  const failedPersist = runtime(t, {
    execute: () => { throw connectionError(); }, env: { PBK_STATE_PERSIST_RETRY_ATTEMPTS: 'invalid' },
  });
  load(failedPersist.context, ['persistActivityLogRecords', 'buildStatePersistenceDiagnostics', 'persistStateToDb']);
  assert.equal(await failedPersist.context.persistStateToDb({ status: {}, activity: [] }), false);
  assert.equal(failedPersist.context.lastStateDbPersist.ok, false);
  assert.equal(failedPersist.context.lastStateDbPersist.retryAttempts, 5);
  assert.equal(failedPersist.counters.queries, 5);
});

test('lead intake confirms an ambiguous snapshot commit without repeating the write', async (t) => {
  for (const committed of [true, false]) {
    let reads = 0;
    const fixture = runtime(t, {
      execute(sql, values) {
        assert.match(sql, /FROM public\.bridge_state/);
        assert.deepEqual(Array.from(values), [
          JSON.stringify([{ leadId: 'lead-sample', eventId: 'event-sample' }]),
          JSON.stringify([{ id: 'triage-sample', correlationId: 'lead-sample' }]),
        ]);
        reads += 1;
        if (committed && reads === 1) throw connectionError();
        return { rows: [{ confirmed: committed }], rowCount: 1 };
      },
    });
    let writes = 0;
    fixture.context.state = {};
    fixture.context.sleep = async () => {};
    fixture.context.persistState = async () => {
      writes += 1;
      throw Object.assign(new Error('postgres_state_persist_required'), {
        code: 'postgres_state_persist_required',
        details: { lastStateDbPersist: { code: 'Error', error: 'Connection terminated unexpectedly', phase: 'query' } },
      });
    };
    load(fixture.context, ['persistLeadIntakeState']);
    const result = fixture.context.persistLeadIntakeState(
      { leadId: 'lead-sample', eventId: 'event-sample' }, { id: 'triage-sample' }
    );
    if (committed) await result;
    else await assert.rejects(result, { statusCode: 503, code: 'lead_intake_persistence_unconfirmed' });
    assert.equal(writes, 1);
    assert.equal(reads, committed ? 2 : 3);
  }
});

test('approval decisions persist when optional lead and contract foreign keys are absent', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    CREATE TABLE lead_profiles (id text PRIMARY KEY);
    CREATE TABLE contracts (id text PRIMARY KEY);
    CREATE TABLE approvals (
      id text PRIMARY KEY, workspace_id text, type text, status text,
      lead_id text REFERENCES lead_profiles(id), contract_id text REFERENCES contracts(id),
      requested_by text, summary text, risk text, payload jsonb,
      decided_at timestamptz, created_at timestamptz, updated_at timestamptz
    );
  `);
  const context = vm.createContext({ queryPgRows: async (sql, params) => db.query(sql, [...params]),
    normalizeTenantId: (id) => id, buildApprovalSummary: () => 'Fictional approval',
    isoNow: () => '2026-01-01T00:00:00.000Z',
  });
  load(context, ['writeApprovalRecordToPg']);
  const approval = { id: 'fixture-approval', type: 'provider-action', status: 'pending' };
  await context.writeApprovalRecordToPg(approval);
  await context.writeApprovalRecordToPg({ ...approval, status: 'rejected' }, true);
  const { rows: [saved] } = await db.query('SELECT status, lead_id, contract_id FROM approvals');
  assert.deepEqual(saved, { status: 'rejected', lead_id: null, contract_id: null });
});

test('retry counts are finite integers for malformed and fractional settings', (t) => {
  const { context } = runtime(t);
  for (const [value, expected] of [['NaN', 5], ['Infinity', 5], ['2.9', 2], ['0', 1], ['-1', 1], ['99', 8]]) {
    context.process.env.PBK_STATE_PERSIST_RETRY_ATTEMPTS = value;
    assert.equal(context.getStatePersistRetryAttempts(), expected);
  }
});

test('client error event followed by callback releases only once', async (t) => {
  const fixture = runtime(t, { emitQueryError: true, execute: () => { throw connectionError(); } });
  await assert.rejects(fixture.pool.query('SELECT 1'), { code: 'ECONNRESET', executionOutcome: 'unknown' });
  assert.equal(fixture.counters.releases, 1);
  assert.equal(fixture.pool.totalCount, 0);
});

test('a checked-out client can disconnect between queries without crashing the bridge', async (t) => {
  const fixture = runtime(t);
  const client = await fixture.pool.connect();
  // pg marks the broken client unqueryable before emitting the socket error.
  client._queryable = false;
  assert.doesNotThrow(() => client.emit('error', connectionError()));
  client.release();
  assert.equal(fixture.pool.totalCount, 0);
  assert.equal((await fixture.pool.query('SELECT 1')).rows[0].ok, 1);
  assert.equal(fixture.counters.connections, 2);
});

test('returning a healthy client leaves only the pool idle error handler attached', async (t) => {
  const { pool } = runtime(t);
  const client = await pool.connect();
  assert.equal(client.listenerCount('error'), 1);
  client.release();
  assert.equal(client.listenerCount('error'), 1);
  const reused = await pool.connect();
  assert.equal(reused, client);
  assert.equal(reused.listenerCount('error'), 1);
  reused.release();
});

test('server statement timeout is not retried by pool or persistence layers', async (t) => {
  const fixture = runtime(t, { execute: () => { throw Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' }); } });
  const result = await fixture.context.queryPgRows('UPDATE isolated SET value = value + 1');
  assert.equal(result.ok, false);
  assert.equal(result.code, '57014');
  assert.equal(result.retryable, false);
  assert.equal(fixture.counters.queries, 1);
});

test('transaction clients preserve BEGIN/COMMIT/ROLLBACK and release semantics', async (t) => {
  const queries = [];
  const fixture = runtime(t, { execute(sql) { queries.push(sql); return { rows: [] }; } });
  await withPgTransaction(fixture.pool, (client) => client.query('SELECT 1'));
  assert.deepEqual(queries, ['BEGIN', 'SELECT 1', 'COMMIT']);
  queries.length = 0;
  await assert.rejects(withPgTransaction(fixture.pool, async () => { throw new Error('isolated failure'); }), /isolated failure/);
  assert.deepEqual(queries, ['BEGIN', 'ROLLBACK']);
  assert.equal(fixture.counters.releases, 2);
  assert.equal(fixture.pool.idleCount, 1);
});
