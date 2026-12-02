import { createHash, randomUUID } from 'node:crypto';
import { isNonOperationalAgentEvidence } from './agent-fleet-measurement.mjs';
import { rexLeadImportEventInsert } from './rex-lead-import-events.mjs';

const MIN_CHUNK_BYTES = 8 * 1024;
export const MAX_CHUNK_BYTES = 48 * 1024;
const MAX_MANIFEST_BYTES = 128 * 1024;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const isRevision = (value) => typeof value === 'string' && UUID.test(value);
const FLEET_FIELDS = ['calls', 'leadImports', 'leads'];
const nonemptyId = (value) => value === '' ? null : value;

// Initialized only by the opt-in staging bridge.
export const SPLIT_SNAPSHOT_SCHEMA = `
  CREATE TABLE IF NOT EXISTS bridge_snapshot_head (
    id text PRIMARY KEY CHECK (id = 'singleton'),
    revision uuid,
    parent_revision uuid,
    manifest text NOT NULL CHECK (octet_length(manifest) <= ${MAX_MANIFEST_BYTES})
  );
  CREATE TABLE IF NOT EXISTS bridge_snapshot_chunks (
    digest text PRIMARY KEY CHECK (digest ~ '^[a-f0-9]{64}$'),
    payload bytea NOT NULL CHECK (octet_length(payload) BETWEEN 1 AND ${MAX_CHUNK_BYTES})
  );
  ALTER TABLE bridge_snapshot_head ADD COLUMN IF NOT EXISTS fleet_revision uuid;
  CREATE TABLE IF NOT EXISTS bridge_snapshot_fleet_evidence (
    lead_key text NOT NULL,
    call_key text NOT NULL,
    updated_at_ms bigint NOT NULL CHECK (updated_at_ms BETWEEN -8640000000000000 AND 8640000000000000),
    PRIMARY KEY (lead_key, call_key, updated_at_ms)
  );
  ALTER TABLE bridge_snapshot_head ENABLE ROW LEVEL SECURITY;
  ALTER TABLE bridge_snapshot_chunks ENABLE ROW LEVEL SECURITY;
  ALTER TABLE bridge_snapshot_fleet_evidence ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON bridge_snapshot_head, bridge_snapshot_chunks, bridge_snapshot_fleet_evidence FROM PUBLIC;
  INSERT INTO bridge_snapshot_head (id, manifest) VALUES ('singleton', '[]') ON CONFLICT (id) DO NOTHING;
`;

const digestOf = (bytes) => createHash('sha256').update(bytes).digest('hex');
// Hash the JSON string so keys are bounded and preserve even escaped legacy IDs.
const fleetKey = (id) => digestOf(JSON.stringify(id));
const fault = (code, message) => Object.assign(new Error(message), { code });
const corrupt = () => fault('PBK_SPLIT_SNAPSHOT_CORRUPT', 'Split snapshot manifest or chunk failed integrity checks.');
const conflict = () => fault('PBK_SPLIT_SNAPSHOT_CONFLICT', 'Split snapshot revision changed or was reused.');

// A deterministic rolling fingerprint lets boundaries re-align after inserts
// and deletions. SHA-256 supplies the independent identity and integrity check.
let seed = 0x9e3779b9;
const gear = Uint32Array.from({ length: 256 }, () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return seed;
});

function* splitBytes(bytes) {
  let start = 0;
  let fingerprint = 0;
  for (let i = 0; i < bytes.length; i++) {
    fingerprint = ((fingerprint << 1) + gear[bytes[i]]) >>> 0;
    const size = i + 1 - start;
    if (size < MIN_CHUNK_BYTES || (size < MAX_CHUNK_BYTES && (fingerprint & 0x3fff) !== 0)) continue;
    yield bytes.subarray(start, i + 1);
    start = i + 1;
    fingerprint = 0;
  }
  if (start < bytes.length) yield bytes.subarray(start);
}

