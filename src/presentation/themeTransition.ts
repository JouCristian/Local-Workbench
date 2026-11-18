import { useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { ColorScheme } from '../domain/preferences';

export function useColorScheme(target: ColorScheme, ready: boolean): ColorScheme {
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
      matchMedia('(prefers-reduced-motion: reduce)').matches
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
  }, [ready, target]);

  return scheme;
}
