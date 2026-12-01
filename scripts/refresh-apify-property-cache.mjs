import { execFile, spawn } from 'node:child_process';
import { mkdir, mkdtemp, rmdir, open, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { checkListingBatchCapability, runListingBatchClient } from './property-cache-batch-client.mjs';

const exec = promisify(execFile);
const repo = fileURLToPath(new URL('../', import.meta.url));
const local = path.join(repo, '.pbk-local');
const statusPath = path.join(local, 'apify-90210-refresh.json');
const bridge = 'https://pbk-openclaw-bridge.onrender.com';
const actor = 'tri_angle/real-estate-aggregator';
const zip = '90210';
const providers = ['realtor', 'zillow', 'redfin'];
const fields = 'address.street,address.city,address.state,address.zip,price.value,price.currency,propertyType,source.url,source.provider,offerType,bedrooms,bathrooms,livingArea,landArea,areaUnit,extras.yearBuilt,extras.daysOnMarket,pictures';
const minRunIntervalMs = 6 * 24 * 60 * 60 * 1000;

async function connectApify() {
  const child = spawn('codex', ['app-server', '--stdio'], {
    cwd: repo, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true,
  });
  const lines = createInterface({ input: child.stdout });
  const requests = new Map();
  let id = 0;
  const send = (message) => child.stdin.write(JSON.stringify(message) + '\n');
  const close = () => { lines.close(); child.stdin.end(); child.kill(); };
  const fail = (error) => {
    for (const request of requests.values()) {
      clearTimeout(request.timer);
      request.reject(error);
    }
    requests.clear();
  };
  child.on('error', fail);
  child.on('exit', () => fail(new Error('Codex app-server exited.')));
  child.stdin.on('error', fail);
  lines.on('line', (line) => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (message.method && message.id !== undefined) {
      send({ id: message.id, error: { code: -32601, message: 'Interactive requests are not approved by this runner.' } });
      return;
    }
    const request = requests.get(message.id);
    if (!request) return;
    requests.delete(message.id);
    clearTimeout(request.timer);
    if (message.error) request.reject(new Error(`Codex request failed: ${request.method}.`));
    else request.resolve(message.result);
  });
  function rpc(method, params) {
    const requestId = ++id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        requests.delete(requestId);
        reject(new Error(`Codex request timed out: ${method}.`));
      }, 90_000);
      requests.set(requestId, { method, resolve, reject, timer });
      send({ id: requestId, method, params });
    });
  }
  try {
    await rpc('initialize', {
      clientInfo: { name: 'pbk-apify-refresh', version: '1.0.0' }, capabilities: { experimentalApi: true },
    });
    send({ method: 'initialized' });
    const status = await rpc('mcpServerStatus/list', { serverName: 'apify', detail: 'toolsAndAuthOnly' });
    const entry = status.data?.find((server) => server.name === 'apify');
    if (entry?.authStatus !== 'oAuth') throw new Error('Apify OAuth is not connected on this machine.');
    const required = ['call-actor', 'get-actor-run', 'get-dataset-items'];
    if (!required.every((name) => Object.values(entry.tools || {}).some((tool) => tool.name === name))) {
      throw new Error('The configured Apify connection does not expose the required tools.');
    }
    const { thread } = await rpc('thread/start', { cwd: repo, ephemeral: true });
    return {
      close,
      async call(tool, input) {
        const response = await rpc('mcpServer/tool/call', {
          threadId: thread.id, server: 'apify', tool, arguments: input,
        });
        if (response.isError || !response.structuredContent) {
          const details = response.content?.find((block) => block.type === 'text')?.text || '';
          const reason = /approve.*permission|full access/i.test(details) ? ' Actor permission approval is required in Apify.' : '';
          throw new Error(`Apify ${tool} failed.${reason}`);
        }
        return response.structuredContent;
      },
    };
  } catch (error) {
    close();
    throw error;
  }
}

