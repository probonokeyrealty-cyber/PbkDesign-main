import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import nodeTest from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const test = (name, run) => nodeTest(name, { timeout: 2000 }, run);

const source = readFileSync(new URL('../src/app/utils/deployVersion.ts', import.meta.url), 'utf8');
const code = ts.transpileModule(source.replaceAll('import.meta.env.PROD', 'true'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;

function fixture({ fetch: fetchImpl } = {}) {
  const window = new EventTarget(), document = new EventTarget();
  const slots = new Map(), timers = new Map(), delays = new Map(), intervals = [];
  const notices = [], controls = [];
  let sequence = 0, reloads = 0, busy = false, denied = false, unsavedWork = false;
  Object.assign(window, {
    location: { origin: 'https://sample.invalid', pathname: '/leads', reload: () => reloads++ },
    sessionStorage: {
      getItem(key) { if (denied) throw Error('Denied'); return slots.get(key) ?? null; },
      setItem(key, value) { if (denied) throw Error('Denied'); slots.set(key, value); },
    },
    setTimeout(fn, delay) { const id = ++sequence; timers.set(id, fn); delays.set(id, delay); return id; },
    clearTimeout(id) { timers.delete(id); delays.delete(id); },
    setInterval(fn) { intervals.push(fn); return intervals.length; },
  });
  Object.assign(document, {
    visibilityState: 'visible',
    querySelector: selector => (busy && selector.includes('[aria-busy="true"]')) ||
      (unsavedWork && selector.includes('[data-pbk-unsaved-work="true"]')) ? {} : null,
    querySelectorAll: () => controls,
  });
  window.addEventListener('pbk:ui-toast', event => notices.push(event.detail));
  const exports = {};
  vm.runInNewContext(code, { exports, window, document, Event, CustomEvent, AbortController, console: { warn() {} },
    __PBK_BUILD_ID__: 'sample-old-build',
    fetch: fetchImpl || (async () => ({ ok: true, headers: new Headers({ 'Content-Type': 'application/json' }),
      json: async () => ({ buildId: 'sample-new-build' }) })),
  });
  return {
    api: exports, window, controls, slots, notices, timers, delays, intervals,
    reloads: () => reloads, busy: value => { busy = value; }, deny: () => { denied = true; },
    unsavedWork: value => { unsavedWork = value; },
    tick() { const pending = [...timers.values()]; timers.clear(); delays.clear(); pending.forEach(fn => fn()); },
    control(tag = 'INPUT', value = 'Sample unsaved text', inForm = true, type = 'text') {
      const element = { tagName: tag, type, value, disabled: false, readOnly: false,
        isContentEditable: false, closest: () => inForm ? {} : null };
      controls.push(element);
      return element;
    },
  };
}

test('an open create/edit form defers updates without consuming the recovery marker', () => {
  const f = fixture();
  f.control();
  assert.equal(f.api.reloadForCurrentDeploy('visibility-or-focus'), false);
  assert.equal(f.timers.size, 0);
  assert.equal(f.slots.size, 0);
  assert.equal(f.reloads(), 0);
  assert.equal(f.notices.length, 1);
  assert.equal(f.notices[0].title, 'Refresh paused', 'An older-file error does not prove a new release exists');
  assert(!JSON.stringify(f.notices).includes('Sample unsaved text'));
  f.api.reloadForCurrentDeploy('visibility-or-focus');
  assert.equal(f.notices.length, 1, 'Do not repeat the same update notice');
});

test('blank open forms, message drafts and busy work also defer automatic reloads', () => {
  for (const kind of ['blank-form', 'message', 'busy']) {
    const f = fixture();
    if (kind === 'blank-form') f.control('INPUT', '');
    if (kind === 'message') f.control('TEXTAREA', 'Unsent sample message', false, 'textarea');
    if (kind === 'busy') f.busy(true);
    assert.equal(f.api.reloadForCurrentDeploy('startup'), false, kind);
    f.tick();
    assert.equal(f.reloads(), 0);
  }
});

test('an idle workspace still recovers a stale deployment exactly once', () => {
  const f = fixture();
  assert.equal(f.api.reloadForCurrentDeploy('startup'), true);
  assert.equal(f.slots.size, 0, 'Write the marker only when the reload can proceed');
  f.tick();
  assert.equal(f.reloads(), 1);
  assert.equal(f.slots.size, 1);
  assert.equal(f.api.reloadForCurrentDeploy('startup'), false);
});

test('late-opened work cancels reload without consuming the marker or automatically retrying', () => {
  const f = fixture();
  assert.equal(f.api.reloadForCurrentDeploy('startup'), true);
  f.control();
  f.tick();
  assert.equal(f.reloads(), 0);
  assert.equal(f.slots.size, 0);
  f.controls.length = 0;
  assert.equal(f.api.reloadForCurrentDeploy('startup'), false);
  f.tick();
  assert.equal(f.reloads(), 0);
});

test('a deferred route check still loads the route rather than leaving a pending promise', async () => {
  const f = fixture();
  f.control();
  assert.equal(await f.api.loadCurrentRoute(async () => 'loaded sample route'), 'loaded sample route');
});

test('a late-cancelled route reload settles back to the original route loader', async () => {
  const f = fixture();
  const loaded = f.api.loadCurrentRoute(async () => 'loaded after late cancellation');
  for (let i = 0; i < 10; i++) await Promise.resolve();
  assert.equal(f.timers.size, 1);
  f.control();
  f.tick();
  assert.equal(await loaded, 'loaded after late cancellation');
  assert.equal(f.reloads(), 0);
});

test('failed stale route imports still reject when protected work prevents recovery', async () => {
  const f = fixture();
  f.control();
  const error = new Error('Failed to fetch dynamically imported module');
  await assert.rejects(f.api.loadCurrentRoute(async () => { throw error; }), error);
  assert.equal(f.reloads(), 0);
});

test('manual reload warnings protect open work, and installation is idempotent', () => {
  const f = fixture();
  f.api.installPbkDeployGuard();
  f.api.installPbkDeployGuard();
  assert.equal(f.intervals.length, 1);
  f.control();
  const warning = new Event('beforeunload', { cancelable: true });
  f.window.dispatchEvent(warning);
  assert.equal(warning.defaultPrevented, true);
  f.controls.length = 0;
  const clean = new Event('beforeunload', { cancelable: true });
  f.window.dispatchEvent(clean);
  assert.equal(clean.defaultPrevented, false);
});

test('denied session storage never schedules an uncontrolled reload', () => {
  const f = fixture();
  f.deny();
  assert.equal(f.api.reloadForCurrentDeploy('startup'), false);
  f.tick();
  assert.equal(f.reloads(), 0);
});

test('disabled open form controls still protect work while a save is in progress', () => {
  const f = fixture();
  f.control().disabled = true;
  assert.equal(f.api.reloadForCurrentDeploy('startup'), false);
  assert.equal(f.reloads(), 0);
});

test('repeated requests share one pending timer and one reload', () => {
  const f = fixture();
  assert.equal(f.api.reloadForCurrentDeploy('startup'), true);
  assert.equal(f.api.reloadForCurrentDeploy('route-import'), true);
  assert.equal(f.timers.size, 1);
  f.tick();
  assert.equal(f.reloads(), 1);
});

test('an error fallback removing a protected form cannot release the update hold', () => {
  const f = fixture();
  f.control();
  assert.equal(f.api.reloadForCurrentDeploy('route-import'), false);
  f.controls.length = 0;
  assert.equal(f.api.reloadForCurrentDeploy('react-boundary-chunk-error'), false);
  assert.equal(f.api.reloadForCurrentDeploy('visibility-or-focus'), false);
  assert.equal(f.reloads(), 0);
  assert.equal(f.slots.size, 0);
});

test('Vite preload errors remain visible when delayed recovery may be cancelled', () => {
  const f = fixture();
  f.api.installPbkDeployGuard();
  const event = new Event('vite:preloadError', { cancelable: true });
  f.window.dispatchEvent(event);
  assert.equal(event.defaultPrevented, false);
  f.control();
  f.tick();
  assert.equal(f.reloads(), 0);
  f.controls.length = 0;
  assert.equal(f.api.reloadForCurrentDeploy('react-boundary-chunk-error'), false);
});

test('existing pending lead actions are exposed to the shared reload guard', () => {
  const leads = readFileSync(new URL('../src/app/routes/Leads.tsx', import.meta.url), 'utf8');
  const ast = ts.createSourceFile('Leads.tsx', leads, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let surface, pending;
  const visit = node => {
    if (ts.isJsxOpeningElement(node) && node.attributes.properties.some(attribute =>
      ts.isJsxAttribute(attribute) && attribute.name.getText(ast) === 'className' &&
      attribute.initializer && ts.isStringLiteral(attribute.initializer) && attribute.initializer.text === 'pbk-leads-surface')) surface = node;
    if (ts.isVariableDeclaration(node) && node.name.getText(ast) === 'isLeadActionBusy') pending = node.initializer;
    ts.forEachChild(node, visit);
  };
  visit(ast);
  const busy = surface?.attributes.properties.find(attribute =>
    ts.isJsxAttribute(attribute) && attribute.name.getText(ast) === 'aria-busy');
  assert.equal(busy?.initializer?.expression?.getText(ast), 'isLeadActionBusy');
  assert.equal(pending?.getText(ast), 'saving || Boolean(leadActionPending)');
});

test('stalled manifest headers release route loading at a two-second deadline', async () => {
  let aborted = false, requests = 0;
  const f = fixture({ fetch: (_url, options) => {
    requests++;
    return new Promise((_resolve, reject) => options?.signal?.addEventListener('abort', () => {
      aborted = true; reject(new Error('Synthetic aborted version check'));
    }, { once: true }));
  } });
  const route = f.api.loadCurrentRoute(async () => 'route available without manifest');
  assert.deepEqual([...f.delays.values()], [2000], 'The optional version probe must be bounded');
  f.tick();
  assert.equal(await route, 'route available without manifest');
  assert.equal(aborted, true);
  assert.equal(requests, 1, 'A timed-out probe must not be retried');
  assert.equal(f.reloads(), 0);
});

test('the same manifest deadline includes a stalled JSON response body', async () => {
  let aborted = false, reads = 0;
  const f = fixture({ fetch: async (_url, options) => ({
    ok: true, headers: new Headers({ 'Content-Type': 'application/json' }),
    json: () => { reads++; return new Promise((_resolve, reject) => options?.signal?.addEventListener('abort', () => {
      aborted = true; reject(new Error('Synthetic aborted body read'));
    }, { once: true })); },
  }) });
  const route = f.api.loadCurrentRoute(async () => 'route available after stalled body');
  for (let i = 0; i < 10; i++) await Promise.resolve();
  assert.equal(reads, 1);
  assert.deepEqual([...f.delays.values()], [2000]);
  f.tick();
  assert.equal(await route, 'route available after stalled body');
  assert.equal(aborted, true);
  assert.equal(f.reloads(), 0);
});

test('malformed manifest build identifiers never request a page reload', async () => {
  for (const manifest of [{ buildId: {} }, { buildId: [] }, { buildId: 42 }, null, [], { buildId: ' ' }]) {
    const f = fixture({ fetch: async () => ({ ok: true,
      headers: new Headers({ 'Content-Type': 'application/json' }), json: async () => manifest }) });
    assert.equal(await f.api.checkForNewDeploy(), false);
    assert.equal(f.timers.size, 0);
    assert.equal(f.slots.size, 0);
  }
});

test('completed same-version checks remove their deadline timer', async () => {
  const f = fixture({ fetch: async () => ({ ok: true,
    headers: new Headers({ 'Content-Type': 'application/json' }), json: async () => ({ buildId: 'sample-old-build' }) }) });
  assert.equal(await f.api.checkForNewDeploy(), false);
  assert.equal(f.timers.size, 0);
});

test('a transport ignoring abort cannot hold routes or trigger a late reload', async () => {
  let complete;
  const f = fixture({ fetch: () => new Promise(resolve => { complete = resolve; }) });
  const route = f.api.loadCurrentRoute(async () => 'loaded despite ignored abort');
  f.tick();
  assert.equal(await route, 'loaded despite ignored abort');
  complete({ ok: true, headers: new Headers({ 'Content-Type': 'application/json' }),
    json: async () => ({ buildId: 'sample-new-build' }) });
  for (let i = 0; i < 10; i++) await Promise.resolve();
  assert.equal(f.timers.size, 0);
  assert.equal(f.reloads(), 0);
  assert.equal(f.slots.size, 0);
});

test('rejected and non-JSON responses dispose of an unread response body', async () => {
  for (const [ok, contentType] of [[false, 'application/json'], [true, 'text/html']]) {
    let disposed = false, bodyReads = 0;
    const f = fixture({ fetch: async (_url, { signal }) => {
      signal.addEventListener('abort', () => { disposed = true; }, { once: true });
      return { ok, headers: new Headers({ 'Content-Type': contentType }),
        json: async () => { bodyReads++; return new Promise(() => {}); } };
    } });
    assert.equal(await f.api.checkForNewDeploy(), false);
    assert.equal(disposed, true, 'Discarded bodies must not keep their connection open');
    assert.equal(bodyReads, 0);
    assert.equal(f.timers.size, 0);
  }
});

test('a timed-out shared probe releases all route waiters and allows a later independent check', async () => {
  let requests = 0, healthy = false;
  const f = fixture({ fetch: async () => {
    requests++;
    if (!healthy) return new Promise(() => {});
    return { ok: true, headers: new Headers({ 'Content-Type': 'application/json' }),
      json: async () => ({ buildId: 'sample-old-build' }) };
  } });
  const first = f.api.loadCurrentRoute(async () => 'first route');
  const second = f.api.loadCurrentRoute(async () => 'second route');
  assert.equal(requests, 1);
  f.tick();
  assert.deepEqual(await Promise.all([first, second]), ['first route', 'second route']);
  healthy = true;
  assert.equal(await f.api.checkForNewDeploy(), false);
  assert.equal(requests, 2);
  assert.equal(f.timers.size, 0);
});

test('temporarily closed React-only drafts block automatic updates without copying their text', () => {
  const f = fixture();
  f.unsavedWork(true);
  assert.equal(f.api.reloadForCurrentDeploy('visibility-or-focus'), false);
  assert.equal(f.reloads(), 0);
  assert.equal(f.slots.size, 0);
});
