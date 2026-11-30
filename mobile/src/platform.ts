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

const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

function isEditableElement(el: Element | null): boolean {
  if (!el) return false;
  if (el instanceof HTMLElement && el.isContentEditable) return true;
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true;
  if (el instanceof HTMLInputElement) {
    return !NON_TEXT_INPUT_TYPES.has(el.type.toLowerCase());
  }
  return false;
}

export function observeViewport() {
  const root = document.documentElement;
  const viewport = window.visualViewport;
  let frame = 0;
  let lastWidth = viewport?.width ?? window.innerWidth;
  let restingHeight = viewport?.height ?? window.innerHeight;
  let wasKeyboardOpen = false;
  const viewportFrame = () => ({
    height: viewport?.height ?? window.innerHeight,
    top: viewport?.offsetTop ?? 0,
    layoutHeight: window.innerHeight,
  });
  let assistantRestingFrame = viewportFrame();
  let assistantKeyboardOpen = false;

  const sync = () => {
    frame = 0;
    const standalone = isStandalone();
    root.dataset.mobileMode = standalone ? 'standalone' : 'browser';
    root.toggleAttribute(
      'data-ios-standalone',
      (navigator as Navigator & { standalone?: boolean }).standalone === true,
    );
    if (!viewport || Math.abs(viewport.scale - 1) > 0.01) return;

    const changedWidth = Math.abs(viewport.width - lastWidth) > 2;
    if (changedWidth) {
      lastWidth = viewport.width;
      restingHeight = viewport.height;
      assistantRestingFrame = {
        height: window.innerHeight,
        top: 0,
        layoutHeight: window.innerHeight,
      };
    }

    const editing = isEditableElement(document.activeElement);
    const assistantEditing = editing && document.activeElement?.closest('.assistant-composer');
    if (assistantEditing || assistantKeyboardOpen) {
      // Keep following the visible viewport after blur while the keyboard is still retracting.
      const lift = Math.max(0, assistantRestingFrame.height - viewport.height);
      const pan = viewport.offsetTop - assistantRestingFrame.top;
      if (lift > 0.5 || Math.abs(pan) > 0.5) {
        const dockHeight = document.querySelector<HTMLElement>('.tab-bar')?.offsetHeight ?? 0;
        const progress = Math.min(1, lift / Math.max(128, dockHeight));
        // Standalone can start with a shorter visual viewport before any keyboard appears.
        const restingGap = standalone
          ? Math.max(0, assistantRestingFrame.layoutHeight - assistantRestingFrame.height)
          : 0;
        const top = standalone
          ? viewport.offsetTop - assistantRestingFrame.top * (1 - progress)
          : viewport.offsetTop;
        root.style.setProperty(
          '--visible-height',
          `${viewport.height + restingGap * (1 - progress)}px`,
        );
        root.style.setProperty('--visible-top', `${top}px`);
        root.style.setProperty('--assistant-keyboard-progress', String(progress));
        root.style.setProperty('--assistant-dock-shift', `${dockHeight * progress}px`);
        root.toggleAttribute('data-assistant-keyboard', true);
        root.toggleAttribute('data-assistant-keyboard-covered', progress === 1);
        root.toggleAttribute('data-mobile-keyboard', true);
        assistantKeyboardOpen = true;
        return;
      }
    }
    if (assistantKeyboardOpen) {
      root.removeAttribute('data-assistant-keyboard');
      root.removeAttribute('data-assistant-keyboard-covered');
      root.style.removeProperty('--assistant-keyboard-progress');
      root.style.removeProperty('--assistant-dock-shift');
      assistantKeyboardOpen = false;
    }

    if (!editing) {
      restingHeight = Math.max(restingHeight, viewport.height, window.innerHeight);
      if (!wasKeyboardOpen) assistantRestingFrame = viewportFrame();
    }

    const baseline = Math.max(window.innerHeight, restingHeight);
    const keyboardOpen = editing && baseline - viewport.height > 140;
    root.toggleAttribute('data-mobile-keyboard', keyboardOpen);

    if ((!keyboardOpen && wasKeyboardOpen) || (!editing && window.scrollY !== 0)) {
      window.scrollTo(0, 0);
    }
    wasKeyboardOpen = keyboardOpen;

    // WebKit can report a shorter visual viewport on standalone launch. Use the
    // full layout viewport until the soft keyboard requires visual viewport sizing.
    if (standalone && !keyboardOpen) {
      root.style.removeProperty('--visible-height');
      root.style.removeProperty('--visible-top');
      return;
    }

    root.style.setProperty('--visible-height', `${viewport.height}px`);
    root.style.setProperty('--visible-top', `${viewport.offsetTop}px`);
  };
  const queue = () => {
    if (!frame) frame = requestAnimationFrame(sync);
  };

  // Establish the shell height before the first render and follow iOS toolbar & keyboard changes.
  sync();
  standaloneMode.addEventListener('change', queue);
  viewport?.addEventListener('resize', queue);
  viewport?.addEventListener('scroll', queue);
  window.addEventListener('resize', queue);
  window.addEventListener('orientationchange', queue);
  window.addEventListener('pageshow', queue);
  document.addEventListener('focusin', queue);
  document.addEventListener('focusout', queue);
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
