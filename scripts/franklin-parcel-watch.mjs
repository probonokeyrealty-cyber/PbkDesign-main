import { franklinParcelSource } from './franklin-parcel-source.mjs';

const hour = 60 * 60 * 1000;
const completed = new Set(['queued', 'already_reviewed_or_queued', 'matched']);
const outcomes = new Set([...completed, 'ambiguous', 'unverified', 'retry']);

export function createFranklinParcelWatch({ configuredIds = '', load, save, importParcels, ready = () => true, now = Date.now }) {
  const configured = configuredIds.split(/[\n,]/).map(franklinParcelSource.normalizeId).filter(Boolean);
  const ids = [...new Set(configured)];
  const valid = ids.length <= franklinParcelSource.batchLimit && ids.every(franklinParcelSource.validId);
  let running = false;
  let checkpointFailed = false;

  function status() {
    const checkpoint = load();
    const items = valid ? ids.map(id => checkpoint?.items?.[id]).filter(Boolean) : [];
    const pending = items.filter(item => !completed.has(item.outcome));
    const remaining = ids.length - (items.length - pending.length);
    const state = !valid ? 'invalid' : !ids.length ? 'off' : !ready() ? 'waiting'
      : running ? 'checking' : checkpointFailed || pending.some(item => item.outcome === 'retry') ? 'retry'
      : remaining ? 'scheduled' : 'complete';
    const lastCheckedAt = items.map(item => item.checkedAt).sort().at(-1) || null;
    return { state, remaining, count: ids.length, lastCheckedAt };
  }

  async function run() {
    if (!valid || !ids.length || !ready() || running) return;
    const previous = load()?.items || {};
    const due = ids.filter(id => !completed.has(previous[id]?.outcome) && !(previous[id]?.nextCheck > now()));
    if (!due.length) return;
    running = true;
    try {
      const result = await Promise.resolve().then(() => importParcels(due)).catch(() => null);
      const checkedAt = new Date(now()).toISOString();
      const items = Object.fromEntries(ids.filter(id => previous[id]).map(id => [id, previous[id]]));
      const returned = new Map((result?.results || []).map(row => [row.parcelId, row.status]));
      for (const id of due) {
        const reported = returned.get(id);
        const outcome = outcomes.has(reported) ? reported : 'retry';
        items[id] = { outcome, checkedAt, nextCheck: completed.has(outcome) ? null
          : now() + (outcome === 'retry' ? hour : 24 * hour) };
      }
      await save({ items });
      checkpointFailed = false;
    } catch (error) {
      checkpointFailed = true;
      throw error;
    } finally {
      running = false;
    }
  }

  return { enabled: valid && ids.length > 0, status, run };
}
