import { useEffect, useState, useSyncExternalStore } from 'react';
import { localDate } from '../../src/domain/dates';

interface InstallPrompt extends Event {
  prompt: () => Promise<unknown>;
}

let pendingInstall: InstallPrompt | null = null;
const installChanged = 'workbench:install-changed';
export const assistantViewportChanged = 'workbench:assistant-viewport-changed';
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
  let assistantKeyboardOpen = false;
  let assistantInset = 0;
  let lastFrameTime = 0;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

  const sync = (time = performance.now()) => {
    frame = 0;
    const elapsed = Math.max(1, Math.min(17, time - lastFrameTime));
    lastFrameTime = time;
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
      const resting = assistantRestingFrame;
      const lift = Math.max(0, resting.height - viewport.height);
      const pan = viewportTop() - resting.top;
      if (lift > 0.5 || assistantInset > 0 || Math.abs(pan) > 0.5) {
        // Ignore incomplete iOS geometry during the hand-off to the software keyboard.
        if (viewport.height < Math.min(120, resting.height * 0.3)) return;
        const dockHeight = document.querySelector<HTMLElement>('.tab-bar')?.offsetHeight ?? 0;
        const frameHeight = standalone ? resting.layoutHeight : resting.height;
        const restingGap = Math.max(0, frameHeight - resting.height);
        const target = lift + restingGap * Math.min(1, lift / 128);
        const distance = target - assistantInset;
        const previousInset = assistantInset;
        // Follow small reports directly. When WebKit batches them, ease the bottom edge into place.
        const step = Math.min(elapsed * 1.8, Math.max(3, Math.abs(distance) * 0.35));
        assistantInset =
          reducedMotion.matches || Math.abs(distance) <= step
            ? target
            : assistantInset + Math.sign(distance) * step;
        if (assistantInset > 0 || Math.abs(pan) > 0.5) {
          const dockRatio = Math.min(1, assistantInset / Math.max(128, dockHeight + 16));
          root.style.setProperty('--visible-height', `${viewport.height}px`);
          root.style.setProperty('--visible-top', `${viewportTop()}px`);
          root.style.setProperty('--assistant-frame-height', `${frameHeight}px`);
          root.style.setProperty('--assistant-frame-top', `${standalone ? 0 : resting.top}px`);
          root.style.setProperty('--assistant-pan', `${pan}px`);
          root.style.setProperty('--assistant-inset', `${assistantInset}px`);
          root.style.setProperty('--assistant-keyboard-progress', String(dockRatio));
          root.style.setProperty('--assistant-dock-shift', `${dockHeight * dockRatio}px`);
          root.toggleAttribute('data-assistant-keyboard', true);
          root.toggleAttribute('data-assistant-keyboard-covered', dockRatio === 1);
          root.toggleAttribute('data-mobile-keyboard', true);
          assistantKeyboardOpen = true;
          if (assistantInset !== previousInset) {
            window.dispatchEvent(new Event(assistantViewportChanged));
          }
          if (assistantInset !== target) queue();
          return;
        }
      }
    }
    const finishedAssistantKeyboard = assistantKeyboardOpen;
    if (finishedAssistantKeyboard) {
      root.removeAttribute('data-assistant-keyboard');
      root.removeAttribute('data-assistant-keyboard-covered');
      root.style.removeProperty('--assistant-keyboard-progress');
      root.style.removeProperty('--assistant-dock-shift');
      root.style.removeProperty('--assistant-frame-height');
      root.style.removeProperty('--assistant-frame-top');
      root.style.removeProperty('--assistant-pan');
      root.style.removeProperty('--assistant-inset');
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

  // Establish the shell height before the first render and follow iOS toolbar & keyboard changes.
  sync();
  standaloneMode.addEventListener('change', queue);
  viewport?.addEventListener('resize', queue);
  viewport?.addEventListener('scroll', queue);
  window.addEventListener('scroll', queue, { passive: true });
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
