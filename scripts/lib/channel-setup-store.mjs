// The migration is deliberately not applied here. Reads/preflights never create schema.
import { channelSetupBindingHash } from './channel-setup.mjs';
export async function resolveSetupDispatchHold(
  pool,
  job,
  verification,
  { now = () => new Date() } = {}
) {
  const at = Date.parse(verification?.at || '');
  if (
    !pool ||
    job?.workspaceId !== 'pbk' ||
    !job.binding ||
    !job.approvalId ||
    !job.providerReceiptId ||
    verification?.ok !== true ||
    verification.receiptId !== job.providerReceiptId ||
    !Number.isFinite(at) ||
    Math.abs(now().getTime() - at) > 60000
  )
    return { ok: false };
  const resourceKey = `channel-setup:${job.provider}:${job.action}:${job.target}`;
  const lock = `pbk-provider-resource:pbk:${resourceKey}`;
  let client,
    locked = false;
  try {
    client = await pool.connect();
    locked =
      (await client.query('SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS locked', [lock]))
        .rows[0]?.locked === true;
    if (!locked) return { ok: false };
    const args = ['pbk', job.approvalId, resourceKey, channelSetupBindingHash(job.binding)];
    const result = await client.query(
      "SELECT status, attempt_token FROM public.provider_action_dispatches WHERE workspace_id=$1 AND approval_id=$2 AND resource_key=$3 AND binding_hash=$4 AND tool_name='channel-setup'",
      args
    );
    if (result.rows.length !== 1) return { ok: false };
    const row = result.rows[0];
    if (row.status === 'completed') return { ok: true };
    if (!['dispatching', 'reconciliation_required'].includes(row.status)) return { ok: false };
    const proof = {
      receiptId: verification.receiptId,
      verifiedAt: verification.at,
      target: job.target,
      previousStatus: row.status,
    };
    const updated = await client.query(
      `UPDATE public.provider_action_dispatches SET status='completed',result=COALESCE(result,'{}'::jsonb)||jsonb_build_object('setupReconciliation',$5::jsonb),completed_at=NOW(),updated_at=NOW()
    WHERE workspace_id=$1 AND approval_id=$2 AND resource_key=$3 AND binding_hash=$4 AND tool_name='channel-setup' AND status=$6 AND attempt_token=$7 RETURNING approval_id`,
      [...args, JSON.stringify(proof), row.status, row.attempt_token]
    );
    return { ok: updated.rows.length === 1 };
  } catch {
    return { ok: false };
  } finally {
    if (client) {
      if (locked)
        await client
          .query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [lock])
          .catch(() => {});
      client.release();
    }
  }
}
export async function findSetupApproval(pool, binding, normalize = (row) => row) {
  if (!pool || !binding?.jobId || binding.workspaceId !== 'pbk') return null;
  const result = await pool.query(
    "SELECT * FROM public.approvals WHERE workspace_id='pbk' AND payload->'metadata'->'channelSetup'=$1::jsonb LIMIT 2",
    [JSON.stringify(binding)]
  );
  return result.rows.length === 1 ? normalize(result.rows[0]) : null;
}
export function createChannelSetupStore(pool) {
  const ready = () => {
    if (!pool) throw Error('durable_store_unavailable');
  };
  return {
    durable: !!pool,
    async available() {
      if (!pool) return false;
      const r = await pool.query(
        "SELECT to_regclass('public.pbk_channel_setup_jobs') IS NOT NULL AS available"
      );
      return r.rows[0]?.available === true;
    },
    async list(workspace) {
      ready();
      const r = await pool.query(
        'SELECT job FROM public.pbk_channel_setup_jobs WHERE workspace_id=$1 ORDER BY updated_at DESC LIMIT 100',
        [workspace]
      );
      return r.rows.map((r) => r.job);
    },
    async get(workspace, id) {
      ready();
      const r = await pool.query(
        'SELECT job FROM public.pbk_channel_setup_jobs WHERE workspace_id=$1 AND id=$2',
        [workspace, id]
      );
      return r.rows[0]?.job || null;
    },
    async create(job) {
      ready();
      const r = await pool.query(
        `INSERT INTO public.pbk_channel_setup_jobs(id,workspace_id,resource_key,status,version,job)
   VALUES($1,$2,$3,$4,$5,$6::jsonb) ON CONFLICT DO NOTHING RETURNING job`,
        [
          job.id,
          job.workspaceId,
          `${job.action}:${job.target}`,
          job.status,
          job.version,
          JSON.stringify(job),
        ]
      );
      if (r.rows[0]) return r.rows[0].job;
      const existing = await pool.query(
        "SELECT job FROM public.pbk_channel_setup_jobs WHERE workspace_id=$1 AND resource_key=$2 AND status NOT IN ('complete','cancelled','failed')",
        [job.workspaceId, `${job.action}:${job.target}`]
      );
      if (!existing.rows[0]) throw Error('version_conflict');
      return existing.rows[0].job;
    },
    async update(job, version) {
      ready();
      const r = await pool.query(
        'UPDATE public.pbk_channel_setup_jobs SET status=$4,version=$5,job=$6::jsonb,updated_at=NOW() WHERE workspace_id=$1 AND id=$2 AND version=$3 RETURNING job',
        [job.workspaceId, job.id, version, job.status, job.version, JSON.stringify(job)]
      );
      if (!r.rows[0]) throw Error('version_conflict');
      return r.rows[0].job;
    },
  };
}
