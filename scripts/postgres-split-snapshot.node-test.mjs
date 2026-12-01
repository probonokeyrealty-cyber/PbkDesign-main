import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { dispatchTelnyxWithBatchPhoneGuard, ensureBatchPhoneSchema } from './batch-phone-dispatch.mjs';
import {
  SPLIT_SNAPSHOT_SCHEMA,
  MAX_CHUNK_BYTES,
  backfillSplitSnapshot,
  confirmSplitLeadIntake,
  loadSplitSnapshot,
  readSplitFleetSourceEvidence,
  readSplitPhoneDnc,
  saveSplitSnapshot,
} from './postgres-split-snapshot.mjs';

async function fixture(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(SPLIT_SNAPSHOT_SCHEMA);
  let fault = () => {};
  const pool = {
    query: (sql, params) => sql.includes('CREATE TABLE IF NOT EXISTS public.pbk_batch_phone_contacts')
      ? db.exec(sql)
      : db.query(sql, params),
    async connect() {
      return {
        async query(sql, params) {
          const result = !params && (sql === SPLIT_SNAPSHOT_SCHEMA || sql.includes('LOCK TABLE bridge_state') || sql.startsWith('SET LOCAL lock_timeout'))
            ? await db.exec(sql)
            : await db.query(sql, params);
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

test('Fleet reads exact committed evidence without fetching snapshot chunks', async (t) => {
  const { db, pool, save, setFault } = await fixture(t);
  const at = '2026-11-30T12:00:00.000Z';
  const later = '2026-11-30T13:00:00.000Z';
  const asOf = '2026-11-30T12:30:00.000Z';
  const requested = { id: 'call-a', leadId: 'lead-a', updatedAt: at, transcript: 'fictional private content' };
  const snapshot = { calls: [requested, { ...requested, workspaceId: 'other', updatedAt: later },
    { ...requested, leadId: 'lead-b', updatedAt: later }, { ...requested, diagnostic: true, updatedAt: later },
    { ...requested, leadId: false, lead_id: 'lead-a', updatedAt: later },
    { ...requested, updatedAt: '2026-11-30T14:00:00.000Z' }],
  leadImports: [{ lead_id: 'lead-a', updated_at: at }], leads: [{ id: 'lead-a', updatedAt: later }] };
  const first = await save(snapshot);
  let queries = 0;
  const readOnly = { query(sql, params) {
    queries++;
    assert.doesNotMatch(sql, /bridge_snapshot_chunks|manifest|jsonb_array_elements/i);
    return pool.query(sql, params);
  } };
  const read = (leadId, callId, now = asOf) => readSplitFleetSourceEvidence(readOnly, { leadId, callId, asOf: now });
  assert.deepEqual(await read('lead-a', 'call-a'), { kind: 'runtime_call_record', recordId: 'call-a', at });
  assert.equal(queries, 1);
  assert.deepEqual(await read('lead-a', null, later), { kind: 'runtime_lead_record', recordId: 'lead-a', at: later });
  assert.equal(await read('wrong-lead', 'call-a'), null);
  assert.equal(await read('lead-a', 'missing'), null);
  assert.deepEqual(await read('lead-a', 'call-a', later), { kind: 'runtime_call_record', recordId: 'call-a', at });

  await db.query('UPDATE bridge_snapshot_head SET fleet_revision = NULL');
  assert.equal(await read('lead-a', 'call-a'), null);
  await db.exec('CREATE TABLE bridge_state (id text PRIMARY KEY, data jsonb NOT NULL)');
  await backfillSplitSnapshot(pool);
  assert.equal((await loadSplitSnapshot(pool)).revision, first.revision);
  assert.deepEqual(await read('lead-a', 'call-a'), { kind: 'runtime_call_record', recordId: 'call-a', at });

  setFault(sql => assert.doesNotMatch(sql, /INSERT INTO bridge_snapshot_fleet_evidence/));
  const unrelated = await save({ ...snapshot, status: 'new' }, first.revision);
  assert.deepEqual(await read('lead-a', 'call-a'), { kind: 'runtime_call_record', recordId: 'call-a', at });
  setFault(sql => {
    if (sql.startsWith('UPDATE bridge_snapshot_head SET revision')) throw Error('fixture rollback');
  });
  await assert.rejects(save({ ...snapshot, calls: [] }, unrelated.revision), /fixture rollback/);
  assert.deepEqual(await read('lead-a', 'call-a'), { kind: 'runtime_call_record', recordId: 'call-a', at });
  setFault(() => {});
  await save({ ...snapshot, calls: [] }, unrelated.revision);
  assert.equal(await read('lead-a', 'call-a'), null);
});

test('Fleet evidence accepts long or legacy record keys without blocking snapshot writes', async (t) => {
  const { pool, save } = await fixture(t);
  const leadId = 'legacy-' + randomBytes(3000).toString('hex') + '\u0000\ud800';
  const at = '0000-01-01T00:00:00.000Z';
  const asOf = '2026-11-30T12:00:00.000Z';
  await save({ leadImports: [{ leadId, updatedAt: at },
    { leadId: 'invalid-evidence', updatedAt: asOf, source: { toString: 'not callable' } }] });
  assert.deepEqual(await readSplitFleetSourceEvidence(pool, { leadId, asOf }), {
    kind: 'runtime_lead_record', recordId: leadId, at,
  });
  assert.equal(await readSplitFleetSourceEvidence(pool, { leadId: 'invalid-evidence', asOf }), null);
});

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

test('backfills the committed legacy row once and fences legacy writers', async (t) => {
  const { db, pool, save } = await fixture(t);
  await db.exec('CREATE TABLE bridge_state (id text PRIMARY KEY, data jsonb NOT NULL)');
  await db.query("INSERT INTO bridge_state VALUES ('singleton', $1::jsonb)", [JSON.stringify({ dncEntries: [] })]);
  const backfill = await backfillSplitSnapshot(pool);
  assert.deepEqual((await loadSplitSnapshot(pool)).data, { dncEntries: [] });
  const newer = await save({ dncEntries: [{ phone: '+12025550142' }] }, backfill.revision);
  assert.equal(await backfillSplitSnapshot(pool), null);
  assert.equal((await loadSplitSnapshot(pool)).revision, newer.revision);
  await assert.rejects(db.query("UPDATE bridge_state SET data = '{}'"), /legacy bridge snapshot is fenced/i);
});

test('do-not-call reads the committed split revision within the phone guard transaction', async (t) => {
  const { db, pool, save } = await fixture(t);
  const first = await save({ dncEntries: [{ phone: '(202) 555-0142' }] });
  await db.query('BEGIN');
  assert.equal(await readSplitPhoneDnc(pool, '+12025550142'), true);
  assert.equal(await readSplitPhoneDnc(pool, '+12025550143'), false);
  assert.equal((await db.query('SHOW transaction_isolation')).rows[0].transaction_isolation, 'read committed');
  await db.query('ROLLBACK');
  await ensureBatchPhoneSchema(pool);
  let providerAttempts = 0;
  const tryDispatch = (endpoint) => dispatchTelnyxWithBatchPhoneGuard({
    pool, method: 'POST', endpoint, payload: { to: '+12025550142' },
    isLocallyDnc: () => false, isPersistedDnc: readSplitPhoneDnc,
    dispatch: () => { providerAttempts++; },
  });
  assert.equal((await (await tryDispatch('/calls')).json()).batchPhoneGuard, 'dnc');
  assert.equal((await (await tryDispatch('/messages')).json()).batchPhoneGuard, 'dnc');
  await save({ dncEntries: null }, first.revision);
  await assert.rejects(readSplitPhoneDnc(pool, '+12025550142'), { code: 'PBK_SPLIT_SNAPSHOT_CORRUPT' });
  assert.equal((await tryDispatch('/calls')).status, 503);
  assert.equal(providerAttempts, 0);
});

test('intake recovery requires the exact saved lead, event, Rex binding, and triage', async (t) => {
  const { pool, save } = await fixture(t);
  const lead = { leadId: 'lead-fictional', eventId: 'event-fictional', rexImportEventId: 'rex-fictional' };
  const triage = { id: 'triage-fictional', correlationId: lead.leadId };
  const initial = await save({ leadImports: [lead], agentTasks: [{ ...triage, correlationId: 'wrong-lead' }] });
  assert.equal(await confirmSplitLeadIntake(pool, lead, triage), false);
  await save({ leadImports: [lead], agentTasks: [triage] }, initial.revision);
  assert.equal(await confirmSplitLeadIntake(pool, lead, triage), true);
  assert.equal(await confirmSplitLeadIntake(pool, { ...lead, rexImportEventId: 'wrong-event' }, triage), false);
});

test('a Rex outbox failure rolls back the split snapshot revision', async (t) => {
  const { db, pool, save } = await fixture(t);
  const original = await save({ leadImports: [] });
  const revision = randomUUID();
  const options = { expectedRevision: original.revision, revision, rexLeadImports: [{ id: 'fixture-rex-id' }] };
  const serialized = JSON.stringify({ leadImports: [{ leadId: 'fixture-lead', rexImportEventId: 'fixture-rex-id' }] });
  await assert.rejects(saveSplitSnapshot(pool, serialized, options), { code: '42P01' });
  assert.equal((await loadSplitSnapshot(pool)).revision, original.revision);
  await db.exec('CREATE TABLE pbk_rex_lead_import_events (id text PRIMARY KEY, payload jsonb NOT NULL)');
  await saveSplitSnapshot(pool, serialized, options);
  assert.equal((await saveSplitSnapshot(pool, serialized, options)).recovered, true);
  assert.equal((await db.query('SELECT count(*)::int AS count FROM pbk_rex_lead_import_events')).rows[0].count, 1);
});
