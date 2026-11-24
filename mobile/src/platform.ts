import { useEffect, useState, useSyncExternalStore } from 'react';
import { localDate } from '../../src/domain/dates';

interface InstallPrompt extends Event {
  prompt: () => Promise<unknown>;
}

let pendingInstall: InstallPrompt | null = null;
const installChanged = 'workbench:install-changed';
const standaloneMode = matchMedia('(display-mode: standalone)');
const isStandalone = () =>
  standaloneMode.matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

export function observeViewport() {
  const root = document.documentElement;
  const viewport = window.visualViewport;
  let frame = 0;
  const sync = () => {
    frame = 0;
    root.dataset.mobileMode = isStandalone() ? 'standalone' : 'browser';
    root.toggleAttribute(
      'data-ios-standalone',
      (navigator as Navigator & { standalone?: boolean }).standalone === true,
    );
    if (!viewport || Math.abs(viewport.scale - 1) > 0.01) return;
    root.style.setProperty('--visible-height', `${viewport.height}px`);
    root.style.setProperty('--visible-top', `${viewport.offsetTop}px`);
  };
  const queue = () => {
    if (!frame) frame = requestAnimationFrame(sync);
  };

  // Establish the shell height before the first render and follow iOS toolbar changes.
  sync();
  standaloneMode.addEventListener('change', queue);
  viewport?.addEventListener('resize', queue);
  viewport?.addEventListener('scroll', queue);
  window.addEventListener('resize', queue);
  window.addEventListener('pageshow', queue);
}

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  pendingInstall = event as InstallPrompt;
  window.dispatchEvent(new Event(installChanged));
});
window.addEventListener('appinstalled', () => {
  pendingInstall = null;
  window.dispatchEvent(new Event(installChanged));
});

const simpleSubscription = (event: string) => (listener: () => void) => {
  window.addEventListener(event, listener);
  return () => window.removeEventListener(event, listener);
};
const watchHash = simpleSubscription('hashchange');
const watchInstall = simpleSubscription(installChanged);
const watchConnectivity = (listener: () => void) => {
  window.addEventListener('online', listener);
  window.addEventListener('offline', listener);
  return () => {
    window.removeEventListener('online', listener);
    window.removeEventListener('offline', listener);
  };
};
const watchWorker = (listener: () => void) => {
  navigator.serviceWorker?.addEventListener('controllerchange', listener);
  return () => navigator.serviceWorker?.removeEventListener('controllerchange', listener);
};
const watchDisplayMode = (listener: () => void) => {
  standaloneMode.addEventListener('change', listener);
  return () => standaloneMode.removeEventListener('change', listener);
};

export const useHash = () => useSyncExternalStore(watchHash, () => location.hash);
export const useOnline = () => useSyncExternalStore(watchConnectivity, () => navigator.onLine);
export const useOfflineReady = () =>
  useSyncExternalStore(watchWorker, () => Boolean(navigator.serviceWorker?.controller));
export const useInstallPrompt = () => useSyncExternalStore(watchInstall, () => pendingInstall);
export const useStandalone = () => useSyncExternalStore(watchDisplayMode, isStandalone);

export async function openInstallPrompt() {
  const install = pendingInstall;
  if (!install) return;
  pendingInstall = null;
  window.dispatchEvent(new Event(installChanged));
  await install.prompt();
}

export function useToday() {
  const [today, setToday] = useState(() => localDate());
  useEffect(() => {
    const sync = () => setToday(localDate());
    const timer = window.setInterval(sync, 30_000);
    document.addEventListener('visibilitychange', sync);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', sync);
    };
  }, []);
  return today;
}
