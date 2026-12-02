import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import {
  diagnoseSender,
  consentPermission,
  isReadOnlyAdvice,
  createChannelSetupService,
  setupApprovalPresentation,
  channelSetupBindingHash,
} from './lib/channel-setup.mjs';
import { handleChannelSetupHttp } from './lib/channel-setup-http.mjs';
import {
  createChannelSetupStore,
  findSetupApproval,
  resolveSetupDispatchHold,
} from './lib/channel-setup-store.mjs';
import { providerReadiness } from '../src/app/utils/providerReadiness.js';
const admin = { workspaceId: 'pbk', actor: 'QA admin', role: 'admin' };
test('an in-flight shared resource lock prevents reconciliation updates', async () => {
  const statements = [];
  const client = {
    query: async (sql) => {
      statements.push(sql);
      return { rows: [{ locked: false }] };
    },
    release() {
      statements.push('released');
    },
  };
  const job = {
    workspaceId: 'pbk',
    binding: { jobId: 'job' },
    approvalId: 'approval-test',
    providerReceiptId: 'receipt-test',
  };
  const r = await resolveSetupDispatchHold(
    { connect: async () => client },
    job,
    { ok: true, receiptId: 'receipt-test', at: '2026-12-02T22:00:00Z' },
    { now: () => new Date('2026-12-02T22:00:00Z') }
  );
  assert.equal(r.ok, false);
  assert.equal(
    statements.some((s) => s.startsWith('UPDATE')),
    false
  );
  assert.equal(statements.at(-1), 'released');
});
test('hold resolution uses the exact shared dispatcher advisory lock function and seed', () => {
  const setup = readFileSync(new URL('./lib/channel-setup-store.mjs', import.meta.url), 'utf8');
  const shared = readFileSync(new URL('./provider-action-dispatch.mjs', import.meta.url), 'utf8');
  assert(shared.includes('pg_advisory_lock(hashtextextended($1, 0))'));
  assert(setup.includes('pg_try_advisory_lock(hashtextextended($1, 0))'));
  assert(setup.includes('pg_advisory_unlock(hashtextextended($1, 0))'));
});
test('verified receipt resolves the matching shared hold under its resource lock, retaining prior evidence', async () => {
  const job = {
    workspaceId: 'pbk',
    approvalId: 'approval-test',
    provider: 'godaddy',
    action: 'mailbox_create',
    target: 'qa@example.invalid',
    providerReceiptId: 'receipt-test',
    binding: { jobId: 'job' },
  };
  const statements = [];
  const client = {
    query: async (sql, args) => {
      statements.push(sql);
      if (sql.includes('pg_try_advisory_lock')) return { rows: [{ locked: true }] };
      if (sql.startsWith('SELECT status'))
        return { rows: [{ status: 'reconciliation_required', attempt_token: 'attempt-test' }] };
      if (sql.startsWith('UPDATE')) return { rows: [{ approval_id: 'approval-test' }] };
      return { rows: [] };
    },
    release() {
      statements.push('released');
    },
  };
  const result = await resolveSetupDispatchHold(
    { connect: async () => client },
    job,
    { ok: true, receiptId: 'receipt-test', at: '2026-12-02T22:00:00Z' },
    { now: () => new Date('2026-12-02T22:00:00Z') }
  );
  assert.equal(result.ok, true);
  assert(statements.some((s) => s.includes("'setupReconciliation'")));
  assert(statements.some((s) => s.includes('pg_advisory_unlock')));
  assert.equal(statements.at(-1), 'released');
  assert(statements.every((s) => !s.includes('CREATE TABLE')));
});
test('receipt verification does not report completion while the shared dispatch hold remains', async () => {
  const f = fixture();
  let j = await f.service.create(admin, { action: 'mailbox_create', target: 'qa@example.invalid' });
  f.rows.set(j.id, {
    ...j,
    status: 'verification_pending',
    needsDispatchReconciliation: true,
    providerReceiptId: 'receipt-test',
  });
  j = await f.service.verify(admin, j.id, j.version);
  assert.equal(j.status, 'verification_pending');
  assert.equal(j.reason, 'dispatch_reconciliation_required');
});
test('approval recovery queries exact workspace and binding without recent-list pagination', async () => {
  const binding = { jobId: 'job', workspaceId: 'pbk', payloadHash: 'hash' };
  let captured;
  const result = await findSetupApproval(
    {
      query: async (sql, args) => {
        captured = { sql, args };
        return { rows: [{ id: 'exact' }] };
      },
    },
    binding
  );
  assert.equal(result.id, 'exact');
  assert.match(captured.sql, /payload->'metadata'->'channelSetup'=\$1::jsonb/);
  assert.deepEqual(JSON.parse(captured.args[0]), binding);
});
test('shared hold resolution requires verified receipt evidence and never initializes schema', async () => {
  let queries = 0;
  const pool = {
    connect: async () => {
      queries++;
      throw Error('should_not_connect');
    },
  };
  assert.equal((await resolveSetupDispatchHold(pool, {}, {})).ok, false);
  assert.equal(queries, 0);
});
test('approval expiry or revocation during in-lease preflight prevents execution', async () => {
  for (const change of ['expiry', 'revocation']) {
    let effects = 0,
      time = '2026-12-02T22:00:00Z',
      reads = 0;
    const f = fixture({
      now: () => new Date(time),
      adapters: {
        mailbox_create: {
          inspectTarget: async () => {
            if (reads > 1 && change === 'revocation')
              f.approvals.get('approval-test').status = 'rejected';
            return { exists: false };
          },
          quote: async () => {
            reads++;
            if (reads > 1 && change === 'expiry') time = '2026-12-02T22:11:00Z';
            return {
              currency: 'USD',
              additionalMinor: 100,
              recurringMinor: 100,
              term: 'year',
              source: 'provider',
              taxIncluded: true,
              expiresAt: reads > 1 ? '2026-12-02T22:20:00Z' : '2026-12-02T22:10:00Z',
            };
          },
          execute: async () => {
            effects++;
            return { ok: true, providerReceiptId: 'receipt-test' };
          },
          verify: async () => ({ ok: true }),
        },
      },
    });
    let j = await f.service.create(admin, {
      action: 'mailbox_create',
      target: 'qa@example.invalid',
    });
    j = await f.service.quote(admin, j.id, j.version);
    j = await f.service.requestApproval(admin, j.id, j.version, { ceilingMinor: 100 });
    f.approvals.get('approval-test').status = 'approved';
    j = await f.service.resume(admin, j.id, j.version);
    assert.equal(effects, 0);
    assert.equal(j.status, 'expired');
  }
});
test('the action allowlist rejects prototype properties and arbitrary targets', async () => {
  const f = fixture();
  for (const action of ['constructor', '__proto__', 'toString'])
    await assert.rejects(
      () => f.service.create(admin, { action, target: 'qa@example.invalid' }),
      /invalid_target/
    );
});
test('concurrent attempts on one job cannot both dispatch', async () => {
  const f = fixture();
  let j = await f.service.create(admin, { action: 'mailbox_create', target: 'qa@example.invalid' });
  j = await f.service.quote(admin, j.id, j.version);
  j = await f.service.requestApproval(admin, j.id, j.version, { ceilingMinor: 2500 });
  f.approvals.get('approval-test').status = 'approved';
  const attempts = await Promise.allSettled([
    f.service.resume(admin, j.id, j.version),
    f.service.resume(admin, j.id, j.version),
  ]);
  assert.equal(attempts.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(f.effects, 1);
});
test('price and inventory are revalidated inside the acquired resource lease', async () => {
  let leased = false,
    effects = 0;
  const f = fixture({
    adapters: {
      mailbox_create: {
        inspectTarget: async () => ({ exists: false }),
        quote: async () => ({
          currency: 'USD',
          additionalMinor: leased ? 200 : 100,
          recurringMinor: 100,
          term: 'year',
          source: 'provider',
          taxIncluded: true,
          expiresAt: '2026-12-02T22:10:00Z',
        }),
        execute: async () => {
          effects++;
          return { ok: true };
        },
      },
    },
    dispatch: async (p) => {
      leased = true;
      return { value: await p.execute() };
    },
  });
  let j = await f.service.create(admin, { action: 'mailbox_create', target: 'qa@example.invalid' });
  j = await f.service.quote(admin, j.id, j.version);
  j = await f.service.requestApproval(admin, j.id, j.version, { ceilingMinor: 200 });
  f.approvals.get('approval-test').status = 'approved';
  j = await f.service.resume(admin, j.id, j.version);
  assert.equal(effects, 0);
  assert.equal(j.status, 'expired');
});
test('provider responses and errors are sanitized before the durable dispatch boundary', async () => {
  for (const throwing of [false, true]) {
    let persisted;
    const f = fixture({
      adapters: {
        mailbox_create: {
          inspectTarget: async () => ({ exists: false }),
          quote: async () => ({
            currency: 'USD',
            additionalMinor: 100,
            recurringMinor: 100,
            term: 'year',
            source: 'provider',
            taxIncluded: true,
            expiresAt: '2026-12-02T22:10:00Z',
          }),
          execute: async () => {
            if (throwing) throw Error('password=sensitive-test');
            return { ok: true, providerReceiptId: 'receipt-safe', access_token: 'sensitive-test' };
          },
          verify: async () => ({ ok: true }),
        },
      },
      dispatch: async (p) => {
        try {
          persisted = await p.execute();
        } catch (e) {
          persisted = { error: e.message };
        }
        return { value: persisted };
      },
    });
    let j = await f.service.create(admin, {
      action: 'mailbox_create',
      target: 'qa@example.invalid',
    });
    j = await f.service.quote(admin, j.id, j.version);
    j = await f.service.requestApproval(admin, j.id, j.version, { ceilingMinor: 100 });
    f.approvals.get('approval-test').status = 'approved';
    j = await f.service.resume(admin, j.id, j.version);
    assert(persisted);
    assert.equal(JSON.stringify(persisted).includes('sensitive-test'), false);
    assert.equal(JSON.stringify(j).includes('sensitive-test'), false);
  }
});
test('expired approved jobs can return to quotation rather than permanently holding the resource', async () => {
  let time = '2026-12-02T22:00:00Z';
  const f = fixture({ now: () => new Date(time) });
  let j = await f.service.create(admin, { action: 'mailbox_create', target: 'qa@example.invalid' });
  j = await f.service.quote(admin, j.id, j.version);
  j = await f.service.requestApproval(admin, j.id, j.version, { ceilingMinor: 2500 });
  f.approvals.get('approval-test').status = 'approved';
  time = '2026-12-02T22:11:00Z';
  j = await f.service.resume(admin, j.id, j.version);
  assert.equal(j.status, 'expired');
  assert.equal(f.effects, 0);
});
test('verification can resume without repeating the provider effect', async () => {
  let verified = false,
    effects = 0;
  const f = fixture({
    adapters: {
      mailbox_create: {
        inspectTarget: async () => ({ exists: false }),
        quote: async () => ({
          currency: 'USD',
          additionalMinor: 100,
          recurringMinor: 100,
          term: 'year',
          source: 'provider',
          taxIncluded: true,
          expiresAt: '2026-12-02T22:10:00Z',
        }),
        execute: async () => {
          effects++;
          return { ok: true, providerReceiptId: 'receipt-test' };
        },
        verify: async () => ({ ok: verified }),
      },
    },
  });
  let j = await f.service.create(admin, { action: 'mailbox_create', target: 'qa@example.invalid' });
  j = await f.service.quote(admin, j.id, j.version);
  j = await f.service.requestApproval(admin, j.id, j.version, { ceilingMinor: 100 });
  f.approvals.get('approval-test').status = 'approved';
  j = await f.service.resume(admin, j.id, j.version);
  assert.equal(j.status, 'verification_pending');
  verified = true;
  j = await f.service.verify(admin, j.id, j.version);
  assert.equal(j.status, 'complete');
  assert.equal(effects, 1);
});
test('an uncertain or crash-held job cannot be cancelled to release the resource lock', async () => {
  const f = fixture();
  let j = await f.service.create(admin, { action: 'mailbox_create', target: 'qa@example.invalid' });
  f.rows.set(j.id, { ...j, status: 'dispatching' });
  await assert.rejects(() => f.service.cancel(admin, j.id, j.version), /not_cancellable/);
  j = await f.service.reconcile(admin, j.id, j.version);
  assert.equal(j.status, 'reconciliation_required');
  assert.equal(f.effects, 0);
});
test('approval presentation supplies actual target, payable cost, recurring term, ceiling and expiry', () => {
  const p = setupApprovalPresentation({
    action: 'mailbox_create',
    target: 'qa@example.invalid',
    ceilingMinor: 2500,
    currency: 'USD',
    expiresAt: '2026-12-02T22:10:00Z',
    quote: { additionalMinor: 2400, recurringMinor: 2400, term: 'year' },
  });
  assert.equal(p.address, 'qa@example.invalid');
  assert.match(p.leadName, /setup/i);
  for (const text of ['24.00', '25.00', 'year', '2026-12-02T22:10:00Z'])
    assert(p.notes.includes(text));
});
function fixture(options = {}) {
  const rows = new Map();
  const store = {
    durable: true,
    async list(w) {
      return [...rows.values()].filter((j) => j.workspaceId === w).map((j) => structuredClone(j));
    },
    async get(w, id) {
      const j = rows.get(id);
      return j?.workspaceId === w ? structuredClone(j) : null;
    },
    async create(j) {
      rows.set(j.id, structuredClone(j));
      return j;
    },
    async update(j, version) {
      if (rows.get(j.id)?.version !== version) throw Error('version_conflict');
      rows.set(j.id, structuredClone(j));
      return j;
    },
  };
  const approvals = new Map();
  let effects = 0;
  const service = createChannelSetupService({
    store,
    now: () => new Date('2026-12-02T22:00:00Z'),
    inspect: async () => ({ email: { state: 'blocked' } }),
    adapters: {
      mailbox_create: {
        inspectTarget: async () => ({ exists: false }),
        quote: async () => ({
          currency: 'USD',
          additionalMinor: 2400,
          recurringMinor: 2400,
          term: 'year',
          source: 'provider',
          taxIncluded: true,
          expiresAt: '2026-12-02T22:10:00Z',
        }),
        execute: async () => {
          effects++;
          return { ok: true, providerReceiptId: 'receipt-test' };
        },
        verify: async () => ({ ok: true }),
      },
    },
    createApproval: async (binding) => {
      const a = { id: 'approval-test', status: 'pending', metadata: { channelSetup: binding } };
      approvals.set(a.id, a);
      return a;
    },
    getApproval: async (id) => approvals.get(id),
    dispatch: async (p) => ({ executed: true, value: await p.execute() }),
    ...options,
  });
  return {
    service,
    store,
    rows,
    approvals,
    get effects() {
      return effects;
    },
  };
}
test('setup validates targets and cannot operate without durable storage', async () => {
  const f = fixture();
  await assert.rejects(
    () => f.service.create(admin, { action: 'mailbox_create', target: 'http://localhost/secret' }),
    /invalid_target/
  );
  await assert.rejects(
    () =>
      createChannelSetupService({ store: { durable: false } }).create(admin, {
        action: 'mailbox_create',
        target: 'qa@example.invalid',
      }),
    /durable_store/
  );
  await assert.rejects(
    () =>
      f.service.create(
        { ...admin, workspaceId: 'elsewhere' },
        { action: 'mailbox_create', target: 'qa@example.invalid' }
      ),
    /workspace/
  );
});
test('unsupported purchase and unknown prices remain blocked without creating approvals', async () => {
  const f = fixture();
  const j = await f.service.create(admin, { action: 'domain_purchase', target: 'example.invalid' });
  const q = await f.service.quote(admin, j.id, j.version);
  assert.equal(q.status, 'blocked');
  assert.equal(f.approvals.size, 0);
  await assert.rejects(
    () => f.service.requestApproval(admin, q.id, q.version, { ceilingMinor: 10000 }),
    /not_quotable/
  );
});
test('quote binds cost/target, role and version; unapproved execution stays blocked', async () => {
  const f = fixture();
  const j = await f.service.create(admin, {
    action: 'mailbox_create',
    target: 'qa@example.invalid',
  });
  const q = await f.service.quote(admin, j.id, j.version);
  await assert.rejects(
    () =>
      f.service.requestApproval({ ...admin, role: 'team' }, q.id, q.version, {
        ceilingMinor: 2500,
      }),
    /admin_required/
  );
  await assert.rejects(
    () => f.service.requestApproval(admin, q.id, q.version, { ceilingMinor: 100 }),
    /budget/
  );
  const a = await f.service.requestApproval(admin, q.id, q.version, { ceilingMinor: 2500 });
  await assert.rejects(() => f.service.resume(admin, a.id, a.version), /approval/);
  assert.equal(f.effects, 0);
  const approval = f.approvals.get('approval-test');
  approval.status = 'approved';
  approval.metadata.channelSetup.target = 'other@example.invalid';
  await assert.rejects(() => f.service.resume(admin, a.id, a.version), /approval/);
  assert.equal(f.effects, 0);
});
test('approved step verifies once and preserves a journal; completed jobs cannot redispatch', async () => {
  const f = fixture();
  let j = await f.service.create(admin, { action: 'mailbox_create', target: 'qa@example.invalid' });
  j = await f.service.quote(admin, j.id, j.version);
  j = await f.service.requestApproval(admin, j.id, j.version, { ceilingMinor: 2500 });
  f.approvals.get('approval-test').status = 'approved';
  j = await f.service.resume(admin, j.id, j.version);
  assert.equal(j.status, 'complete');
  assert.equal(f.effects, 1);
  assert(j.history.length >= 5);
  await assert.rejects(() => f.service.resume(admin, j.id, j.version), /not_dispatchable/);
  assert.equal(f.effects, 1);
});
test('ambiguous outcome holds the job and prevents a second effect', async () => {
  const f = fixture({
    dispatch: async () => {
      throw Error('timeout');
    },
  });
  let j = await f.service.create(admin, { action: 'mailbox_create', target: 'qa@example.invalid' });
  j = await f.service.quote(admin, j.id, j.version);
  j = await f.service.requestApproval(admin, j.id, j.version, { ceilingMinor: 2500 });
  f.approvals.get('approval-test').status = 'approved';
  j = await f.service.resume(admin, j.id, j.version);
  assert.equal(j.status, 'reconciliation_required');
  await assert.rejects(() => f.service.resume(admin, j.id, j.version), /not_dispatchable/);
});
test('quote changes or expiry cannot reuse a prior approval', async () => {
  const f = fixture({ now: () => new Date('2026-12-02T23:00:00Z') });
  let j = await f.service.create(admin, { action: 'mailbox_create', target: 'qa@example.invalid' });
  await assert.rejects(() => f.service.quote(admin, j.id, j.version), /invalid_quote/);
});
test('unconfirmed approval creation cannot be re-quoted into a second pending approval', async () => {
  const f = fixture({
    createApproval: async () => {
      throw Error('timeout');
    },
  });
  let j = await f.service.create(admin, { action: 'mailbox_create', target: 'qa@example.invalid' });
  j = await f.service.quote(admin, j.id, j.version);
  j = await f.service.requestApproval(admin, j.id, j.version, { ceilingMinor: 2500 });
  await assert.rejects(() => f.service.quote(admin, j.id, j.version), /reconciliation/);
});
test('existing mailbox is held instead of purchased again', async () => {
  const f = fixture({
    adapters: {
      mailbox_create: {
        inspectTarget: async () => ({ exists: true }),
        quote: async () => {
          throw Error('should_not_quote');
        },
        execute: async () => {
          throw Error('should_not_execute');
        },
      },
    },
  });
  const j = await f.service.create(admin, {
    action: 'mailbox_create',
    target: 'qa@example.invalid',
  });
  const q = await f.service.quote(admin, j.id, j.version);
  assert.equal(q.reason, 'resource_already_exists');
});
test('paid quote with unknown taxes cannot be approved as a final payable price', async () => {
  const f = fixture({
    adapters: {
      mailbox_create: {
        inspectTarget: async () => ({ exists: false }),
        execute: async () => {},
        quote: async () => ({
          currency: 'USD',
          additionalMinor: 100,
          recurringMinor: 100,
          term: 'month',
          source: 'catalog',
          expiresAt: '2026-12-02T22:10:00Z',
        }),
      },
    },
  });
  const j = await f.service.create(admin, {
    action: 'mailbox_create',
    target: 'qa@example.invalid',
  });
  await assert.rejects(() => f.service.quote(admin, j.id, j.version), /invalid_quote/);
});
test('new-resource adapters without a confirmed inventory check cannot authorize a purchase', async () => {
  const unsupported = fixture({
    adapters: {
      domain_purchase: {
        execute: async () => ({ ok: true }),
        quote: async () => ({
          currency: 'USD',
          additionalMinor: 100,
          recurringMinor: 100,
          term: 'year',
          source: 'provider',
          taxIncluded: true,
          expiresAt: '2026-12-02T22:10:00Z',
        }),
      },
    },
  });
  const j = await unsupported.service.create(admin, {
    action: 'domain_purchase',
    target: 'example.invalid',
  });
  const q = await unsupported.service.quote(admin, j.id, j.version);
  assert.equal(q.status, 'blocked');
  assert.equal(q.reason, 'resource_inventory_unverified');
});
test('actual sender read follows pagination without injecting fallback as verified inventory', async () => {
  const source = readFileSync(new URL('./openclaw-local-server.mjs', import.meta.url), 'utf8');
  const start = source.indexOf('async function getInstantlySenderOptions()');
  const end = source.indexOf('\nasync function updateTelnyxPhoneNumber', start);
  let calls = 0;
  const context = vm.createContext({
    URLSearchParams,
    INSTANTLY_DEFAULT_FROM_EMAIL: '',
    INSTANTLY_API_KEY: 'test-only',
    INSTANTLY_SENDERS_ENDPOINT: '/accounts',
    getSenderAddress: () => '',
    normalizeInstantlySenderRecord: (r) => r,
    fireInstantlyRequest: async (endpoint) => {
      calls++;
      return {
        ok: true,
        body:
          calls === 1
            ? { items: [{ id: 'a', email: 'a@example.invalid' }], next_starting_after: 'cursor-a' }
            : { items: [{ id: 'b', email: 'b@example.invalid' }] },
      };
    },
  });
  const result = await vm.runInContext(
    source.slice(start, end) + '\ngetInstantlySenderOptions()',
    context
  );
  assert.equal(calls, 2);
  assert.equal(result.senders.length, 2);
  assert.equal(result.inventoryComplete, true);
});
test('HTTP status and inspection stay available without schema, jobs stay blocked', async () => {
  const f = fixture();
  const call = (path, method = 'GET', body = {}) =>
    handleChannelSetupHttp({
      method,
      path,
      body,
      principal: admin,
      service: f.service,
      storageAvailable: false,
    });
  assert.equal((await call('/api/channel-setup/status')).status, 200);
  assert.equal((await call('/api/channel-setup/inspect')).status, 200);
  assert.equal(
    (
      await call('/api/channel-setup/jobs', 'POST', {
        action: 'domain_purchase',
        target: 'example.invalid',
      })
    ).status,
    503
  );
  assert.equal(
    (
      await handleChannelSetupHttp({
        method: 'GET',
        path: '/api/channel-setup/status',
        service: f.service,
      })
    ).status,
    403
  );
});
test('Postgres setup repository never initializes schema on preflight and rejects stale writes', async () => {
  const calls = [];
  const store = createChannelSetupStore({
    query: async (sql, args) => {
      calls.push({ sql, args });
      return { rows: sql.includes('to_regclass') ? [{ available: false }] : [] };
    },
  });
  assert.equal(await store.available(), false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].sql.includes('CREATE'), false);
  await assert.rejects(
    () => store.update({ workspaceId: 'pbk', id: 'test', version: 2, status: 'draft' }, 1),
    /version_conflict/
  );
});
test('read-only Brain routing does not enter browser/admin action branches', async () => {
  const source = readFileSync(new URL('./openclaw-local-server.mjs', import.meta.url), 'utf8');
  const start = source.indexOf('  async getBrainState(params = {})');
  const end = source.indexOf('\n  async ', start + 5);
  const context = vm.createContext({
    isReadOnlyAdvice,
    controlledExecution: {getStore:()=>null},
    recordToolUse() {},
    normalizeConversationMessages: () => [],
    getLastUserMessage: (_, q) => q,
    looksLikeReadableSummaryQuery: () => false,
    looksLikeBrowserResearchIntent: () => true,
    looksLikeRexTroubleshootingQuery: () => false,
    looksLikeOpenAiWebSearchIntent: () => false,
    looksLikeAdminIntent: () => true,
    state: {},
    answerBrainQuery() {
      throw Error('read_only_advisory_path');
    },
  });
  const handler = vm.runInContext('({' + source.slice(start, end) + '}).getBrainState', context);
  await assert.rejects(
    () =>
      handler({ readOnly: true, query: 'Set up an Instantly domain at https://example.invalid' }),
    /read_only_advisory_path/
  );
});

