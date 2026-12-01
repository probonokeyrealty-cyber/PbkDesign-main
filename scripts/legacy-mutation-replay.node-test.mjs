import assert from 'node:assert/strict';
import test from 'node:test';
import { createLegacyTransportFixture } from './fixtures/legacy-transport.mjs';

const origin = 'https://fixture.netlify.app';
const url = `${origin}/invoke`;
const tick = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
function clock() {
  let next = 0;
  const active = new Map();
  return { active,
    setTimeout(fn, ms) { const id = ++next; active.set(id, { fn, ms }); return id; },
    clearTimeout(id) { active.delete(id); },
    fire(ms) { const entry = [...active.entries()].find(([, timer]) => timer.ms === ms);
      assert.ok(entry, `Missing ${ms}ms deadline`); active.delete(entry[0]); entry[1].fn(); },
  };
}

for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'post', 'CUSTOM', null, false, 0, '']) {
  for (const status of [404, 405, 500, 502, 503, 504]) {
    test(`${method} ${status} never falls back`, async () => {
      const calls = [];
      const fixture = createLegacyTransportFixture({ fetchImpl: async (target, init) => {
        calls.push({ target, init }); return new Response('{}', { status });
      } });
      const response = await fixture.fetchWithTimeout(url, { method, body: 'fixture-body' });
      assert.equal(calls.length, 1);
      assert.equal(response.status, status);
      assert.equal(calls[0].init.method, method);
      assert.equal(calls[0].init.body, 'fixture-body');
    });
  }
  test(`${method} lost acknowledgement never falls back`, async () => {
    const calls = [];
    const failure = Error('fixture lost acknowledgement');
    const fixture = createLegacyTransportFixture({ fetchImpl: async target => { calls.push(target); throw failure; } });
    await assert.rejects(fixture.fetchWithTimeout(url, { method }), failure);
    assert.equal(calls.length, 1);
  });
}

for (const method of ['GET', 'HEAD', undefined]) {
  test(`${method || 'default GET'} keeps a single eligible fallback`, async () => {
    const calls = [];
    const fixture = createLegacyTransportFixture({ fetchImpl: async target => {
      calls.push(target); return new Response(null, { status: calls.length === 1 ? 503 : 200 });
    } });
    assert.equal((await fixture.fetchWithTimeout(`${origin}/state`, { method })).status, 200);
    assert.deepEqual(calls, [`${origin}/state`, 'https://bridge-fixture.invalid/state']);
  });
}

test('a failed read fallback is not dispatched a third time', async () => {
  const calls = [];
  const fixture = createLegacyTransportFixture({ fetchImpl: async target => {
    calls.push(target); if (calls.length === 1) return new Response(null, { status: 503 });
    throw Error('fallback unavailable');
  } });
  await assert.rejects(fixture.fetchWithTimeout(`${origin}/state`), /fallback unavailable/);
  assert.equal(calls.length, 2);
});

for (const changed of [{ teamToken: 'replacement' }, { apiKey: 'replacement' }, { endpoint: 'https://different.invalid' }]) {
  test(`changed ${Object.keys(changed)[0]} stops read fallback`, async () => {
    const calls = [];
    const fixture = createLegacyTransportFixture({ fetchImpl: async target => {
      calls.push(target); fixture.setAuthority(changed); return new Response(null, { status: 503 });
    } });
    assert.equal((await fixture.fetchWithTimeout(`${origin}/state`)).status, 503);
    assert.equal(calls.length, 1);
  });
}

for (const target of ['https://custom.invalid/state', 'http://localhost:4000/state']) {
  test(`explicit endpoint ${target} gains no fallback`, async () => {
    let calls = 0;
    const fixture = createLegacyTransportFixture({ fetchImpl: async () => { calls++; return new Response(null, { status: 503 }); } });
    assert.equal((await fixture.fetchWithTimeout(target)).status, 503);
    assert.equal(calls, 1);
  });
}
for (const status of [200, 401, 403]) {
  test(`read ${status} is returned without fallback`, async () => {
    let calls = 0;
    const fixture = createLegacyTransportFixture({ fetchImpl: async () => { calls++; return new Response(null, { status }); } });
    assert.equal((await fixture.fetchWithTimeout(`${origin}/state`)).status, status);
    assert.equal(calls, 1);
  });
}

test('an already aborted caller causes zero dispatches', async () => {
  const timers = clock();
  const abort = new AbortController(); abort.abort();
  let calls = 0;
  const fixture = createLegacyTransportFixture({ timers, fetchImpl: async () => { calls++; return new Response(null); } });
  await assert.rejects(fixture.fetchWithTimeout(url, { method: 'POST', signal: abort.signal }), { name: 'AbortError' });
  assert.equal(calls, 0);
  assert.equal(timers.active.size, 0);
});

