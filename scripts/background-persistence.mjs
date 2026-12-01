// Full-state snapshots can replace pending snapshots, never an active write.
export function createCoalescedPersistence({ persist, maxWaiters = Infinity }) {
  const pending = [];
  let running = false;
  let waiterCount = 0;
  async function drain() {
    running = true;
    while (pending.length) {
      const batch = pending.shift();
      try {
        const result = await persist(batch.value);
        for (const waiter of [...batch.waiters]) waiter.finish(null, result);
      } catch (error) {
        for (const waiter of [...batch.waiters]) waiter.finish(error);
      }
    }
    running = false;
  }
  function schedule(value, barrier = false, { deadlineAt, onDrop } = {}) {
      return new Promise((resolve, reject) => {
        if (waiterCount >= maxWaiters) {
          reject(Object.assign(new Error('Persistence queue is at capacity.'), { code: 'PBK_STATE_QUEUE_FULL', statusCode: 503 }));
          return;
        }
        if (Number.isFinite(deadlineAt) && deadlineAt <= Date.now()) {
          reject(Object.assign(new Error('Persistence wait deadline expired.'), { code: 'PBK_STATE_WAITER_TIMEOUT', statusCode: 503 }));
          onDrop?.();
          return;
        }
        let batch = pending.at(-1);
        if (barrier || !batch || batch.barrier) {
          batch = { value, barrier, waiters: [], onDrop };
          pending.push(batch);
        }
        batch.value = value;
        let timer;
        const waiter = { finish(error, result) {
          const index = batch.waiters.indexOf(waiter);
          if (index < 0) return;
          batch.waiters.splice(index, 1);
          waiterCount--;
          clearTimeout(timer);
          if (error) reject(error); else resolve(result);
          if (!batch.waiters.length) {
            const pendingIndex = pending.indexOf(batch);
            if (pendingIndex >= 0) { pending.splice(pendingIndex, 1); batch.onDrop?.(); }
          }
        } };
        waiterCount++;
        batch.waiters.push(waiter);
        if (Number.isFinite(deadlineAt)) {
          timer = setTimeout(() => waiter.finish(Object.assign(new Error('Persistence wait deadline expired.'), {
            code: 'PBK_STATE_WAITER_TIMEOUT', statusCode: 503,
          })), Math.max(0, deadlineAt - Date.now()));
          timer.unref?.();
        }
        if (!running) void drain();
      });
  }
  return {
    schedule: (value, options) => schedule(value, false, options),
    scheduleBarrier: (value, options) => schedule(value, true, options),
    hasPending: (predicate) => pending.some((batch) => predicate(batch.value)),
  };
}

export function createBackgroundPersistence({ persist, onError = () => {} }) {
  let pending = null;
  let running = null;

  function start() {
    running = Promise.resolve().then(async () => {
      while (pending) {
        const { value } = pending;
        pending = null;
        try {
          await persist(value);
        } catch (error) {
          onError(error, value);
        }
      }
    }).finally(() => {
      running = null;
      if (pending) start();
    });
  }

  async function drain() {
    while (running) await running;
  }

  return {
    schedule(value) {
      pending = { value };
      if (!running) start();
      return drain();
    },
    drain,
  };
}
