import { useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { ColorScheme } from '../domain/preferences';
import { useMotionMode } from '../components/motion';

export function useColorScheme(target: ColorScheme, ready: boolean): ColorScheme {
  const motionMode = useMotionMode();
  const [scheme, setScheme] = useState(target);
  const hydrated = useRef(false);

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = scheme;
  }, [scheme]);

  useLayoutEffect(() => {
    if (!hydrated.current) {
      hydrated.current = ready;
      setScheme(target);
      return;
    }
    if (document.documentElement.dataset.theme === target) return;
    if (
      !document.startViewTransition ||
      !CSS.supports('selector(:active-view-transition-type(color-scheme))') ||
      motionMode === 'system'
    ) {
      setScheme(target);
      return;
    }

    let cancelled = false;
    const transition = document.startViewTransition({
      types: ['color-scheme'],
      update: () => {
        // Capture the new CSS, logo, and canvas palette in the same frame.
        if (!cancelled) flushSync(() => setScheme(target));
      },
    });
    return () => {
      cancelled = true;
      transition.skipTransition();
    };
  }, [ready, target, motionMode]);

  return scheme;
}
