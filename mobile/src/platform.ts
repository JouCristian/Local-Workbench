import { useEffect, useState, useSyncExternalStore } from 'react';
import { localDate } from '../../src/domain/dates';
import { AssistantKeyboard, assistantViewportChanged } from './assistant-keyboard';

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
  const viewportTop = () =>
    viewport ? Math.max(viewport.offsetTop, viewport.pageTop - window.scrollY) : 0;
  const viewportFrame = () => ({
    height: viewport?.height ?? window.innerHeight,
    top: viewportTop(),
    layoutHeight: window.innerHeight,
  });
  let assistantRestingFrame = viewportFrame();
  let assistantKeyboard: AssistantKeyboard | undefined;
  let assistantFocusChangedAt = -Infinity;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

  const sync = (time = performance.now()) => {
    frame = 0;
    const standalone = isStandalone();
    const mobileMode = standalone ? 'standalone' : 'browser';
    if (root.dataset.mobileMode !== mobileMode) root.dataset.mobileMode = mobileMode;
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
    let finishedAssistantKeyboard = false;
    if (assistantEditing || assistantKeyboard) {
      const resting = assistantRestingFrame;
      const visibleTop = viewportTop();
      const lift = Math.max(0, resting.height - viewport.height);
      const pan = visibleTop - resting.top;
      if (assistantKeyboard || lift > 0.5 || Math.abs(pan) > 0.5) {
        // Ignore incomplete iOS geometry during the hand-off to the software keyboard.
        if (viewport.height < Math.min(120, resting.height * 0.3)) return;
        if (assistantEditing) assistantKeyboard ??= AssistantKeyboard.forField(assistantEditing);
        if (assistantKeyboard) {
          const height = standalone ? resting.layoutHeight : resting.height;
          const gap = Math.max(0, height - resting.height);
          const status = assistantKeyboard.update(
            {
              height,
              top: standalone ? 0 : resting.top,
              inset: lift + gap * Math.min(1, lift / 128),
              pan: Math.abs(pan) > 0.5 ? pan : 0,
              time,
              focusChangedAt: assistantFocusChangedAt,
              reducedMotion: reducedMotion.matches,
            },
            queue,
          );
          if (status !== 'closed') return;
          assistantKeyboard.release();
          assistantKeyboard = undefined;
          finishedAssistantKeyboard = true;
        }
      }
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
      if (finishedAssistantKeyboard) window.dispatchEvent(new Event(assistantViewportChanged));
      return;
    }

    root.style.setProperty('--visible-height', `${viewport.height}px`);
    root.style.setProperty('--visible-top', `${viewport.offsetTop}px`);
    if (finishedAssistantKeyboard) window.dispatchEvent(new Event(assistantViewportChanged));
  };
  const queue = () => {
    if (!frame) frame = requestAnimationFrame(sync);
  };
  const onFocusChange = (event: FocusEvent) => {
    if (event.target instanceof Element && event.target.closest('.assistant-composer')) {
      assistantFocusChangedAt = performance.now();
    }
    queue();
  };

  // Establish the shell height before the first render and follow iOS toolbar & keyboard changes.
  sync();
  standaloneMode.addEventListener('change', queue);
  reducedMotion.addEventListener('change', queue);
  viewport?.addEventListener('resize', queue);
  viewport?.addEventListener('scroll', queue);
  window.addEventListener('scroll', queue, { passive: true });
  window.addEventListener('resize', queue);
  window.addEventListener('orientationchange', queue);
  window.addEventListener('pageshow', queue);
  document.addEventListener('focusin', onFocusChange);
  document.addEventListener('focusout', onFocusChange);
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
