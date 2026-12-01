import assert from 'node:assert/strict';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import * as snapshots from './postgres-state-snapshot.mjs';

const options = { maxAttempts: 3, delay: async () => {} };
async function database(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec('CREATE TABLE bridge_state (id text PRIMARY KEY, data jsonb NOT NULL, updated_at timestamptz NOT NULL)');
  const pool = { async query(sql, values) {
    const result = await db.query(sql, values);
    return { ...result, rowCount: result.affectedRows };
  } };
  return { db, pool };
}

test('a payload frozen before an external lead edit cannot acquire its newer revision', async (t) => {
  const { db, pool } = await database(t);
  await db.exec(`INSERT INTO bridge_state VALUES ('singleton','{"leads":["original"],"draft":"keep"}',NOW())`);
  const version = (await db.query('SELECT xmin::text AS version FROM bridge_state')).rows[0].version;
  const serialized = '{"leads":["original"],"draft":"keep","propertyCache":["listing"]}';
  await db.exec(`UPDATE bridge_state SET data = '{"leads":["newer"],"draft":"new draft"}'`);
  await assert.rejects(snapshots.writePostgresStateSnapshot(pool, { serialized, expectedVersion: version }, options), {
    code: 'PBK_POSTGRES_SNAPSHOT_CONFLICT',
  });
  assert.deepEqual((await db.query('SELECT data FROM bridge_state')).rows[0].data, { leads: ['newer'], draft: 'new draft' });
});

test('bootstrap requires an explicit absent-row revision and returns its committed version', async (t) => {
  const { db, pool } = await database(t);
  const result = await snapshots.writePostgresStateSnapshot(pool, { serialized: '{"draft":"keep"}', expectedVersion: null }, options);
  const row = (await db.query('SELECT data, xmin::text AS version FROM bridge_state')).rows[0];
  assert.deepEqual(row.data, { draft: 'keep' });
  assert.deepEqual(result, { attempts: 1, version: row.version });
});

test('missing expected revision fails before submitting SQL', async () => {
  let queries = 0;
  const pool = { async query() { queries++; throw Error('SQL must not run'); } };
  await assert.rejects(snapshots.writePostgresStateSnapshot(pool, { serialized: '{}' }, options), {
    code: 'PBK_POSTGRES_SNAPSHOT_VERSION_REQUIRED',
  });
  assert.equal(queries, 0);
});

test('lost acknowledgment returns the exact committed version without adopting a new payload', async (t) => {
  const { db, pool } = await database(t);
  await db.exec(`INSERT INTO bridge_state VALUES ('singleton','{}',NOW())`);
  const base = (await db.query('SELECT xmin::text AS version FROM bridge_state')).rows[0].version;
  let interrupted = false;
  const attemptedVersions = [];
  const uncertain = { async query(sql, values) {
    if (sql.startsWith('UPDATE bridge_state')) attemptedVersions.push(values[1]);
    const result = await pool.query(sql, values);
    if (!interrupted && sql.startsWith('UPDATE bridge_state')) {
      interrupted = true;
      throw Object.assign(Error('Connection terminated unexpectedly'), { code: 'ECONNRESET' });
    }
    return result;
  } };
  const result = await snapshots.writePostgresStateSnapshot(uncertain, { serialized: '{"safe":true}', expectedVersion: base }, options);
  const row = (await db.query('SELECT data, xmin::text AS version FROM bridge_state')).rows[0];
  assert.deepEqual(row.data, { safe: true });
  assert.equal(result.version, row.version);
  assert.deepEqual(attemptedVersions, [base, base]);
});

test('read-only proof distinguishes baseline, exact commit and external conflict', async (t) => {
  assert.equal(typeof snapshots.readPostgresSnapshotProof, 'function');
  const { db, pool } = await database(t);
  await db.exec(`INSERT INTO bridge_state VALUES ('singleton','{}',NOW())`);
  const base = (await db.query('SELECT xmin::text AS version FROM bridge_state')).rows[0].version;
  const candidate = { serialized: '{"cache":[1]}', expectedVersion: base };
  const readOnly = { query(sql, values) { assert.match(sql, /^SELECT /); return pool.query(sql, values); } };
  assert.deepEqual(await snapshots.readPostgresSnapshotProof(readOnly, candidate), { outcome: 'not_committed', version: base });
  await db.exec(`UPDATE bridge_state SET data = '{"cache":[1]}'`);
  const committed = await snapshots.readPostgresSnapshotProof(readOnly, candidate);
  assert.equal(committed.outcome, 'committed');
  assert.notEqual(committed.version, base);
  await db.exec(`UPDATE bridge_state SET data = '{"cache":[1],"draft":"newer"}'`);
  assert.equal((await snapshots.readPostgresSnapshotProof(readOnly, candidate)).outcome, 'conflict');
});

test('targeted external recording-retention updates survive a stale canonical save', async (t) => {
  const { db, pool } = await database(t);
  await db.exec(`INSERT INTO bridge_state VALUES ('singleton','{"messages":[{"id":"sample","recordingUrl":"synthetic"}],"draft":"keep"}',NOW())`);
  const row = (await db.query('SELECT data,xmin::text AS version FROM bridge_state')).rows[0];
  await db.exec(`UPDATE bridge_state SET data=jsonb_set(data,'{messages,0,recordingUrl}','null'::jsonb)`);
  await assert.rejects(snapshots.writePostgresStateSnapshot(pool, { serialized: JSON.stringify({ ...row.data, propertyCache: [] }),
    expectedVersion: row.version }, options), { code: 'PBK_POSTGRES_SNAPSHOT_CONFLICT' });
  const retained = (await db.query('SELECT data FROM bridge_state')).rows[0].data;
  assert.equal(retained.messages[0].recordingUrl, null); assert.equal(retained.draft, 'keep');
});

test('Rex outbox commits atomically once and stale snapshots cannot enqueue new events', async (t) => {
  const { db, pool } = await database(t);
  await db.exec('CREATE TABLE pbk_rex_lead_import_events(id text PRIMARY KEY,payload jsonb NOT NULL)');
  const event = { id: 'synthetic-event', leadId: 'synthetic-lead' };
  const initial = await snapshots.writePostgresStateSnapshot(pool, { serialized: '{}', expectedVersion: null }, { ...options, rexLeadImports: [event] });
  await db.exec(`UPDATE bridge_state SET data='{"draft":"external"}'`);
  await assert.rejects(snapshots.writePostgresStateSnapshot(pool, { serialized: '{"draft":"stale"}', expectedVersion: initial.version },
    { ...options, rexLeadImports: [{ id: 'must-not-enqueue' }] }), { code: 'PBK_POSTGRES_SNAPSHOT_CONFLICT' });
  assert.deepEqual((await db.query('SELECT payload FROM pbk_rex_lead_import_events')).rows.map((r) => r.payload), [event]);
});
