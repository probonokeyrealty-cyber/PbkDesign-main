import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const names = ['getTeamSessionToken', 'buildOpenClawHeaders', 'fetchWithTimeout',
  'isNetlifyHostedShell', 'buildHostedOpenClawFallbackUrl', 'shouldRetryOpenClawViaHosted', 'invokeOpenClawTool',
  'isLocalOpenClawProxyEndpoint', 'isHostedOpenClawEndpoint', 'pathRequiresBridgeApiKey',
  'openClawNeedsBridgeApiKey', 'assertOpenClawAuthReady', 'postOpenClawEvent'];
let source;

export function getLegacyTransportSource() {
  if (source) return source;
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  const scripts = [...html.matchAll(/<script>\s*([\s\S]*?)<\/script>/g)];
  if (scripts.length !== 1) throw Error('Expected one classic legacy script');
  const ast = ts.createSourceFile('legacy.js', scripts[0][1], ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  if (ast.parseDiagnostics.length) throw Error('Legacy script failed to parse');
  source = names.map(name => {
    const matches = ast.statements.filter(node => ts.isFunctionDeclaration(node) && node.name?.text === name);
    if (matches.length !== 1) throw Error(`Expected one legacy declaration: ${name}`);
    return matches[0].getText(ast);
  }).join('\n');
  return source;
}

export function createLegacyTransportFixture({ fetchImpl, timers = {},
  location = 'https://fixture.netlify.app', config = { endpoint: 'https://fixture.netlify.app', apiKey: 'fixture-only' },
  teamToken = 'fixture-team' } = {}) {
  if (typeof fetchImpl !== 'function') throw Error('Fake fetch is required');
  let authority = { ...config, teamToken };
  const events = [];
  const context = vm.createContext({ URL, AbortController, DOMException,
    setTimeout: timers.setTimeout || setTimeout, clearTimeout: timers.clearTimeout || clearTimeout,
    fetch: fetchImpl, window: { location: new URL(location) },
    HOSTED_OPENCLAW_ENDPOINT: 'https://bridge-fixture.invalid',
    getOpenClawConfig: () => ({ endpoint: authority.endpoint, apiKey: authority.apiKey }),
    getTeamSession: () => ({ token: authority.teamToken }),
    normalizeOpenClawEndpoint: value => String(value || '').replace(/\/+$/, ''),
    PBK: { events: { emit: (...args) => events.push(args) } },
  });
  vm.runInContext(getLegacyTransportSource(), context);
  return { fetchWithTimeout: context.fetchWithTimeout, invokeOpenClawTool: context.invokeOpenClawTool,
    postOpenClawEvent: context.postOpenClawEvent,
    setAuthority: values => { authority = { ...authority, ...values }; }, events };
}