async function readStatus(file = statusPath) {
  try { return JSON.parse(await readFile(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return {}; throw error; }
}

async function saveStatus(status, file = statusPath) {
  await writeFile(file, JSON.stringify(status, null, 2) + '\n');
}

async function normalizeDataset({ root, dataset, run, exportPath, normalizedPath }) {
  const command = ['-NoProfile', '-File', path.join(root, 'scripts/sync-apify-property-cache.ps1'),
    '-Zip', zip, '-DatasetId', dataset.id, '-CapturedAt', run.finishedAt,
    '-DatasetJsonPath', exportPath, '-AddressReferenceCsv', path.resolve(root, '../90210-apify-listings-deduplicated.csv'),
    '-NormalizedPlanPath', normalizedPath];
  let stdout;
  try {
    ({ stdout } = await exec('pwsh', command, { cwd: root, windowsHide: true, timeout: 900_000, maxBuffer: 256 * 1024 }));
  } catch (error) {
    throw new Error(`Property cache normalization failed (exit: ${error.code ?? error.signal ?? 'unknown'}).`);
  }
  return { summary: JSON.parse(stdout.slice(stdout.indexOf('{'))), plan: JSON.parse(await readFile(normalizedPath, 'utf8')) };
}

export async function runApifyPropertyCacheRefresh({ args = process.argv.slice(2), root = repo, connect = connectApify,
  operatorConfigured = Boolean(process.env.PBK_BRIDGE_API_KEY), normalize = normalizeDataset, runBatches = runListingBatchClient,
  now = () => new Date(), log = console.log,
  transport = (url, options = {}) => fetch(`${bridge}${url}`, { ...options,
    headers: { ...options.headers, Authorization: `Bearer ${process.env.PBK_BRIDGE_API_KEY}` }, redirect: 'error',
    signal: AbortSignal.timeout(options.method === 'POST' ? 30_000 : 15_000) }),
} = {}) {
  const local = path.join(root, '.pbk-local');
  const statusPath = path.join(local, 'apify-90210-refresh.json');
  const lockPath = path.join(local, 'apify-90210-refresh.lock');
  const checkId = args[0] === '--check-run' && args.length === 2 ? args[1] : '';
  const refresh = args.length === 1 && args[0] === '--refresh';
  const resume = args.length === 1 && args[0] === '--resume';
  const apply = refresh || resume;
  if (args.includes('--backfill-listing-details')) throw new Error('Same-dataset detail backfill is outside the listing batch protocol. No Actor run started.');
  if (!apply && !/^[a-zA-Z0-9]+$/.test(checkId)) {
    throw new Error('Use --check-run RUN_ID, --refresh, or --resume.');
  }
  if (apply && !operatorConfigured) {
    throw new Error('PBK_BRIDGE_API_KEY is missing. No Actor run started.');
  }
  await mkdir(local, { recursive: true });
  const lock = await open(lockPath, 'wx');
  let apify;
  let reservation;
  let exportPath;
  let normalizedPath;
  let tempDir;
  try {
    const previous = await readStatus(statusPath);
    if (refresh && now().getTime() - Date.parse(previous.attemptedAt || '') < minRunIntervalMs) {
      const result = { status: 'not-due', lastAttempt: previous.attemptedAt }; log(JSON.stringify(result));
      return result;
    }
    if (resume && (previous.status !== 'failed' || !/^[a-zA-Z0-9]+$/.test(previous.runId || ''))) {
      throw new Error('There is no failed refresh with a saved Actor run to resume.');
    }
    if (apply) {
      await checkListingBatchCapability({ fetch: transport, allowRecovery: resume && Boolean(previous.batchProgress?.pending) });
    }
    apify = await connect();
    let run;
    if (refresh) {
      // Reserve the window before starting a billable run, including ambiguous network failures.
      reservation = { attemptedAt: now().toISOString(), status: 'starting' };
      await saveStatus(reservation, statusPath);
      run = await apify.call('call-actor', {
        actor,
        input: { location: zip, offerType: 'sale', providers, maxResults: 100, includeDetails: false, deduplicateResults: false, units: 'imperial' },
        waitSecs: 45, callOptions: { timeout: 180, maxTotalChargeUsd: 1 },
      });
      reservation.runId = run.runId;
      await saveStatus(reservation, statusPath);
      if (!/^[a-zA-Z0-9]+$/.test(run.runId || '')) throw new Error('Actor run ID was not returned.');
    } else {
      if (resume) reservation = { ...previous };
      run = await apify.call('get-actor-run', { runId: resume ? previous.runId : checkId, waitSecs: 0 });
    }
    for (let i = 0; refresh && ['READY', 'RUNNING'].includes(run.status) && i < 4; i++) {
      run = await apify.call('get-actor-run', { runId: run.runId, waitSecs: 45 });
    }
    const dataset = run.storages?.datasets?.default;
    if (run.actorName !== actor || run.status !== 'SUCCEEDED' || !/^[a-zA-Z0-9]+$/.test(dataset?.id || '') || !Number.isFinite(Date.parse(run.finishedAt))) {
      throw new Error(`No completed listing dataset was available (status: ${run.status || 'unknown'}).`);
    }
    if (!Number.isInteger(dataset.itemCount) || dataset.itemCount < 1 || dataset.itemCount > 300) {
      throw new Error('Apify returned an empty or oversized dataset; cached listings were not changed.');
    }
    const { items } = await apify.call('get-dataset-items', { datasetId: dataset.id, limit: 300, fields });
    if (!Array.isArray(items) || items.length !== dataset.itemCount) throw new Error('Incomplete Apify dataset.');
    const inZip = items.filter((item) => item['address.zip'] === zip && item.offerType === 'sale');
    const returned = new Set(inZip.map((item) => item['source.provider']));
    if (!providers.every((provider) => returned.has(provider))) throw new Error('At least one listing provider returned no 90210 results; cache was not changed.');

    tempDir = await mkdtemp(path.join(local, 'apify-normalized-'));
    exportPath = path.join(tempDir, 'dataset.json');
    normalizedPath = path.join(tempDir, 'normalized.json');
    await writeFile(exportPath, JSON.stringify(items));
    const { summary: normalizedSummary, plan } = await normalize({ root, dataset, run, exportPath, normalizedPath });
    const { applied: _applied, unchanged: _unchanged, skippedExisting: _skippedExisting, skippedCapacity: _skippedCapacity, ...summary } = normalizedSummary;
    const verified = apply ? await runBatches({ plan, fetch: transport, resumeHeld: resume,
      loadProgress: async () => reservation.batchProgress || null,
      saveProgress: async (progress) => {
        reservation = { ...reservation, batchProgress: progress, counts: progress.counts };
        await saveStatus(reservation, statusPath);
      } }) : {};
    const result = { status: apply ? 'complete' : 'preview', runId: run.runId, ...summary, ...verified };
    if (reservation) await saveStatus({ ...reservation, ...result }, statusPath);
    log(JSON.stringify(result));
    return result;
  } catch (error) {
    if (reservation) await saveStatus({ ...reservation, status: 'failed' }, statusPath);
    throw error;
  } finally {
    apify?.close();
    if (exportPath) await unlink(exportPath).catch(() => {});
    if (normalizedPath) await unlink(normalizedPath).catch(() => {});
    if (tempDir) await rmdir(tempDir).catch(() => {});
    await lock.close();
    await unlink(lockPath);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runApifyPropertyCacheRefresh().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
