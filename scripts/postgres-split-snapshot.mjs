import { createHash } from 'node:crypto';

const MIN_CHUNK_BYTES = 8 * 1024;
export const MAX_CHUNK_BYTES = 48 * 1024;
const MAX_MANIFEST_BYTES = 128 * 1024;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const isRevision = (value) => typeof value === 'string' && UUID.test(value);

// Rehearsal schema. The production bridge does not initialize or use these tables.
export const SPLIT_SNAPSHOT_SCHEMA = `
  CREATE TABLE bridge_snapshot_head (
    id text PRIMARY KEY CHECK (id = 'singleton'),
    revision uuid,
    parent_revision uuid,
    manifest text NOT NULL CHECK (octet_length(manifest) <= ${MAX_MANIFEST_BYTES})
  );
  CREATE TABLE bridge_snapshot_chunks (
    digest text PRIMARY KEY CHECK (digest ~ '^[a-f0-9]{64}$'),
    payload bytea NOT NULL CHECK (octet_length(payload) BETWEEN 1 AND ${MAX_CHUNK_BYTES})
  );
  ALTER TABLE bridge_snapshot_head ENABLE ROW LEVEL SECURITY;
  ALTER TABLE bridge_snapshot_chunks ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON bridge_snapshot_head, bridge_snapshot_chunks FROM PUBLIC;
  INSERT INTO bridge_snapshot_head (id, manifest) VALUES ('singleton', '[]');
`;

const digestOf = (bytes) => createHash('sha256').update(bytes).digest('hex');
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
  return { manifest, manifestBytes, chunks };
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

export async function loadSplitSnapshot(pool, { fields } = {}) {
  const requested = fields === undefined ? null : new Set(fields);
  return inTransaction(pool, 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY', async (client) => {
    const { rows: [head] } = await client.query(
      "SELECT revision, manifest FROM bridge_snapshot_head WHERE id = 'singleton'"
    );
    if (!head) throw corrupt();
    if (head.revision === null && head.manifest === '[]') return null;
    if (!isRevision(head.revision)) throw corrupt();
    const entries = parseManifest(head.manifest).filter(([field]) => !requested || requested.has(field));
    const digests = [...new Set(entries.flatMap(([, hashes]) => hashes))];
    const { rows } = digests.length
      ? await client.query('SELECT digest, payload FROM bridge_snapshot_chunks WHERE digest = ANY($1::text[])', [digests])
      : { rows: [] };
    const chunks = new Map(rows.map(({ digest, payload }) => {
      const bytes = Buffer.from(payload);
      if (bytes.length > MAX_CHUNK_BYTES || digestOf(bytes) !== digest) throw corrupt();
      return [digest, bytes];
    }));
    if (digests.some((digest) => !chunks.has(digest))) throw corrupt();
    const data = Object.fromEntries(entries.map(([field, hashes]) => {
      try {
        return [field, JSON.parse(Buffer.concat(hashes.map((digest) => chunks.get(digest))).toString('utf8'))];
      } catch {
        throw corrupt();
      }
    }));
    return { revision: head.revision, data };
  });
}

// Callers retain the same revision and serialized payload when retrying an
// uncertain commit. A different head revision always requires reconciliation.
export async function saveSplitSnapshot(pool, serialized, { expectedRevision, revision }) {
  if (!isRevision(revision) || (expectedRevision !== null && !isRevision(expectedRevision)) || revision === expectedRevision) {
    throw new TypeError('Expected a new snapshot revision and an explicit prior revision.');
  }
  const { manifest, manifestBytes, chunks } = buildManifest(serialized);
  const snapshotBytes = Buffer.byteLength(serialized);
  return inTransaction(pool, 'BEGIN', async (client) => {
    const { rows: [head] } = await client.query(
      "SELECT revision, parent_revision, manifest FROM bridge_snapshot_head WHERE id = 'singleton' FOR UPDATE"
    );
    if (!head) throw corrupt();
    if (head.revision === revision) {
      if (head.parent_revision !== expectedRevision || head.manifest !== manifest) throw conflict();
      return { revision, snapshotBytes, manifestBytes, chunksWritten: 0, chunkBytesWritten: 0, recovered: true };
    }
    if (head.revision !== expectedRevision) throw conflict();
    const priorDigests = new Set(parseManifest(head.manifest).flatMap(([, hashes]) => hashes));
    let chunksWritten = 0;
    let chunkBytesWritten = 0;
    for (const [digest, payload] of chunks) {
      if (priorDigests.has(digest)) continue;
      await client.query('INSERT INTO bridge_snapshot_chunks (digest, payload) VALUES ($1, $2)', [digest, payload]);
      chunksWritten++;
      chunkBytesWritten += payload.length;
    }
    await client.query(
      "UPDATE bridge_snapshot_head SET revision = $1, parent_revision = $2, manifest = $3 WHERE id = 'singleton'",
      [revision, expectedRevision, manifest]
    );
    for (const digest of priorDigests) {
      if (!chunks.has(digest)) {
        await client.query('DELETE FROM bridge_snapshot_chunks WHERE digest = $1', [digest]);
      }
    }
    return { revision, snapshotBytes, manifestBytes, chunksWritten, chunkBytesWritten, recovered: false };
  });
}
