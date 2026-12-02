import { createHash, randomUUID } from 'node:crypto';
import { canonicalJson, withPgTransaction } from './skill-governance-store.mjs';

const WORKSPACE = 'pbk';
const MINUTE = 60;
const DAY = 86400;
const PER_MINUTE = 6;
const PER_DAY = 200;
const unavailable = { ok: false, result: 'fsbo_governance_unavailable' };

export function hashFsboAuditEntry(previous, event) {
  return createHash('sha256').update(canonicalJson({ previous, event })).digest('hex');
}

async function lockWorkspace(client) {
  // Fixed FSBO/PBK namespace serializes reservations and audit appends across bridge processes.
  await client.query('SELECT pg_advisory_xact_lock($1::int, $2::int)', [1179861583, 5260107]);
}

async function appendAudit(client, phase, event) {
  const { rows: [entry] } = await client.query(
    'SELECT (SELECT event_hash FROM pbk_governance.fsbo_audit WHERE workspace = $1 ORDER BY id DESC LIMIT 1) AS previous, ' +
    'clock_timestamp() AS occurred_at', [WORKSPACE]);
  const { previous, occurred_at: timestamp } = entry;
  const evidence = { ...event, occurredAt: new Date(timestamp).toISOString() };
  await client.query(
    'INSERT INTO pbk_governance.fsbo_audit (workspace, request_id, phase, operator_bucket, previous_hash, event_hash, event, created_at) ' +
    'VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)',
    [WORKSPACE, event.requestId, phase, event.operatorBucket, previous, hashFsboAuditEntry(previous, evidence),
      JSON.stringify(evidence), evidence.occurredAt]);
}

async function reserve(pool, event) {
  return withPgTransaction(pool, async client => {
    await lockWorkspace(client);
    const { rows: [quota] } = await client.query(
      "SELECT count(*)::int AS daily, count(*) FILTER (WHERE created_at > statement_timestamp() - interval '1 minute')::int AS minute, " +
      'count(*) FILTER (WHERE operator_bucket = $2)::int AS operator_daily, ' +
      "count(*) FILTER (WHERE operator_bucket = $2 AND created_at > statement_timestamp() - interval '1 minute')::int AS operator_minute " +
      "FROM pbk_governance.fsbo_audit WHERE workspace = $1 AND phase = 'started' " +
      "AND created_at > statement_timestamp() - interval '1 day'", [WORKSPACE, event.operatorBucket]);
    if (quota.daily >= PER_DAY || quota.operator_daily >= PER_DAY) return DAY;
    if (quota.minute >= PER_MINUTE || quota.operator_minute >= PER_MINUTE) return MINUTE;
    await appendAudit(client, 'started', { ...event, type: 'fsbo.search.started' });
    return 0;
  });
}

export function createGovernedFsboSearch({ configured, enabled, getPool, feed }) {
  function blocked() {
    if (!configured) return { ok: false, result: 'fsbo_feed_not_configured' };
    if (!enabled) return { ok: false, result: 'fsbo_governance_not_ready' };
    return null;
  }

  async function search(criteria, operatorBucket, signal) {
    const refusal = blocked();
    if (refusal) return refusal;
    if (!['founder', 'team'].includes(operatorBucket)) return { ok: false, result: 'fsbo_search_auth_required' };
    const pool = getPool();
    if (!pool) return unavailable;
    const event = { requestId: randomUUID(), workspace: WORKSPACE, operatorBucket, scope: criteria.scope,
      maxAsk: criteria.maxAsk ?? null };
    try {
      const retryAfterSeconds = await reserve(pool, event);
      if (retryAfterSeconds) return { ok: false, result: 'fsbo_search_quota_exceeded', retryAfterSeconds };
    } catch { return unavailable; }

    const started = performance.now();
    let result;
    try { result = await feed(criteria, signal); }
    catch { result = { ok: false, result: 'fsbo_feed_unavailable' }; }
    try {
      await withPgTransaction(pool, async client => {
        await lockWorkspace(client);
        await appendAudit(client, 'finished', {
          ...event, type: 'fsbo.search', result: result.result, ok: result.ok === true,
          source: result.source ?? null, received: result.received ?? null, scanned: result.scanned ?? null,
          complete: result.complete ?? null, latencyMs: Math.round(performance.now() - started),
          httpStatus: result.httpStatus ?? null,
        });
      });
    } catch { return unavailable; }
    return result;
  }

  async function health() {
    const signal = 'fsbo.feed.healthy';
    const refusal = blocked();
    if (refusal) return { signal, healthy: false, status: refusal.result };
    try {
      const pool = getPool();
      if (!pool) throw new Error('No FSBO governance pool');
      const { rows } = await pool.query(
        'SELECT event, created_at FROM pbk_governance.fsbo_audit WHERE workspace = $1 ' +
        "AND phase = 'finished' AND event->>'result' <> 'fsbo_feed_cancelled' ORDER BY id DESC LIMIT 1", [WORKSPACE]);
      if (!rows.length) return { signal, healthy: false, status: 'unverified' };
      const { event, created_at: checkedAt } = rows[0];
      return { signal, healthy: event.ok, status: event.ok ? 'healthy' : 'degraded',
        checkedAt, lastHttpStatus: event.httpStatus, lastLatencyMs: event.latencyMs, lastError: event.ok ? null : event.result };
    } catch { return { signal, healthy: false, status: unavailable.result }; }
  }

  return { search, health };
}
