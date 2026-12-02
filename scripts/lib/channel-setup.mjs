import { createHash, randomUUID } from 'node:crypto';
export function setupApprovalPresentation(binding) {
  const amount = (value) => `${binding.currency} ${(value / 100).toFixed(2)}`;
  return {
    type: 'channel-setup',
    provider: 'setup',
    source: 'channel-setup',
    leadName: 'PBK channel setup',
    address: binding.target,
    notes: `${binding.action}: ${binding.target}\nPayable additional cost (tax included): ${amount(binding.quote.additionalMinor)}\nRecurring: ${amount(binding.quote.recurringMinor)} / ${binding.quote.term}\nMaximum additional charge: ${amount(binding.ceilingMinor)}\nExpires: ${binding.expiresAt}\nApproving permits this exact setup step only. No outreach or campaign launch.`,
  };
}
const receiptId = (value) =>
  /^(?:\d{1,30}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}|receipt-[a-z0-9-]{1,60})$/i.test(
    String(value || '')
  )
    ? String(value)
    : '';
// Deliberately expose categories, never the raw provider error (which may contain credentials).
export function diagnoseSender(record = {}) {
  const error = JSON.stringify(
    record.status_errors || record.statusErrors || record.error || ''
  ).toLowerCase();
  const disabled = /aadsts50057|user.{0,25}disabled/.test(error);
  const smtp = /smtp.{0,30}(disabled|not enabled)|smtp_auth_disabled/.test(error);
  const issue = disabled
    ? 'microsoft_user_disabled'
    : smtp
      ? 'smtp_auth_disabled'
      : record.setupPending || record.setup_pending
        ? 'setup_pending'
        : Number(record.status) < 0
          ? 'sender_error'
          : error && !['""', '{}', 'null'].includes(error)
            ? 'sender_error'
            : null;
  return {
    state: issue ? 'blocked' : 'unknown',
    issue,
    deliveryVerified: false,
    nextStep: disabled
      ? 'Ask your Microsoft administrator to review this user and license.'
      : smtp
        ? 'Review tenant policy with your administrator; reconnect through Microsoft OAuth.'
        : issue
          ? 'Review the account in Instantly, then refresh evidence.'
          : 'Authentication and delivery need verification.',
  };
}
export function consentPermission({ value, trusted = false, dnd = true, optedOut = false } = {}) {
  return value === true && trusted === true && dnd === false && optedOut === false
    ? 'inquiry_only'
    : 'not_granted';
}
export function isReadOnlyAdvice(params = {}) {
  return (
    params.readOnly === true ||
    params.noProviderWrites === true ||
    params.providerWrites === false ||
    params.remember === false
  );
}
export const SETUP_ACTIONS = Object.freeze({
  email_repair: {
    label: 'Repair existing sender',
    provider: 'instantly',
    handoff: 'https://app.instantly.ai/app/accounts',
  },
  domain_purchase: {
    label: 'New domain',
    provider: 'godaddy',
    handoff: 'https://www.godaddy.com/domains',
  },
  mailbox_create: {
    label: 'New mailbox',
    provider: 'godaddy',
    handoff: 'https://www.godaddy.com/email',
  },
  phone_verify: {
    label: 'Phone verification',
    provider: 'telnyx',
    handoff: 'https://portal.telnyx.com/',
  },
  phone_order: {
    label: 'New phone number',
    provider: 'telnyx',
    handoff: 'https://portal.telnyx.com/',
  },
});
const canonical = (value) =>
  JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : v
  );
