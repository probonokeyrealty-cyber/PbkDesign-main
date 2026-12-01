import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import {
  SPLIT_SNAPSHOT_SCHEMA,
  MAX_CHUNK_BYTES,
  loadSplitSnapshot,
  saveSplitSnapshot,
} from './postgres-split-snapshot.mjs';

async function fixture(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(SPLIT_SNAPSHOT_SCHEMA);
  let fault = () => {};
  const pool = {
    async connect() {
      return {
        async query(sql, params) {
          const result = await db.query(sql, params);
          fault(sql);
          return result;
        },
        release() {},
      };
    },
  };
  const save = (snapshot, expectedRevision = null, revision = randomUUID()) =>
    saveSplitSnapshot(pool, JSON.stringify(snapshot), { expectedRevision, revision });
  return { db, pool, save, setFault: (next) => { fault = next; } };
}

function fictionalSnapshot() {
  const activity = Array.from({ length: 8500 }, (_, index) => ({
    id: `fixture-${index}`,
    text: '🧪'.repeat(40) + createHash('sha256').update(String(index)).digest('hex'),
  }));
  return {
    status: { phase: 'ready' },
    activity,
    dncEntries: [{ phone: '+12025550142' }],
    approvals: [{ id: 'fixture-approval', status: 'pending' }],
    data: { zero: 0, missing: null, empty: [] },
  };
}

test('status and activity writes reuse unchanged bytes after a fictional legacy backfill', async (t) => {
  const { db, pool, save } = await fixture(t);
  assert.equal(await loadSplitSnapshot(pool), null);
  await db.exec('CREATE TABLE bridge_state (id text PRIMARY KEY, data jsonb NOT NULL)');
  await db.query("INSERT INTO bridge_state VALUES ('singleton', $1::jsonb)", [JSON.stringify(fictionalSnapshot())]);
  const { rows: [{ data: snapshot }] } = await db.query("SELECT data FROM bridge_state WHERE id = 'singleton'");
  const initial = await save(snapshot);
  assert.ok(initial.snapshotBytes > 2_000_000);
  const next = { ...snapshot, status: { phase: 'reviewed' } };
  const changed = await save(next, initial.revision);
  assert.equal(changed.chunksWritten, 1);
  assert.equal(changed.chunkBytesWritten, Buffer.byteLength(JSON.stringify(next.status)));
  assert.deepEqual(await loadSplitSnapshot(pool), { revision: changed.revision, data: next });
  assert.deepEqual(await loadSplitSnapshot(pool, { fields: ['dncEntries', 'absent'] }), {
    revision: changed.revision,
    data: { dncEntries: snapshot.dncEntries },
  });
  const nextActivity = {
    ...next,
    activity: [{ id: 'fixture-new', text: 'New arrival' }, ...snapshot.activity.slice(0, -1)],
  };
  const activityChanged = await save(nextActivity, changed.revision);
  assert.ok(activityChanged.chunkBytesWritten + activityChanged.manifestBytes < activityChanged.snapshotBytes * 0.1);
  assert.deepEqual(await loadSplitSnapshot(pool), { revision: activityChanged.revision, data: nextActivity });
  const { rows: [sizes] } = await db.query(
    'SELECT count(*)::int AS chunks, max(octet_length(payload)) AS largest FROM bridge_snapshot_chunks'
  );
  assert.ok(sizes.chunks > 1);
  assert.ok(sizes.largest <= MAX_CHUNK_BYTES);
  t.diagnostic(`Fictional snapshot: ${changed.snapshotBytes} bytes. Status update: ${changed.chunkBytesWritten} chunk bytes plus ${changed.manifestBytes} manifest bytes. Largest chunk: ${sizes.largest} bytes.`);
  t.diagnostic(`Activity update: ${activityChanged.chunkBytesWritten} chunk bytes plus ${activityChanged.manifestBytes} manifest bytes.`);
});

test('a failed publish rolls back chunks and preserves the previous revision', async (t) => {
  const { db, pool, save, setFault } = await fixture(t);
  const initial = await save({ approvals: ['pending'] });
  setFault((sql) => {
    if (sql.startsWith('UPDATE bridge_snapshot_head')) throw new Error('simulated publish failure');
  });
  await assert.rejects(save({ approvals: ['approved'] }, initial.revision), /simulated publish failure/);
  assert.deepEqual(await loadSplitSnapshot(pool), { revision: initial.revision, data: { approvals: ['pending'] } });
  const { rows } = await db.query('SELECT count(*)::int AS count FROM bridge_snapshot_chunks');
  assert.equal(rows[0].count, 1);
});

test('a lost commit response can be retried without rewriting or overwriting a newer revision', async (t) => {
  const { pool, save, setFault } = await fixture(t);
  const initial = await save({ policy: 'approval' });
  const revision = randomUUID();
  setFault((sql) => {
    if (sql === 'COMMIT') {
      setFault(() => {});
      throw new Error('simulated lost commit response');
    }
  });
  const updated = { policy: 'approval', receipt: 'confirmed' };
  await assert.rejects(save(updated, initial.revision, revision), /simulated lost commit response/);
  const retry = await save(updated, initial.revision, revision);
  assert.equal(retry.recovered, true);
  assert.equal(retry.chunksWritten, 0);
  await assert.rejects(save({ policy: 'different' }, initial.revision, revision), {
    code: 'PBK_SPLIT_SNAPSHOT_CONFLICT',
  });
  const latest = await save({ ...updated, later: true }, revision);
  await assert.rejects(save(updated, initial.revision, revision), { code: 'PBK_SPLIT_SNAPSHOT_CONFLICT' });
  assert.equal((await loadSplitSnapshot(pool)).revision, latest.revision);
});

test('missing or damaged chunks fail closed', async (t) => {
  const { db, pool, save } = await fixture(t);
  await save({ approvals: ['pending'], data: { present: true } });
  await db.query("UPDATE bridge_snapshot_chunks SET payload = '\\x01'::bytea");
  await assert.rejects(loadSplitSnapshot(pool), { code: 'PBK_SPLIT_SNAPSHOT_CORRUPT' });
  await db.query('DELETE FROM bridge_snapshot_chunks');
  await assert.rejects(loadSplitSnapshot(pool, { fields: ['approvals'] }), {
    code: 'PBK_SPLIT_SNAPSHOT_CORRUPT',
  });
});
