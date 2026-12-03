declare const __PBK_BUILD_ID__: string | undefined;

const BUILD_ID = typeof __PBK_BUILD_ID__ === 'string' ? __PBK_BUILD_ID__ : 'dev';
const MANIFEST_PATH = '/pbk-build-manifest.json';
const REFRESH_PREFIX = 'pbk:deploy-refresh';
const CHECK_INTERVAL_MS = 60_000;
const MANIFEST_CHECK_TIMEOUT_MS = 2_000;

let lastCheckAt = 0;
let inFlightCheck: Promise<boolean> | null = null;
let guardInstalled = false;
let reloadPending = false;
let reloadOutcome: Promise<boolean> = Promise.resolve(false);
let updateNoticeShown = false;
let updateDeferredForWork = false;

type BuildManifest = {
  buildId?: string;
  generatedAt?: string;
};

function canUseDeployManifest() {
  return Boolean(
    import.meta.env.PROD && typeof window !== 'undefined' && typeof fetch === 'function'
  );
}

function refreshKey(reason: string) {
  if (typeof window === 'undefined') return `${REFRESH_PREFIX}:${reason}:${BUILD_ID}`;
  return [REFRESH_PREFIX, reason, window.location.origin, window.location.pathname, BUILD_ID].join(
    ':'
  );
}

function hasOpenWork() {
  if (typeof document === 'undefined') return false;
  if (document.querySelector('[aria-busy="true"], [data-pbk-unsaved-work="true"]')) return true;
  return [
    ...document.querySelectorAll<HTMLElement>('input, textarea, select, [contenteditable="true"]'),
  ].some((element) => {
    const control = element as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
    if (['hidden', 'button', 'submit', 'reset', 'image'].includes(control.type)) return false;
    // Open forms may hold React-only work even when the current field is blank.
    if (element.closest('form, [role="dialog"]')) return true;
    if (control.disabled || ('readOnly' in control && control.readOnly)) return false;
    if (element.isContentEditable) return Boolean(element.textContent?.length);
    if (
      element.tagName === 'SELECT' ||
      ['checkbox', 'radio', 'range', 'color'].includes(control.type)
    )
      return false;
    return Boolean(control.value?.length);
  });
}

function deferUpdateForOpenWork() {
  if (!updateDeferredForWork && !hasOpenWork()) return false;
  // A route error can unmount the form; disappearance is not proof it was saved.
  updateDeferredForWork = true;
  if (!updateNoticeShown) {
    updateNoticeShown = true;
    window.dispatchEvent(
      new CustomEvent('pbk:ui-toast', {
        detail: {
          tone: 'info',
          title: 'Refresh paused',
          desc: 'Finish your open work before refreshing. Nothing has been saved or sent automatically.',
        },
      })
    );
  }
  return true;
}

export function currentPbkBuildId() {
  return BUILD_ID;
}

export function isStaleDynamicImportError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error || '');
  const lower = message.toLowerCase();
  return (
    lower.includes('failed to fetch dynamically imported module') ||
    lower.includes('error loading dynamically imported module') ||
    lower.includes('importing a module script failed') ||
    lower.includes('chunkloaderror') ||
    lower.includes('loading chunk') ||
    lower.includes('expected a javascript-or-wasm module script') ||
    lower.includes('mime type')
  );
}

export function reloadForCurrentDeploy(reason: string) {
  if (typeof window === 'undefined') return false;
  if (deferUpdateForOpenWork()) return false;
  if (reloadPending) return true;
  const key = refreshKey(reason);

  try {
    if (window.sessionStorage.getItem(key) === '1') return false;
  } catch {
    return false;
  }

  reloadPending = true;
  reloadOutcome = new Promise((resolve) => {
    window.setTimeout(() => {
      reloadPending = false;
      if (deferUpdateForOpenWork()) {
        resolve(false);
        return;
      }
      try {
        if (window.sessionStorage.getItem(key) === '1') {
          resolve(false);
          return;
        }
        window.sessionStorage.setItem(key, '1');
      } catch {
        resolve(false);
        return;
      }
      resolve(true);
      window.location.reload();
    }, 80);
  });
  return true;
}

async function fetchCurrentManifest(): Promise<BuildManifest | null> {
  const controller = new AbortController();
  let timeoutId: number | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timeoutId = window.setTimeout(() => {
      controller.abort();
      reject(new Error('Version check exceeded its two-second deadline.'));
    }, MANIFEST_CHECK_TIMEOUT_MS);
  });
  const read = async (): Promise<BuildManifest | null> => {
    const response = await fetch(`${MANIFEST_PATH}?t=${Date.now()}`, {
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) return null;
    const payload: unknown = await response.json();
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
    const buildId = (payload as BuildManifest).buildId;
    return typeof buildId === 'string' ? { buildId } : null;
  };
  try {
    return await Promise.race([read(), deadline]);
  } finally {
    window.clearTimeout(timeoutId);
    controller.abort();
  }
}

export async function checkForNewDeploy(reason = 'manifest-check') {
  if (!canUseDeployManifest()) return false;
  if (inFlightCheck) return inFlightCheck;

  inFlightCheck = (async () => {
    try {
      const manifest = await fetchCurrentManifest();
      const deployedBuildId = manifest?.buildId?.trim() || '';
      if (deployedBuildId && deployedBuildId !== BUILD_ID) {
        return reloadForCurrentDeploy(reason);
      }
    } catch (error) {
      console.warn('[PBK] Deploy version check skipped:', error);
    } finally {
      lastCheckAt = Date.now();
      inFlightCheck = null;
    }
    return false;
  })();

  return inFlightCheck;
}

export async function loadCurrentRoute<T>(loader: () => Promise<T>): Promise<T> {
  const reloading = await checkForNewDeploy('route-import');
  if (reloading && (await reloadOutcome)) return new Promise<T>(() => undefined);

  try {
    return await loader();
  } catch (error) {
    if (isStaleDynamicImportError(error)) {
      if (reloadForCurrentDeploy('route-import-error')) {
        if (await reloadOutcome) return new Promise<T>(() => undefined);
      }
    }
    throw error;
  }
}

export function installPbkDeployGuard() {
  if (!canUseDeployManifest() || guardInstalled) return;
  guardInstalled = true;

  window.addEventListener('beforeunload', (event) => {
    if (!updateDeferredForWork && !hasOpenWork()) return;
    event.preventDefault();
    event.returnValue = true;
  });

  window.addEventListener('vite:preloadError', () => {
    reloadForCurrentDeploy('vite-preload-error');
  });

  const maybeCheck = () => {
    if (Date.now() - lastCheckAt < CHECK_INTERVAL_MS) return;
    void checkForNewDeploy('visibility-or-focus');
  };

  window.addEventListener('focus', maybeCheck);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') maybeCheck();
  });
  window.setInterval(maybeCheck, CHECK_INTERVAL_MS);
  void checkForNewDeploy('startup');
}