function buildManifest(serialized) {
  if (typeof serialized !== 'string') throw new TypeError('Expected a serialized JSON snapshot.');
  const snapshot = JSON.parse(serialized);
  if (snapshot === null || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    throw new TypeError('Expected a JSON object snapshot.');
  }
  const chunks = new Map();
  const fields = Object.keys(snapshot).sort().map((field) => {
    const digests = [];
    for (const payload of splitBytes(Buffer.from(JSON.stringify(snapshot[field]), 'utf8'))) {
      const digest = digestOf(payload);
      chunks.set(digest, payload);
      digests.push(digest);
    }
    return [field, digests];
  });
  const manifest = JSON.stringify(fields);
  const manifestBytes = Buffer.byteLength(manifest);
  if (manifestBytes > MAX_MANIFEST_BYTES) {
    throw fault('PBK_SPLIT_SNAPSHOT_MANIFEST_TOO_LARGE', 'Split snapshot exceeds the rehearsal manifest budget.');
  }
  return { manifest, manifestBytes, chunks, snapshot, fields };
}

async function syncFleetEvidence(client, snapshot) {
  const records = [];
  for (const field of FLEET_FIELDS) {
    if (!Array.isArray(snapshot[field])) continue;
    const isCall = field === 'calls';
    for (const item of snapshot[field]) {
      if (!item || (item.workspaceId ?? item.workspace_id ?? item.tenantId ?? item.tenant_id ?? 'pbk') !== 'pbk') continue;
      const leadId = nonemptyId(item.leadId) ?? nonemptyId(item.lead_id) ?? (!isCall ? item.id : '');
      const callId = isCall ? nonemptyId(item.id) ?? nonemptyId(item.callId) ?? item.call_id : '';
      const updatedAt = item.updatedAt || item.updated_at;
      const time = typeof updatedAt === 'string' ? Date.parse(updatedAt) : NaN;
      if (typeof leadId !== 'string' || !leadId || typeof callId !== 'string' ||
          (isCall && !callId) || !Number.isFinite(time)) continue;
      try {
        if (isNonOperationalAgentEvidence(item)) continue;
      } catch {
        // Legacy malformed diagnostic metadata cannot establish freshness.
        continue;
      }
      records.push({ lead_key: fleetKey(leadId), call_key: fleetKey(callId), updated_at_ms: time });
    }
  }
  // Keep unchanged keys in place. No transcripts or lead notes are duplicated.
  await client.query(`
    WITH wanted AS MATERIALIZED (
      SELECT DISTINCT lead_key, call_key, updated_at_ms
      FROM jsonb_to_recordset($1::jsonb) AS evidence(lead_key text, call_key text, updated_at_ms bigint)
    ), removed AS (
      DELETE FROM bridge_snapshot_fleet_evidence AS current
      WHERE NOT EXISTS (
        SELECT 1 FROM wanted WHERE (wanted.lead_key, wanted.call_key, wanted.updated_at_ms)
          = (current.lead_key, current.call_key, current.updated_at_ms)
      )
    )
    INSERT INTO bridge_snapshot_fleet_evidence (lead_key, call_key, updated_at_ms)
    SELECT lead_key, call_key, updated_at_ms FROM wanted ON CONFLICT DO NOTHING
  `, [JSON.stringify(records)]);
}

export async function readSplitFleetSourceEvidence(queryable, { leadId, callId, asOf }) {
  const cutoff = Date.parse(asOf);
  if (typeof leadId !== 'string' || !leadId || (callId && typeof callId !== 'string') || !Number.isFinite(cutoff)) return null;
  const { rows: [match] } = await queryable.query(`
    SELECT evidence.updated_at_ms
    FROM bridge_snapshot_fleet_evidence AS evidence
    WHERE EXISTS (
      SELECT 1 FROM bridge_snapshot_head WHERE id = 'singleton' AND revision = fleet_revision
    ) AND evidence.lead_key = $1 AND evidence.call_key = $2 AND evidence.updated_at_ms <= $3::bigint
    ORDER BY evidence.updated_at_ms DESC LIMIT 1
  `, [fleetKey(leadId), fleetKey(callId || ''), cutoff]);
  return match ? { kind: callId ? 'runtime_call_record' : 'runtime_lead_record', recordId: callId || leadId,
    at: new Date(Number(match.updated_at_ms)).toISOString() } : null;
}

