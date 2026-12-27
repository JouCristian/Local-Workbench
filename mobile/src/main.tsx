import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { CloudAccountProvider, hasPendingCloudEmailLink } from './cloud-auth';
import { observeViewport } from './platform';
import { initAndroidBridge, isNativeCapacitor } from './android-bridge';
import './styles.css';
import './arrangement.css';

initAndroidBridge();
observeViewport();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <CloudAccountProvider>
      <App />
    </CloudAccountProvider>
  </StrictMode>,
);

if (import.meta.env.PROD && !isNativeCapacitor()) {
  const recoverKey = 'workbench:asset-recover-at';
  let recovering = false;

  const recoverBrokenAssets = () => {
    if (recovering || navigator.onLine === false || hasPendingCloudEmailLink()) return;
    try {
      const last = Number(sessionStorage.getItem(recoverKey) || '0');
      if (Date.now() - last < 30_000) return;
      sessionStorage.setItem(recoverKey, String(Date.now()));
    } catch {
      // Continue recovery even if sessionStorage is restricted.
    }
    recovering = true;
    const cleanup = async () => {
      try {
        if ('caches' in window) {
          const keys = await caches.keys();
          await Promise.all(
            keys
              .filter((key) => key.startsWith('workbench-mobile-'))
              .map(async (key) => {
                const cache = await caches.open(key);
                const entries = await cache.keys();
                for (const req of entries) {
                  const pathname = new URL(req.url).pathname;
                  if (!pathname.endsWith('.css') && !pathname.endsWith('.js')) continue;
                  const hit = await cache.match(req);
                  const ct = (hit?.headers.get('content-type') || '').toLowerCase();
                  if (!hit || !hit.ok || ct.includes('text/html')) {
                    await caches.delete(key);
                    break;
                  }
                }
              }),
          );
        }
        if ('serviceWorker' in navigator) {
          const reg = await navigator.serviceWorker.getRegistration();
          await reg?.update();
        }
      } catch {}
      location.reload();
    };
    void cleanup();
  };

  const checkStylesheets = () => {
    const assetLinks = Array.from(
      document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href*="/assets/"]'),
    );
    if (!assetLinks.length) return;
    const rootStyle = getComputedStyle(document.documentElement);
    const hasCoreTokens = Boolean(rootStyle.getPropertyValue('--radius-sheet').trim());
    const anyFailedSheet = assetLinks.some((link) => {
      if (!link.sheet) return true;
      try {
        return link.sheet.cssRules.length === 0;
      } catch {
        return false;
      }
    });
    if (!hasCoreTokens || anyFailedSheet) {
      recoverBrokenAssets();
    }
  };

  window.addEventListener(
    'error',
    (event) => {
      const target = event.target;
      if (target instanceof HTMLLinkElement && target.rel === 'stylesheet' && target.href.includes('/assets/')) {
        recoverBrokenAssets();
      }
    },
    true,
  );

  if (document.readyState === 'complete') {
    window.setTimeout(checkStylesheets, 200);
  } else {
    window.addEventListener('load', () => window.setTimeout(checkStylesheets, 200), { once: true });
  }
}

if (import.meta.env.PROD && !isNativeCapacitor() && 'serviceWorker' in navigator) {
  const serviceWorker = navigator.serviceWorker;
  let controller = serviceWorker.controller;
  let reloading = false;
  serviceWorker.addEventListener('controllerchange', () => {
    const next = serviceWorker.controller;
    if (controller && next && controller !== next && !reloading && !hasPendingCloudEmailLink()) {
      reloading = true;
      location.reload();
    }
    controller = next;
  });

  void serviceWorker
    .register('/sw.js', { updateViaCache: 'none' })
    .then((registration) => {
      const checkForUpdate = () => {
        if (document.visibilityState === 'visible' && navigator.onLine)
          void registration.update().catch(() => {});
      };
      checkForUpdate();
      document.addEventListener('visibilitychange', checkForUpdate);
      window.addEventListener('pageshow', checkForUpdate);
      window.addEventListener('online', checkForUpdate);
    })
    .catch(() => {});
}
