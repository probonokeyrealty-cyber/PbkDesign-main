import { useEffect } from 'react';

export function useForegroundRefresh(refresh: () => Promise<unknown>, intervalMs: number) {
  useEffect(() => {
    let inFlight = false;
    const tick = () => {
      if (inFlight || document.hidden || navigator.onLine === false) return;
      inFlight = true;
      void refresh().catch(() => undefined).finally(() => {
        inFlight = false;
      });
    };
    const timer = window.setInterval(tick, intervalMs);
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('online', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
      window.removeEventListener('online', tick);
    };
  }, [refresh, intervalMs]);
}