function parseManifest(manifest) {
  try {
    if (typeof manifest !== 'string' || Buffer.byteLength(manifest) > MAX_MANIFEST_BYTES) throw corrupt();
    const fields = JSON.parse(manifest);
    if (!Array.isArray(fields)) throw corrupt();
    const seen = new Set();
    for (const entry of fields) {
      if (!Array.isArray(entry) || entry.length !== 2) throw corrupt();
      const [field, digests] = entry;
      if (typeof field !== 'string' || seen.has(field) || !Array.isArray(digests) ||
          !digests.length || digests.some((digest) => typeof digest !== 'string' || !SHA256.test(digest))) {
        throw corrupt();
      }
      seen.add(field);
    }
    return fields;
  } catch {
    throw corrupt();
  }
}

async function inTransaction(pool, begin, run) {
  const client = await pool.connect();
  let releaseError;
  try {
    await client.query(begin);
    const result = await run(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      releaseError = rollbackError;
    }
    throw error;
  } finally {
    client.release(releaseError);
  }
}

export async function loadSplitSnapshot(queryable, { fields } = {}) {
  const requested = fields === undefined ? null : new Set(fields);
  // One MVCC statement keeps the head and chunks consistent inside the phone
  // guard's existing transaction. Send the manifest once, even for a full read.
  const { rows } = await queryable.query(`
    WITH head AS MATERIALIZED (
      SELECT revision, manifest FROM bridge_snapshot_head WHERE id = 'singleton'
    ), requested_digests AS (
      SELECT DISTINCT jsonb_array_elements_text(entry.value->1) AS digest
      FROM head, jsonb_array_elements(head.manifest::jsonb) AS entry(value)
      WHERE $1::text[] IS NULL OR entry.value->>0 = ANY($1)
    )
    SELECT revision, manifest, NULL::text AS digest, NULL::bytea AS payload FROM head
    UNION ALL
    SELECT NULL::uuid, NULL::text, chunks.digest, chunks.payload
    FROM requested_digests JOIN bridge_snapshot_chunks AS chunks USING (digest)
  `, [requested ? [...requested] : null]);
  const head = rows.find(({ digest }) => digest === null);
  if (!head) throw corrupt();
  if (head.revision === null && head.manifest === '[]') return null;
  if (!isRevision(head.revision)) throw corrupt();
  const entries = parseManifest(head.manifest).filter(([field]) => !requested || requested.has(field));
  const chunks = new Map(rows.filter(({ digest }) => digest !== null).map(({ digest, payload }) => {
    const bytes = Buffer.from(payload);
    if (bytes.length > MAX_CHUNK_BYTES || digestOf(bytes) !== digest) throw corrupt();
    return [digest, bytes];
  }));
  const data = Object.fromEntries(entries.map(([field, hashes]) => {
    try {
      return [field, JSON.parse(Buffer.concat(hashes.map((digest) => chunks.get(digest))).toString('utf8'))];
    } catch {
      throw corrupt();
    }
  }));
  return { revision: head.revision, data };
}

// Callers retain the same revision and serialized payload when retrying an
// uncertain commit. A different head revision always requires reconciliation.
export async function saveSplitSnapshot(pool, serialized, { expectedRevision, revision, rexLeadImports = [] }) {
  if (!isRevision(revision) || (expectedRevision !== null && !isRevision(expectedRevision)) || revision === expectedRevision) {
    throw new TypeError('Expected a new snapshot revision and an explicit prior revision.');
  }
  return inTransaction(pool, 'BEGIN', (client) =>
    saveRevision(client, serialized, { expectedRevision, revision, rexLeadImports })
  );
}