for (const method of ['GET', 'POST']) {
  for (const cause of ['deadline', 'caller']) {
    test(`${method} ${cause} aborts the first request without fallback`, async () => {
      const timers = clock(); const abort = new AbortController(); let calls = 0; let signal;
      const fixture = createLegacyTransportFixture({ timers, fetchImpl: async (_target, init) => {
        calls++;
        signal = init.signal;
        return new Promise((_, reject) => {
          if (init.signal.aborted) return reject(init.signal.reason);
          init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
        });
      } });
      const pending = fixture.fetchWithTimeout(`${origin}/state`, { method, signal: abort.signal }, 6000);
      const rejected = assert.rejects(pending, { name: 'AbortError' });
      let cancelledByCaller = false;
      if (cause === 'deadline') timers.fire(6000);
      else {
        abort.abort(); await tick(); cancelledByCaller = signal.aborted;
        // Settle the old implementation too, so its ignored cancellation fails rather than hangs.
        if (!cancelledByCaller) timers.fire(6000);
      }
      await rejected;
      if (cause === 'caller') assert.equal(cancelledByCaller, true);
      assert.equal(calls, 1);
      assert.equal(timers.active.size, 0);
    });
  }
}

test('deadline during response classification prevents read fallback', async () => {
  const timers = clock(); let release; let calls = 0;
  const fixture = createLegacyTransportFixture({ timers, fetchImpl: async (_target, init) => {
    calls++;
    if (init.signal.aborted) throw init.signal.reason;
    return { status: 503, clone: () => ({ text: () => new Promise(resolve => { release = resolve; }) }) };
  } });
  const pending = fixture.fetchWithTimeout(`${origin}/state`);
  const rejected = assert.rejects(pending, { name: 'AbortError' });
  await tick(); assert.equal(typeof release, 'function'); timers.fire(6000); release('unavailable');
  await rejected;
  assert.equal(calls, 1);
  assert.equal(timers.active.size, 0);
});

test('the original custom deadline is shared by the read fallback', async () => {
  const timers = clock(); const signals = [];
  const fixture = createLegacyTransportFixture({ timers, fetchImpl: async (_target, init) => {
    signals.push(init.signal); return new Response(null, { status: signals.length === 1 ? 503 : 200 });
  } });
  const pending = fixture.fetchWithTimeout(`${origin}/state`, {}, 1234);
  assert.deepEqual([...timers.active.values()].map(timer => timer.ms), [1234]);
  await pending;
  assert.equal(signals.length, 2);
  assert.equal(signals[0], signals[1]);
  assert.equal(timers.active.size, 0);
});

for (const status of [401, 403, 404, 405, 500, 502, 503, 504]) {
  test(`canonical event ${status} never probes another write route`, async () => {
    const calls = [];
    const fixture = createLegacyTransportFixture({ fetchImpl: async (target, init) => {
      calls.push({ target, init }); return Response.json({ error: 'fixture rejected' }, { status });
    } });
    await assert.rejects(fixture.postOpenClawEvent('fixture_event', { sample: true }));
    assert.equal(calls.length, 1);
    assert.equal(calls[0].target, `${origin}/events`);
    assert.equal(fixture.events.length, 0);
  });
}

for (const failure of ['lost acknowledgement', 'malformed JSON', 'body read failure']) {
  test(`canonical event ${failure} remains uncertain without replay`, async () => {
    const calls = [];
    const fixture = createLegacyTransportFixture({ fetchImpl: async target => {
      calls.push(target);
      if (failure === 'lost acknowledgement') throw Error('private provider detail');
      if (failure === 'malformed JSON') return new Response('{');
      return { ok: true, json: async () => { throw Error('private provider detail'); } };
    } });
    await assert.rejects(fixture.postOpenClawEvent('fixture_event'), error => {
      assert.match(error.message, /check.*status.*before.*(?:trying|retry)/i);
      assert.doesNotMatch(error.message, /private provider detail|did not execute|not sent/i);
      return true;
    });
    assert.deepEqual(calls, [`${origin}/events`]);
    assert.equal(fixture.events.length, 0);
  });
}

test('canonical event retains its original 9000ms deadline without another attempt', async () => {
  const timers = clock(); let calls = 0;
  const fixture = createLegacyTransportFixture({ timers, fetchImpl: async (_target, init) => {
    calls++;
    return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true }));
  } });
  const rejected = assert.rejects(fixture.postOpenClawEvent('fixture_event'));
  for (let i = 0; i < 4; i++) {
    if (timers.active.size) timers.fire(9000);
    await tick();
  }
  await rejected;
  assert.equal(calls, 1);
  assert.equal(timers.active.size, 0);
});

