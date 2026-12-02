import { useCallback, useEffect, useRef, useState } from 'react';
import {
  buildRuntimeWebSocketUrl,
  createRuntimeStateStreamSessionRequest,
  fetchRuntimeQuotas,
  fetchRuntimeState,
  fetchRuntimeToolingStatus,
  RuntimeQuotas,
  RuntimeSnapshot,
  RuntimeToolingStatus,
} from '../utils/runtimeBridge';

type RuntimeSnapshotListener = (snapshot: RuntimeSnapshot) => void;

const runtimeSnapshotListeners = new Set<RuntimeSnapshotListener>();
let runtimeSnapshotSocket: WebSocket | null = null;
let runtimeSnapshotStreamStarting = false;
let runtimeSnapshotStreamGeneration = 0;
let runtimeSnapshotRetryTimer: number | null = null;
let runtimeSnapshotRetryCount = 0;

function notifyRuntimeSnapshotListeners(snapshot: RuntimeSnapshot) {
  for (const listener of runtimeSnapshotListeners) {
    listener(snapshot);
  }
}

function closeRuntimeSnapshotStream() {
  runtimeSnapshotStreamGeneration += 1;
  if (runtimeSnapshotRetryTimer) {
    window.clearTimeout(runtimeSnapshotRetryTimer);
    runtimeSnapshotRetryTimer = null;
  }
  const socket = runtimeSnapshotSocket;
  runtimeSnapshotSocket = null;
  runtimeSnapshotStreamStarting = false;
  if (socket) {
    socket.onopen = null;
    socket.onmessage = null;
    socket.onclose = null;
    socket.onerror = null;
    if (socket.readyState <= WebSocket.OPEN) socket.close();
  }
}

function scheduleRuntimeSnapshotReconnect() {
  if (typeof window === 'undefined' || !runtimeSnapshotListeners.size) return;
  if (runtimeSnapshotRetryTimer) return;
  const delay = Math.min(30_000, 1_000 * Math.pow(1.7, runtimeSnapshotRetryCount));
  runtimeSnapshotRetryTimer = window.setTimeout(() => {
    runtimeSnapshotRetryTimer = null;
    void startRuntimeSnapshotStream();
  }, delay);
}

async function startRuntimeSnapshotStream() {
  if (typeof window === 'undefined' || typeof WebSocket === 'undefined') return;
  if (!runtimeSnapshotListeners.size || runtimeSnapshotStreamStarting) return;
  if (
    runtimeSnapshotSocket &&
    (runtimeSnapshotSocket.readyState === WebSocket.CONNECTING ||
      runtimeSnapshotSocket.readyState === WebSocket.OPEN)
  ) {
    return;
  }

  runtimeSnapshotStreamStarting = true;
  const generation = ++runtimeSnapshotStreamGeneration;
  try {
    const response = await createRuntimeStateStreamSessionRequest();
    // A completed handshake must still belong to the current subscribers.
    if (generation !== runtimeSnapshotStreamGeneration || !runtimeSnapshotListeners.size) return;
    const token = response.session?.token || '';
    const wsUrl =
      response.session?.wsUrl ||
      (token ? buildRuntimeWebSocketUrl(`/ws/state?token=${encodeURIComponent(token)}`) : '');
    if (!response.ok || !wsUrl) throw new Error('state_stream_session_unavailable');

    const socket = new WebSocket(wsUrl);
    runtimeSnapshotSocket = socket;
    socket.onopen = () => {
      if (runtimeSnapshotSocket !== socket || generation !== runtimeSnapshotStreamGeneration)
        return;
      runtimeSnapshotRetryCount = 0;
    };
    socket.onmessage = (event) => {
      if (runtimeSnapshotSocket !== socket || generation !== runtimeSnapshotStreamGeneration)
        return;
      try {
        const payload = JSON.parse(String(event.data || '{}')) as {
          type?: string;
          snapshot?: RuntimeSnapshot;
        };
        if (payload.type === 'state' && payload.snapshot) {
          notifyRuntimeSnapshotListeners(payload.snapshot);
        }
      } catch {
        // Ignore malformed realtime frames and keep the polling fallback alive.
      }
    };
    socket.onclose = () => {
      if (runtimeSnapshotSocket !== socket || generation !== runtimeSnapshotStreamGeneration)
        return;
      runtimeSnapshotSocket = null;
      runtimeSnapshotRetryCount += 1;
      scheduleRuntimeSnapshotReconnect();
    };
    socket.onerror = () => {
      if (runtimeSnapshotSocket !== socket || generation !== runtimeSnapshotStreamGeneration)
        return;
      socket.close();
    };
  } catch {
    if (generation === runtimeSnapshotStreamGeneration && runtimeSnapshotListeners.size) {
      runtimeSnapshotRetryCount += 1;
      scheduleRuntimeSnapshotReconnect();
    }
  } finally {
    if (generation === runtimeSnapshotStreamGeneration) runtimeSnapshotStreamStarting = false;
  }
}