async function saveRevision(client, serialized, { expectedRevision, revision, rexLeadImports = [] }) {
  const { manifest, manifestBytes, chunks, snapshot, fields } = buildManifest(serialized);
  const snapshotBytes = Buffer.byteLength(serialized);
  const { rows: [head] } = await client.query(
    "SELECT revision, parent_revision, manifest, fleet_revision FROM bridge_snapshot_head WHERE id = 'singleton' FOR UPDATE"
  );
  if (!head) throw corrupt();
  if (head.revision === revision) {
    if (head.parent_revision !== expectedRevision || head.manifest !== manifest) throw conflict();
    return { revision, snapshotBytes, manifestBytes, chunksWritten: 0, chunkBytesWritten: 0, recovered: true };
  }
  if (head.revision !== expectedRevision) throw conflict();
  const prior = parseManifest(head.manifest);
  const priorDigests = new Set(prior.flatMap(([, hashes]) => hashes));
  let chunksWritten = 0;
  let chunkBytesWritten = 0;
  for (const [digest, payload] of chunks) {
    if (priorDigests.has(digest)) continue;
    await client.query('INSERT INTO bridge_snapshot_chunks (digest, payload) VALUES ($1, $2)', [digest, payload]);
    chunksWritten++;
    chunkBytesWritten += payload.length;
  }
  const fleetManifest = (entries) => JSON.stringify(entries.filter(([field]) => FLEET_FIELDS.includes(field)));
  if (head.revision !== head.fleet_revision || fleetManifest(prior) !== fleetManifest(fields)) {
    await syncFleetEvidence(client, snapshot);
  }
  await client.query(
    "UPDATE bridge_snapshot_head SET revision = $1, parent_revision = $2, manifest = $3, fleet_revision = $1 WHERE id = 'singleton'",
    [revision, expectedRevision, manifest]
  );
  if (rexLeadImports.length) {
    await client.query(rexLeadImportEventInsert('$1'), [JSON.stringify(rexLeadImports)]);
  }
  for (const digest of priorDigests) {
    if (!chunks.has(digest)) {
      await client.query('DELETE FROM bridge_snapshot_chunks WHERE digest = $1', [digest]);
    }
  }
  return { revision, snapshotBytes, manifestBytes, chunksWritten, chunkBytesWritten, recovered: false };
}

export async function backfillSplitSnapshot(pool) {
  return inTransaction(pool, 'BEGIN', async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('pbk.bridge.split.backfill'))");
    await client.query(SPLIT_SNAPSHOT_SCHEMA);
    const { rows: [head] } = await client.query("SELECT revision, fleet_revision FROM bridge_snapshot_head WHERE id = 'singleton' FOR UPDATE");
    if (head.revision !== null) {
      if (head.revision !== head.fleet_revision) {
        const { data } = await loadSplitSnapshot(client, { fields: FLEET_FIELDS });
        await syncFleetEvidence(client, data);
        await client.query("UPDATE bridge_snapshot_head SET fleet_revision = revision WHERE id = 'singleton'");
      }
      return null;
    }
    // The table lock waits for pending legacy writes before taking the source
    // snapshot. The trigger fencing further writes commits with the backfill.
    await client.query(`
      LOCK TABLE bridge_state IN SHARE ROW EXCLUSIVE MODE;
      CREATE OR REPLACE FUNCTION reject_legacy_bridge_snapshot_write() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Legacy bridge snapshot is fenced'; END; $$;
      CREATE OR REPLACE TRIGGER bridge_state_split_write_fence
      BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON bridge_state
      FOR EACH STATEMENT EXECUTE FUNCTION reject_legacy_bridge_snapshot_write();
    `);
    const { rows: [legacy] } = await client.query("SELECT data::text AS serialized FROM bridge_state WHERE id = 'singleton'");
    if (!legacy) return null;
    return saveRevision(client, legacy.serialized, { expectedRevision: null, revision: randomUUID() });
  });
}

export async function readSplitPhoneDnc(client, phone) {
  const snapshot = await loadSplitSnapshot(client, { fields: ['dncEntries'] });
  if (!Array.isArray(snapshot?.data.dncEntries)) throw corrupt();
  return snapshot.data.dncEntries.some((entry) => {
    const digits = String(entry?.phone ?? '').replace(/\D/g, '');
    return (digits.length === 10 ? '+1' : '+') + digits === phone;
  });
}

export async function confirmSplitLeadIntake(queryable, lead, triage) {
  const fields = triage?.id ? ['leadImports', 'agentTasks'] : ['leadImports'];
  const snapshot = await loadSplitSnapshot(queryable, { fields });
  const leadId = lead.leadId || lead.id;
  if (!leadId || !lead.eventId || !Array.isArray(snapshot?.data.leadImports)) return false;
  const savedLead = snapshot.data.leadImports.some((entry) => entry?.leadId === leadId && entry.eventId === lead.eventId &&
    (!lead.rexImportEventId || entry.rexImportEventId === lead.rexImportEventId));
  if (!triage?.id) return savedLead;
  return savedLead && Array.isArray(snapshot.data.agentTasks) && snapshot.data.agentTasks.some((entry) =>
    entry?.id === triage.id && entry.correlationId === leadId);
}