test('credentials or a zero delivery counter cannot establish readiness', () => {
  assert.equal(providerReadiness({ configured: true }), 'partial');
  assert.equal(providerReadiness({ deliveredToday: 0 }), 'unknown');
  assert.equal(providerReadiness({ ready: true, configured: true }), 'partial');
  assert.equal(providerReadiness({ ready: true, verifiedAt: '2020-01-01T00:00:00Z' }), 'unknown');
});
test('sender diagnostics distinguish Microsoft failures and omit raw secrets', () => {
  const result = diagnoseSender({
    email: 'qa@example.invalid',
    status: -1,
    status_errors: { smtp: 'AADSTS50057 user is disabled; password=sensitive' },
  });
  assert.equal(result.state, 'blocked');
  assert.equal(result.issue, 'microsoft_user_disabled');
  assert.equal(JSON.stringify(result).includes('sensitive'), false);
  assert.equal(diagnoseSender({ status: 2 }).state, 'unknown');
  assert.equal(diagnoseSender({ status: 1 }).deliveryVerified, false);
});
test('absent, unchecked, untrusted and checked-but-DND evidence never enables SMS', () => {
  for (const value of [undefined, false, 'false', 'on', true])
    assert.equal(consentPermission({ value, dnd: true, trusted: true }), 'not_granted');
  assert.equal(consentPermission({ value: true, trusted: false, dnd: false }), 'not_granted');
  assert.equal(consentPermission({ value: false, trusted: true, dnd: false }), 'not_granted');
});
test('explicit read-only advice is recognized independently of provider keywords', () => {
  for (const key of ['readOnly', 'noProviderWrites'])
    assert.equal(isReadOnlyAdvice({ [key]: true, query: 'Set up an Instantly domain' }), true);
  assert.equal(isReadOnlyAdvice({ providerWrites: false }), true);
  assert.equal(isReadOnlyAdvice({ remember: false }), true);
});
test('actual bridge metadata does not mark an Instantly key ready', () => {
  const source = readFileSync(new URL('./openclaw-local-server.mjs', import.meta.url), 'utf8');
  const start = source.indexOf('function getInstantlyProviderMeta()');
  const end = source.indexOf('\nfunction getCampaignWorkerMeta', start);
  const context = vm.createContext({
    INSTANTLY_API_KEY: 'test-only',
    INSTANTLY_BASE_URL: '',
    INSTANTLY_SENDERS_ENDPOINT: '',
    INSTANTLY_DEFAULT_FROM_EMAIL: '',
    INSTANTLY_WARMUP_ENABLE_ENDPOINT: '',
    INSTANTLY_DOMAIN_ORDER_ENDPOINT: '',
  });
  assert.equal(
    vm.runInContext(source.slice(start, end) + '\ngetInstantlyProviderMeta()', context).ready,
    false
  );
});