function subscribeRuntimeSnapshotStream(listener: RuntimeSnapshotListener) {
  runtimeSnapshotListeners.add(listener);
  void startRuntimeSnapshotStream();
  return () => {
    runtimeSnapshotListeners.delete(listener);
    if (!runtimeSnapshotListeners.size) closeRuntimeSnapshotStream();
  };
}

export function useRuntimeSnapshot(
  pollMs = 5000,
  reportFirstFailure = false,
  { includeDiagnostics = false } = {}
) {
  const [snapshot, setSnapshot] = useState<RuntimeSnapshot | null>(null);
  const [quotas, setQuotas] = useState<RuntimeQuotas | null>(null);
  const [tooling, setTooling] = useState<RuntimeToolingStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>('');
  const failuresRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const inFlightRef = useRef<Promise<RuntimeSnapshot> | null>(null);
  const diagnosticsInFlightRef = useRef(false);
  const hasHydratedRef = useRef(false);

  const applySnapshot = useCallback((nextSnapshot: RuntimeSnapshot) => {
    setSnapshot(nextSnapshot);
    failuresRef.current = 0;
    hasHydratedRef.current = true;
    setError('');
    setLoading(false);
  }, []);

  const refresh = useCallback(() => {
    if (inFlightRef.current) return inFlightRef.current;
    const request = fetchRuntimeState()
      .then((nextSnapshot) => {
        applySnapshot(nextSnapshot);
        return nextSnapshot;
      })
      .catch((nextError: unknown) => {
        failuresRef.current += 1;
        const message =
          nextError instanceof Error ? nextError.message : 'Could not load PBK runtime.';
        if (reportFirstFailure || !hasHydratedRef.current || failuresRef.current >= 4) {
          setError(message);
        } else {
          setError('');
        }
        throw nextError;
      })
      .finally(() => {
        inFlightRef.current = null;
        setLoading(false);
      });
    inFlightRef.current = request;
    if (includeDiagnostics && !diagnosticsInFlightRef.current) {
      diagnosticsInFlightRef.current = true;
      void Promise.allSettled([
        fetchRuntimeQuotas().then(setQuotas, () => setQuotas(null)),
        fetchRuntimeToolingStatus().then(setTooling, () => setTooling(null)),
      ]).then(() => {
        diagnosticsInFlightRef.current = false;
      });
    }
    return request;
  }, [applySnapshot, includeDiagnostics, reportFirstFailure]);

  useEffect(() => subscribeRuntimeSnapshotStream(applySnapshot), [applySnapshot]);

  useEffect(() => {
    let cancelled = false;
    let hydrating = false;
    let refreshRequested = false;
    const getNextDelay = () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false)
        return Math.max(60000, pollMs);
      // Respect Save-Data / metered connections (Network Information API, Chrome/Android only).
      const conn =
        typeof navigator !== 'undefined'
          ? (
              navigator as Navigator & {
                connection?: { saveData?: boolean; effectiveType?: string };
              }
            ).connection
          : undefined;
      if (conn?.saveData || conn?.effectiveType === '2g' || conn?.effectiveType === 'slow-2g')
        return Math.max(60000, pollMs);
      if (typeof document !== 'undefined' && document.hidden) return Math.max(60000, pollMs);
      if (!failuresRef.current) return pollMs;
      return Math.min(60000, Math.round(pollMs * Math.pow(1.6, failuresRef.current)));
    };

    const hydrate = async () => {
      if (hydrating) return;
      hydrating = true;
      try {
        await refresh();
      } catch {
        // refresh already stores the visible error state.
      } finally {
        hydrating = false;
      }
      if (cancelled) return;
      if (refreshRequested) {
        refreshRequested = false;
        void hydrate();
      } else {
        timerRef.current = window.setTimeout(hydrate, getNextDelay());
      }
    };

    if (!cancelled) hydrate();

    const reconnectNow = () => {
      if (cancelled) return;
      if (timerRef.current) window.clearTimeout(timerRef.current);
      failuresRef.current = 0;
      if (hydrating || inFlightRef.current) refreshRequested = true;
      if (!hydrating) void hydrate();
    };
    const reconnectWhenVisible = () => {
      if (!document.hidden) reconnectNow();
    };

    window.addEventListener('online', reconnectNow);
    window.addEventListener('pbk:approval-decision', reconnectNow);
    document.addEventListener('visibilitychange', reconnectWhenVisible);
    return () => {
      cancelled = true;
      if (timerRef.current) window.clearTimeout(timerRef.current);
      window.removeEventListener('online', reconnectNow);
      window.removeEventListener('pbk:approval-decision', reconnectNow);
      document.removeEventListener('visibilitychange', reconnectWhenVisible);
    };
  }, [pollMs, refresh]);

  return {
    snapshot,
    quotas,
    tooling,
    loading,
    error,
    refresh,
  };
}
