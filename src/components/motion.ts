import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';

const systemMotion = matchMedia('(prefers-reduced-motion: reduce)');
const motionKey = 'workbench:reduce-motion';
const motionChange = 'workbench:motion-change';
export const getReducedMotionSetting = () => localStorage.getItem(motionKey) === 'true';
function syncMotionSetting() {
  document.documentElement.toggleAttribute('data-reduce-motion', getReducedMotionSetting());
}
syncMotionSetting();
export function setReducedMotionSetting(value: boolean) {
  localStorage.setItem(motionKey, String(value));
  syncMotionSetting();
  window.dispatchEvent(new Event(motionChange));
}
window.addEventListener('storage', (event) => {
  if (event.key !== motionKey && event.key !== null) return;
  syncMotionSetting();
  window.dispatchEvent(new Event(motionChange));
});
function subscribe(listener: () => void) {
  systemMotion.addEventListener('change', listener);
  window.addEventListener(motionChange, listener);
  return () => {
    systemMotion.removeEventListener('change', listener);
    window.removeEventListener(motionChange, listener);
  };
}
export function motionPreference() {
  return systemMotion.matches ? 'system' : getReducedMotionSetting() ? 'fade' : 'full';
}
export const useMotionMode = () => useSyncExternalStore(subscribe, motionPreference);
export const useMotionPreference = () => useMotionMode() !== 'full';
export const useSystemReducedMotion = () =>
  useSyncExternalStore(subscribe, () => systemMotion.matches);
export const useReducedMotionSetting = () =>
  useSyncExternalStore(subscribe, getReducedMotionSetting);
export const quickFadeMs = 120;

// SWUST-OC easing, adapted to short desktop interactions.
export const appleEase = [0.22, 1, 0.36, 1] as const;
export const appleEaseCss = 'cubic-bezier(.22,1,.36,1)';
export const accountEntranceMs = 760;
export const contentEntrance = {
  hidden: { opacity: 0.65 },
  visible: { opacity: 1, transition: { duration: 0.56, ease: appleEase } },
};
export const staticEntrance = {
  hidden: { opacity: 1 },
  visible: { opacity: 1, transition: { duration: 0 } },
};
export function useContentEntrance() {
  return useMotionPreference() ? staticEntrance : contentEntrance;
}

/** Decorative rendering yields to the route's existing 760ms transition. */
export function useRouteTransition(key: string) {
  const previous = useRef(key);
  const [moving, setMoving] = useState(false);
  useLayoutEffect(() => {
    if (previous.current === key) return;
    previous.current = key;
    setMoving(true);
    const timer = window.setTimeout(() => setMoving(false), 800);
    return () => clearTimeout(timer);
  }, [key]);
  return moving;
}