test('canonical event preserves body headers result and supplied configuration', async () => {
  const calls = [];
  const expected = { ok: true, result: { approvalRequired: true } };
  const fixture = createLegacyTransportFixture({ fetchImpl: async (target, init) => {
    calls.push({ target, init }); return Response.json(expected);
  } });
  const payload = { sample: true, approvalId: 'fixture-approval' };
  assert.deepEqual(await fixture.postOpenClawEvent('fixture_event', payload,
    { endpoint: 'https://explicit-fixture.invalid/', apiKey: 'explicit-fixture-only' }), expected);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].target, 'https://explicit-fixture.invalid/events');
  assert.equal(calls[0].init.method, 'POST');
  assert.deepEqual(JSON.parse(calls[0].init.body), { eventType: 'fixture_event', payload });
  assert.equal(calls[0].init.headers['Content-Type'], 'application/json');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer explicit-fixture-only');
  assert.equal(calls[0].init.headers['X-PBK-Team-Token'], 'fixture-team');
  assert.equal(fixture.events.length, 0);
});

for (const reason of ['missing endpoint', 'required auth']) {
  test(`canonical event ${reason} rejects before dispatch`, async () => {
    let calls = 0;
    const fixture = createLegacyTransportFixture({ fetchImpl: async () => { calls++; return Response.json({}); } });
    const config = reason === 'missing endpoint' ? { endpoint: '' }
      : { endpoint: origin, apiKey: '', runtimeMeta: { authRequired: true } };
    await assert.rejects(fixture.postOpenClawEvent('fixture_event', {}, config), error => {
      if (reason === 'required auth') assert.equal(error.code, 'PBK_BRIDGE_AUTH_REQUIRED');
      return true;
    });
    assert.equal(calls, 0);
  });
}

for (const status of [401, 403, 404, 405, 500, 502, 503, 504]) {
  test(`canonical invoke ${status} never probes another write route`, async () => {
    const calls = [];
    const fixture = createLegacyTransportFixture({ fetchImpl: async (target, init) => {
      calls.push({ target, init }); return Response.json({ error: 'fixture rejected' }, { status });
    } });
    await assert.rejects(fixture.invokeOpenClawTool('fixture_write', { sample: true }));
    assert.equal(calls.length, 1);
    assert.equal(calls[0].target, url);
    assert.equal(fixture.events.length, 0);
  });
}

for (const failure of ['lost acknowledgement', 'malformed JSON', 'body read failure']) {
  test(`canonical invoke ${failure} remains uncertain without replay`, async () => {
    const calls = [];
    const fixture = createLegacyTransportFixture({ fetchImpl: async (target, init) => {
      calls.push({ target, init });
      if (failure === 'lost acknowledgement') throw Error('private provider detail');
      if (failure === 'malformed JSON') return new Response('{', { headers: { 'content-type': 'application/json' } });
      return { ok: true, headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => { throw Error('private provider detail'); } };
    } });
    await assert.rejects(fixture.invokeOpenClawTool('fixture_write', {}), error => {
      assert.match(error.message, /check.*status.*before.*(?:trying|retry)/i);
      assert.doesNotMatch(error.message, /private provider detail|did not execute|not sent/i);
      return true;
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].target, url);
    assert.equal(fixture.events.length, 0);
  });
}

test('canonical invoke retains its original 12000ms deadline without another attempt', async () => {
  const timers = clock(); let calls = 0;
  const fixture = createLegacyTransportFixture({ timers, fetchImpl: async (_target, init) => {
    calls++;
    return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true }));
  } });
  const pending = fixture.invokeOpenClawTool('fixture_write');
  const rejected = assert.rejects(pending);
  for (let i = 0; i < 4; i++) {
    if (timers.active.size) timers.fire(12000);
    await tick();
  }
  await rejected;
  assert.equal(calls, 1);
  assert.equal(timers.active.size, 0);
  assert.equal(fixture.events.length, 0);
});

for (const format of ['JSON', 'text']) {
  test(`canonical invoke keeps the successful ${format} payload and event`, async () => {
    const calls = [];
    const payload = format === 'JSON' ? { ok: true, result: { approvalRequired: true } } : 'fixture response';
    const fixture = createLegacyTransportFixture({ fetchImpl: async (target, init) => {
      calls.push({ target, init }); return format === 'JSON' ? Response.json(payload) : new Response(payload);
    } });
    const params = { sample: 'value', approvalId: 'fixture-approval' };
    assert.deepEqual(await fixture.invokeOpenClawTool('fixture_write', params), payload);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].target, url);
    assert.equal(calls[0].init.method, 'POST');
    assert.deepEqual(JSON.parse(calls[0].init.body), { toolName: 'fixture_write', params });
    assert.equal(calls[0].init.headers.Authorization, 'Bearer fixture-only');
    assert.equal(calls[0].init.headers['X-PBK-Team-Token'], 'fixture-team');
    assert.deepEqual(JSON.parse(JSON.stringify(fixture.events)), [
      ['openclaw:invoke', { toolName: 'fixture_write', params, payload }],
    ]);
  });
}

test('missing canonical endpoint rejects before dispatch', async () => {
  let calls = 0;
  const fixture = createLegacyTransportFixture({ config: { endpoint: '' }, fetchImpl: async () => { calls++; } });
  await assert.rejects(fixture.invokeOpenClawTool('fixture_write'), /not configured/);
  assert.equal(calls, 0);
  assert.equal(fixture.events.length, 0);
});
