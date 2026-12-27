import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { StatusBar, Style } from '@capacitor/status-bar';
import { isIosDevice } from './IosPickers';

export function isNativeCapacitor(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

/** True inside the installed Android APK or when simulating installed native mode (?native=1). */
export function isNativeAndroidApp(): boolean {
  if (isNativeCapacitor()) return true;
  if (typeof location !== 'undefined') {
    return new URLSearchParams(location.search).get('native') === '1';
  }
  return false;
}

const ROOT_HASHES = new Set(['', '#', '#/', '#/workbench', '#/schedule', '#/assistant', '#/growth', '#/me']);

function syncStatusBar() {
  if (!isNativeCapacitor()) return;
  const theme = document.documentElement.dataset.theme;
  const isDark =
    theme === 'dark' ||
    (theme !== 'light' && window.matchMedia?.('(prefers-color-scheme: dark)').matches);
  void StatusBar.setStyle({ style: isDark ? Style.Dark : Style.Light }).catch(() => {});
  void StatusBar.setBackgroundColor({ color: isDark ? '#000000' : '#f2f2f7' }).catch(() => {});
}

export function initAndroidBridge(): void {
  if (typeof document === 'undefined') return;
  if (!isIosDevice()) {
    document.documentElement.dataset.platform = 'android';
  }
  if (!isNativeCapacitor()) return;

  syncStatusBar();
  const observer = new MutationObserver(() => syncStatusBar());
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme', 'class'],
  });

  void CapApp.addListener('backButton', ({ canGoBack }) => {
    // 1. Give open iOS-style Pickers / MobileSheets first chance to close gracefully.
    const evt = new CustomEvent('wb-android-back', { cancelable: true });
    window.dispatchEvent(evt);
    if (evt.defaultPrevented) return;

    // 2. Navigate back from sub-screens before minimizing the app.
    const currentHash = (location.hash || '').split('?')[0];
    if (!ROOT_HASHES.has(currentHash) && canGoBack) {
      history.back();
      return;
    }

    // 3. On root tabs, minimize cleanly (standard Android UX).
    void CapApp.minimizeApp().catch(() => {});
  }).catch(() => {});
}
