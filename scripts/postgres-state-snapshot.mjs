import { rexLeadImportEventInsert } from './rex-lead-import-events.mjs';

export function isRetryablePostgresSnapshotError(error) {
  const code = String(error?.code || '').toUpperCase();
  const message = String(error?.message || error || '');
  return (
    /^(08[0-9A-Z]{3}|57P0[123]|53300|55P03|PBK_POSTGRES_OPERATION_TIMEOUT|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE)$/.test(code) ||
    /not yet accepting connections|database system is starting up|connection terminated|terminating connection|connection ended unexpectedly|server closed the connection|query read timeout/i.test(message)
  );
}

function validateCandidate(candidate) {
  if (!candidate || !(candidate.expectedVersion === null ||
      (typeof candidate.expectedVersion === 'string' && /^\d+$/.test(candidate.expectedVersion)))) {
    throw Object.assign(new Error('Snapshot requires its original durable revision.'), { code: 'PBK_POSTGRES_SNAPSHOT_VERSION_REQUIRED' });
  }
  if (typeof candidate.serialized !== 'string') throw new TypeError('Snapshot requires serialized JSON.');
  JSON.parse(candidate.serialized);
}

export async function readPostgresSnapshotProof(pool, candidate) {
  validateCandidate(candidate);
  const current = await pool.query("SELECT xmin::text AS version FROM bridge_state WHERE id = 'singleton'");
  const version = current.rows[0]?.version ?? null;
  if (version === candidate.expectedVersion) return { outcome: 'not_committed', version };
  const existing = await pool.query(
    "SELECT data = $1::jsonb AS matches, xmin::text AS version FROM bridge_state WHERE id = 'singleton'",
    [candidate.serialized],
  );
  const row = existing.rows[0];
  return { outcome: row?.matches ? 'committed' : 'conflict', version: row?.version ?? null };
}

// Bind retries to the revision that produced the payload, not a later SELECT.
export async function writePostgresStateSnapshot(pool, candidate, {
  maxAttempts,
  delay = async () => {},
  onAttempt = () => {},
  rexLeadImports = [],
}) {
  validateCandidate(candidate);
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 8) {
    throw Object.assign(new Error('Invalid snapshot retry bound.'), { code: 'PBK_POSTGRES_SNAPSHOT_RETRY_INVALID' });
  }
  const { serialized, expectedVersion: version } = candidate;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    onAttempt(attempt);
    try {
      const snapshotSql = version === null
        ? `INSERT INTO bridge_state (id, data, updated_at)
           VALUES ('singleton', $1::jsonb, NOW())
           ON CONFLICT (id) DO NOTHING`
        : `UPDATE bridge_state SET data = $1::jsonb, updated_at = NOW()
           WHERE id = 'singleton' AND xmin::text = $2`;
      const params = version === null ? [serialized] : [serialized, version];
      const result = rexLeadImports.length
        ? await pool.query(`WITH saved AS (${snapshotSql} RETURNING id, xmin::text AS version), queued AS (
            ${rexLeadImportEventInsert('$' + (params.length + 1), 'WHERE EXISTS (SELECT 1 FROM saved)')}
          ) SELECT id, version FROM saved`, [...params, JSON.stringify(rexLeadImports)])
        : await pool.query(`${snapshotSql} RETURNING xmin::text AS version`, params);

      if (result.rowCount === 1 && typeof result.rows?.[0]?.version === 'string') {
        return { attempts: attempt, version: result.rows[0].version };
      }
      const proof = await readPostgresSnapshotProof(pool, candidate);
      if (proof.outcome === 'committed') return { attempts: attempt, version: proof.version };
      throw Object.assign(new Error('Postgres snapshot changed during the write.'), {
        code: 'PBK_POSTGRES_SNAPSHOT_CONFLICT',
      });
    } catch (error) {
      if (attempt === maxAttempts || !isRetryablePostgresSnapshotError(error)) throw error;
      await delay(attempt);
    }
  }
}
