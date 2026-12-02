import { setTimeout as delay } from 'node:timers/promises';

const channel = 'pbk_fsbo_staging_restart_probe';

export async function connectFsboRestartHandoff(client, { revision, instance }) {
  let prepare;
  let serving = false;
  let response;
  let acknowledged = false;
  const send = (kind, fields = {}) => client.query('SELECT pg_notify($1,$2)', [channel,
    JSON.stringify({ kind, revision, instance, ...fields })]);
  client.on('notification', notice => {
    let msg;
    try { msg = JSON.parse(notice.payload); } catch { return; }
    if (!msg || msg.revision !== revision || !/^srv-[a-z0-9-]+$/.test(msg.instance) || msg.instance === instance) return;
    if (msg.target === instance) {
      if (msg.kind === 'ack') acknowledged = true;
      if (msg.kind === 'ready' || msg.kind === 'failed') response = msg;
    }
    if (msg.kind !== 'request' || !prepare || serving) return;
    serving = true;
    const target = msg.instance;
    void (async () => {
      try {
        await send('ack', { target });
        const proof = await prepare(target);
        await send('ready', { target, proof });
      } catch {
        console.error('FSBO_RESTART_WINDOW_PREPARE_FAILED');
        await send('failed', { target }).catch(() => {});
      } finally { serving = false; }
    })();
  });
  client.on('error', () => console.error('FSBO_RESTART_WINDOW_COORDINATOR_DISCONNECTED'));
  await client.connect();
  await client.query('LISTEN ' + channel);
  return {
    async request() {
      await send('request');
      const ackBy = Date.now() + 2500;
      while (!acknowledged && !response && Date.now() < ackBy) await delay(50);
      if (!acknowledged && !response) return null;
      const readyBy = Date.now() + 90_000;
      while (!response && Date.now() < readyBy) await delay(50);
      if (response?.kind !== 'ready') throw new Error('Staging predecessor did not arm a fresh quota window');
      return response.proof;
    },
    serve(fn) { prepare = fn; },
  };
}
