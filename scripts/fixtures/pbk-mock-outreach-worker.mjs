import { setTimeout as delay } from 'node:timers/promises';

export async function pollMockOutreach(runNext, { signal, pollMs = 250, maxRunMs = 30_000 } = {}) {
  if (!Number.isSafeInteger(pollMs) || pollMs < 10 || pollMs > 30_000 ||
      !Number.isSafeInteger(maxRunMs) || maxRunMs < 1 || maxRunMs > 600_000) {
    throw new Error('invalid_mock_worker_timing');
  }
  const stopAt = performance.now() + maxRunMs;
  const deadline = AbortSignal.timeout(maxRunMs);
  const stop = signal == null ? deadline : AbortSignal.any([signal, deadline]);
  let completed = 0;
  let blocked = 0;

  // Stop claiming on cancellation, but let the active transaction commit or roll back.
  while (!stop.aborted && performance.now() < stopAt) {
    const result = await runNext();
    if (result?.status === 'completed') completed += 1;
    else if (result?.status === 'blocked') blocked += 1;
    else if (result === null) {
      await delay(pollMs, undefined, { signal: stop }).catch(error => {
        if (!stop.aborted || error.name !== 'AbortError') throw error;
      });
    } else {
      throw new Error('invalid_mock_worker_result');
    }
  }
  return { exit: stop.aborted && stop.reason !== deadline.reason ? 'stopped' : 'deadline', completed, blocked };
}