const hash = (value) => createHash('sha256').update(canonical(value)).digest('hex');
export const channelSetupBindingHash = hash;
const stamp = (now) => now().toISOString();
const fail = (code) => {
  throw Object.assign(new Error(code), { code });
};
function scope(principal, admin = false) {
  if (principal?.workspaceId !== 'pbk') fail('workspace_not_allowed');
  if (!principal.actor) fail('actor_required');
  if (admin && principal.role !== 'admin') fail('admin_required');
  return principal.workspaceId;
}
function targetFor(action, raw) {
  const target = String(raw || '')
    .trim()
    .toLowerCase();
  const domain = /^(?=.{3,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
  if (!Object.hasOwn(SETUP_ACTIONS, action) || target.length > 254 || /[\s\x00-\x1f]/.test(target))
    fail('invalid_target');
  if (
    action.startsWith('phone_')
      ? !/^\+[1-9]\d{7,14}$/.test(target)
      : action === 'domain_purchase'
        ? !domain.test(target)
        : !/^[-a-z0-9._+]+@/.test(target) || !domain.test(target.split('@')[1] || '')
  )
    fail('invalid_target');
  return target;
}
function checkedQuote(raw, now) {
  const expiry = Date.parse(raw?.expiresAt || '');
  const time = now().getTime();
  if (
    !raw ||
    raw.currency !== 'USD' ||
    !Number.isSafeInteger(raw.additionalMinor) ||
    raw.additionalMinor < 0 ||
    !Number.isSafeInteger(raw.recurringMinor) ||
    raw.recurringMinor < 0 ||
    !['one_time', 'month', 'year'].includes(raw.term) ||
    !Number.isFinite(expiry) ||
    expiry <= time ||
    expiry > time + 15 * 60 * 1000 ||
    typeof raw.source !== 'string' ||
    raw.taxIncluded !== true
  )
    fail('invalid_quote');
  return {
    currency: 'USD',
    additionalMinor: raw.additionalMinor,
    recurringMinor: raw.recurringMinor,
    term: raw.term,
    source: raw.source.slice(0, 80),
    expiresAt: raw.expiresAt,
    sku: String(raw.sku || '').slice(0, 100),
    quantity: raw.quantity || 1,
    taxIncluded: raw.taxIncluded === true,
  };
}
const costIdentity = (q) => ({
  currency: q.currency,
  additionalMinor: q.additionalMinor,
  recurringMinor: q.recurringMinor,
  term: q.term,
  sku: q.sku,
  quantity: q.quantity,
  taxIncluded: q.taxIncluded,
});
export function createChannelSetupService({
  store,
  inspect = async () => ({}),
  adapters = {},
  createApproval,
  getApproval,
  findApproval,
  resolveDispatch,
  dispatch,
  now = () => new Date(),
} = {}) {
  const durable = () => {
    if (store?.durable !== true) fail('durable_store_unavailable');
  };
  const load = async (p, id, version) => {
    scope(p);
    durable();
    const j = await store.get(p.workspaceId, id);
    if (!j) fail('job_not_found');
    if (version !== undefined && j.version !== version) fail('version_conflict');
    return j;
  };
  const save = async (j, status, actor, changes = {}) => {
    const updated = {
      ...j,
      ...changes,
      status,
      version: j.version + 1,
      updatedAt: stamp(now),
      history: [
        ...j.history,
        { status, actor, at: stamp(now), approvalId: changes.approvalId || j.approvalId || null },
      ],
    };
    return store.update(updated, j.version);
  };
  const adapterFor = (j) => adapters[j.action];
  const inventoryHold = async (j, adapter) => {
    if (!['domain_purchase', 'mailbox_create', 'phone_order'].includes(j.action)) return null;
    const inventory = await adapter.inspectTarget?.({
      target: j.target,
      workspaceId: j.workspaceId,
    });
    return inventory?.exists === true
      ? 'resource_already_exists'
      : inventory?.exists === false
        ? null
        : 'resource_inventory_unverified';
  };
  const approvalValid = async (j) => {
    const a = await getApproval?.(j.approvalId);
    if (
      !a ||
      a.status !== 'approved' ||
      canonical(a.metadata?.channelSetup) !== canonical(j.binding) ||
      Date.parse(j.binding.expiresAt) <= now().getTime() ||
      j.binding.workspaceId !== j.workspaceId ||
      j.binding.target !== j.target ||
      j.binding.action !== j.action ||
      j.binding.payloadHash !==
        hash({ action: j.action, target: j.target, quote: costIdentity(j.quote) })
    )
      fail('approval_invalid_or_expired');
  };
  return {
    status() {
      return {
        mode: 'approval_safe_setup',
        nativeWritesBlocked: true,
        outreachAllowed: false,
        stagingActivationBlockers: ['provider_execution_adapters_disabled', 'shared_resource_dispatch_requires_separate_staging_qualification'],
        durableStoreConfigured: store?.durable === true,
        actions: Object.entries(SETUP_ACTIONS).map(([action, meta]) => ({
          action,
          ...meta,
          executionAvailable: !!(
            adapters[action]?.execute &&
            adapters[action]?.quote &&
            dispatch &&
            createApproval &&
            getApproval
          ),
          reason: adapters[action]?.execute
            ? 'A current quote and admin approval are required.'
            : 'Supported provider execution is not configured. Use the official handoff, then refresh evidence.',
        })),
      };
    },
    async inspect(p) {
      scope(p);
      return {
        checkedAt: stamp(now),
        ...(await inspect()),
        nativeWritesBlocked: true,
        outreachAllowed: false,
      };
    },
    async list(p) {
      scope(p);
      durable();
      return store.list(p.workspaceId);
    },
    async create(p, input) {
      scope(p);
      durable();
      const action = input.action,
        target = targetFor(action, input.target);
      const at = stamp(now);
      const existing = (await store.list(p.workspaceId)).find(
        (j) =>
          j.action === action &&
          j.target === target &&
          !['cancelled', 'failed', 'complete'].includes(j.status)
      );
      if (existing) return existing;
      return store.create({
        id: randomUUID(),
        workspaceId: p.workspaceId,
        action,
        target,
        provider: SETUP_ACTIONS[action].provider,
        version: 1,
        status: 'draft',
        createdAt: at,
        updatedAt: at,
        history: [{ status: 'draft', actor: p.actor, at }],
        quote: null,
        approvalId: null,
      });
    },
    async quote(p, id, version) {
      const j = await load(p, id, version);
      if (/reconciliation/.test(j.reason || '')) fail('approval_reconciliation_required');
      if (!['draft', 'blocked', 'quote_ready', 'expired'].includes(j.status)) fail('not_quotable');
      const adapter = adapterFor(j);
      if (!adapter?.quote || !adapter?.execute)
        return save(j, 'blocked', p.actor, {
          reason: 'provider_execution_unavailable',
          handoff: SETUP_ACTIONS[j.action].handoff,
        });
      const inventoryReason = await inventoryHold(j, adapter);
      if (inventoryReason) return save(j, 'blocked', p.actor, { reason: inventoryReason });
      const quote = checkedQuote(
        await adapter.quote({ target: j.target, workspaceId: j.workspaceId }),
        now
      );
      return save(j, 'quote_ready', p.actor, { quote, reason: null });
    },
    async requestApproval(p, id, version, { ceilingMinor } = {}) {
      scope(p, true);
      const j = await load(p, id, version);
      if (j.status !== 'quote_ready' || !createApproval) fail('not_quotable');
      checkedQuote(j.quote, now);
      if (!Number.isSafeInteger(ceilingMinor) || ceilingMinor < j.quote.additionalMinor)
        fail('budget_ceiling_required');
      const binding = {
        workspaceId: j.workspaceId,
        jobId: j.id,
        action: j.action,
        target: j.target,
        actor: p.actor,
        role: p.role,
        ceilingMinor,
        currency: j.quote.currency,
        quote: costIdentity(j.quote),
        expiresAt: j.quote.expiresAt,
        payloadHash: hash({ action: j.action, target: j.target, quote: costIdentity(j.quote) }),
      };
      const claimed = await save(j, 'approval_creating', p.actor, { binding });
      try {
        const a = await createApproval(binding);
        if (!a?.id) fail('approval_creation_unconfirmed');
        return save(claimed, 'awaiting_approval', p.actor, { approvalId: a.id });
      } catch {
        return save(claimed, 'blocked', p.actor, {
          reason: 'approval_creation_requires_reconciliation',
        });
      }
    },
    async resume(p, id, version) {
      scope(p, true);
      let j = await load(p, id, version);
      if (j.status !== 'awaiting_approval') fail('not_dispatchable');
      if (Date.parse(j.binding?.expiresAt || '') <= now().getTime())
        return save(j, 'expired', p.actor, { reason: 'approval_expired' });
      const adapter = adapterFor(j);
      if (!adapter?.execute || !dispatch || !getApproval) fail('provider_execution_unavailable');
      await approvalValid(j);
      j = await save(j, 'dispatching', p.actor);
      try {
        const sent = await dispatch({
          approvalId: j.approvalId,
          workspaceId: j.workspaceId,
          toolName: 'channel-setup',
          bindingHash: hash(j.binding),
          resourceKey: `channel-setup:${j.provider}:${j.action}:${j.target}`,
          execute: async () => {
            // Recheck while holding the shared resource lease, immediately before the effect.
            try {
              await approvalValid(j);
              const current = checkedQuote(
                await adapter.quote({ target: j.target, workspaceId: j.workspaceId }),
                now
              );
              if (canonical(costIdentity(current)) !== canonical(costIdentity(j.quote)))
                return { ok: false, held: true, reason: 'quote_changed' };
              const hold = await inventoryHold(j, adapter);
              if (hold) return { ok: false, held: true, reason: hold };
              await approvalValid(j);
            } catch {
              return { ok: false, held: true, reason: 'preflight_requires_reapproval' };
            }
            try {
              const raw = await adapter.execute({
                target: j.target,
                workspaceId: j.workspaceId,
                approvalId: j.approvalId,
                quote: j.quote,
              });
              const id = receiptId(raw?.providerReceiptId);
              if (raw?.ok !== true || !id) throw Error('provider_outcome_unconfirmed');
              return { ok: true, providerReceiptId: id };
            } catch {
              throw Error('provider_outcome_unconfirmed');
            }
          },
        });
        if (sent?.value?.held)
          return save(
            j,
            ['quote_changed', 'preflight_requires_reapproval'].includes(sent.value.reason)
              ? 'expired'
              : 'blocked',
            p.actor,
            { reason: sent.value.reason }
          );
        if (!sent?.value?.ok)
          return save(j, 'reconciliation_required', p.actor, {
            reason: 'provider_outcome_unconfirmed',
          });
        j = await save(j, 'verifying', p.actor, {
          providerReceiptId: String(sent.value.providerReceiptId || '').slice(0, 150),
        });
        const verified = await Promise.resolve()
          .then(() =>
            adapter.verify?.({
              target: j.target,
              receiptId: j.providerReceiptId,
              workspaceId: j.workspaceId,
            })
          )
          .catch(() => null);
        return save(j, verified?.ok === true ? 'complete' : 'verification_pending', p.actor, {
          verifiedAt: verified?.ok === true ? stamp(now) : null,
        });
      } catch {
        return save(j, 'reconciliation_required', p.actor, {
          reason: 'provider_outcome_unconfirmed',
        });
      }
    },
    async verify(p, id, version) {
      const j = await load(p, id, version);
      if (!['verifying', 'verification_pending'].includes(j.status)) fail('not_verifiable');
      const adapter = adapterFor(j);
      if (!adapter?.verify) fail('provider_verification_unavailable');
      const result = await Promise.resolve()
        .then(() =>
          adapter.verify({
            target: j.target,
            receiptId: j.providerReceiptId,
            workspaceId: j.workspaceId,
          })
        )
        .catch(() => null);
      if (result?.ok===true && j.needsDispatchReconciliation) {
        scope(p,true);
        const resolved=await resolveDispatch?.(j,{ok:true,receiptId:j.providerReceiptId,at:stamp(now)});
        if(resolved?.ok!==true)return save(j,'verification_pending',p.actor,{reason:'dispatch_reconciliation_required'});
      }
      return save(j, result?.ok === true ? 'complete' : 'verification_pending', p.actor, {
        verifiedAt: result?.ok === true ? stamp(now) : null,
        needsDispatchReconciliation: result?.ok===true ? false : j.needsDispatchReconciliation===true,
        reason: result?.ok===true ? null : j.reason,
      });
    },
    async reconcile(p, id, version) {
      scope(p, true);
      let j = await load(p, id, version);
      if (
        j.status === 'approval_creating' ||
        j.reason === 'approval_creation_requires_reconciliation'
      ) {
        const a = await findApproval?.(j.binding);
        if (a?.id && canonical(a.metadata?.channelSetup) === canonical(j.binding))
          return save(j, 'awaiting_approval', p.actor, { approvalId: a.id, reason: null });
        return save(j, 'blocked', p.actor, { reason: 'approval_creation_requires_reconciliation' });
      }
      if (!['dispatching', 'reconciliation_required'].includes(j.status)) fail('not_reconcilable');
      const adapter = adapterFor(j);
      const result = await Promise.resolve()
        .then(() =>
          adapter?.reconcile?.({
            target: j.target,
            approvalId: j.approvalId,
            workspaceId: j.workspaceId,
          })
        )
        .catch(() => null);
      const idResult = receiptId(result?.providerReceiptId);
      if (result?.found === true && idResult)
        return save(j, 'verification_pending', p.actor, {
          providerReceiptId: idResult,
          needsDispatchReconciliation: true,
          reason: null,
        });
      return save(j, 'reconciliation_required', p.actor, {
        reason: 'provider_outcome_unconfirmed',
      });
    },
    async cancel(p, id, version) {
      scope(p, true);
      const j = await load(p, id, version);
      if (
        !['draft', 'quote_ready', 'expired', 'awaiting_approval', 'blocked'].includes(j.status) ||
        /reconciliation/.test(j.reason || '')
      )
        fail('not_cancellable');
      return save(j, 'cancelled', p.actor);
    },
  };
}
