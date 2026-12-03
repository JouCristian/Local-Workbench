import { useEffect, useState, useSyncExternalStore } from 'react';
import { localDate } from '../../src/domain/dates';
import { AssistantKeyboard, type ViewportSample } from './assistant-keyboard';
import { showKeyboardDebug } from './assistant-keyboard-debug';

interface InstallPrompt extends Event {
  prompt: () => Promise<unknown>;
}

let pendingInstall: InstallPrompt | null = null;
let queueViewportUpdate = () => {};
export const refreshViewport = () => queueViewportUpdate();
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
  let resting: ViewportSample | undefined;
  let assistant: { frame: HTMLElement; keyboard: AssistantKeyboard } | undefined;
  const readViewport = (): ViewportSample => ({
    height: viewport?.height ?? window.innerHeight,
    offsetTop: viewport?.offsetTop ?? 0,
    pageTop: viewport?.pageTop ?? window.scrollY,
    innerHeight: window.innerHeight,
    width: window.innerWidth,
    scrollY: window.scrollY,
    scale: viewport?.scale ?? 1,
  });
  const composerFocused = () =>
    document.activeElement?.matches('.assistant-composer textarea') === true;
  const ensureAssistant = (sample: ViewportSample) => {
    const appFrame = document.querySelector<HTMLElement>('.app-frame[data-screen="assistant"]');
    if (assistant && assistant.frame !== appFrame) {
      assistant.keyboard.dispose();
      assistant = undefined;
    }
    if (appFrame && !assistant) {
      assistant = { frame: appFrame, keyboard: new AssistantKeyboard(appFrame, resting ?? sample) };
    }
    return appFrame;
  };

  const sync = () => {
    frame = 0;
    const standalone = isStandalone();
    const mobileMode = standalone ? 'standalone' : 'browser';
    if (root.dataset.mobileMode !== mobileMode) root.dataset.mobileMode = mobileMode;
    const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
    root.toggleAttribute('data-ios-standalone', iosStandalone);
    const sample = readViewport();
    const appFrame = ensureAssistant(sample);

    const editing = isEditableElement(document.activeElement);
    const assistantFocused = Boolean(appFrame && composerFocused());
    const commitNow = () => {
      if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
      sync();
    };
    const keyboardState = assistant?.keyboard.update(
      sample,
      assistantFocused,
      standalone,
      refreshViewport,
      commitNow,
    );
    if (import.meta.env.DEV)
      showKeyboardDebug(appFrame, sample, keyboardState, assistantFocused, standalone);
    if (keyboardState === 'invalid' || Math.abs(sample.scale - 1) > 0.01) return;

    if (Math.abs(sample.width - lastWidth) > 2) {
      lastWidth = sample.width;
      restingHeight = sample.height;
    }
    if (!editing && (!keyboardState || keyboardState === 'idle')) {
      resting = sample;
      restingHeight = Math.max(restingHeight, sample.height, sample.innerHeight);
    }

    const keyboardOpen = assistant
      ? keyboardState === 'keyboard'
      : editing && Math.max(sample.innerHeight, restingHeight) - sample.height > 140;
    root.toggleAttribute('data-mobile-keyboard', keyboardOpen);

    // In portrait Home Screen mode the layout can omit a status-bar-sized strip.
    // Only calibrate against the screen when it matches the whole phone window.
    const portraitPhone =
      iosStandalone &&
      /iPhone|iPod/i.test(navigator.userAgent) &&
      screen.height > screen.width &&
      Math.abs(sample.width - screen.width) <= 2;
    if (!portraitPhone) root.style.removeProperty('--standalone-auth-height');
    else if (!keyboardOpen && !editing) {
      const gap = screen.height - Math.max(sample.innerHeight, root.clientHeight);
      if (gap >= -2 && gap <= 96) {
        const height = `${screen.height}px`;
        if (root.style.getPropertyValue('--standalone-auth-height') !== height)
          root.style.setProperty('--standalone-auth-height', height);
      } else root.style.removeProperty('--standalone-auth-height');
    }

    // WebKit can report a shorter visual viewport on standalone launch. Use the
    // full layout viewport until the soft keyboard requires visual viewport sizing.
    if (standalone && !keyboardOpen) {
      root.style.removeProperty('--visible-height');
      root.style.removeProperty('--visible-top');
      return;
    }

    const height = `${sample.height}px`;
    const top = `${sample.offsetTop}px`;
    if (root.style.getPropertyValue('--visible-height') !== height)
      root.style.setProperty('--visible-height', height);
    if (root.style.getPropertyValue('--visible-top') !== top)
      root.style.setProperty('--visible-top', top);
  };
  const queue = () => {
    if (!frame) frame = requestAnimationFrame(sync);
  };
  const onViewportChange = () => {
    // Counter native focus pan as soon as WebKit reports it. Height still updates once per frame.
    const sample = readViewport();
    if (ensureAssistant(sample))
      assistant?.keyboard.syncPan(sample, composerFocused(), isStandalone());
    queue();
  };
  const onFocusIn = () => {
    ensureAssistant(readViewport());
    queue();
  };
  queueViewportUpdate = queue;

  // Establish the shell height before the first render and follow iOS toolbar & keyboard changes.
  sync();
  standaloneMode.addEventListener('change', queue);
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', queue);
  viewport?.addEventListener('resize', onViewportChange);
  viewport?.addEventListener('scroll', onViewportChange);
  window.addEventListener('scroll', onViewportChange, { passive: true });
  window.addEventListener('resize', queue);
  window.addEventListener('orientationchange', queue);
  window.addEventListener('pageshow', queue);
  document.addEventListener('focusin', onFocusIn);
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
