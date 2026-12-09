import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { prefersReducedMotion } from './preferences';

export function FogSwap({
  view,
  children,
  inline = false,
  compact = false,
  onSettled,
}: {
  view: string;
  children: ReactNode;
  inline?: boolean;
  compact?: boolean;
  onSettled?: () => void;
}) {
  const committed = useRef({ view, children });
  const [state, setState] = useState({ view, previous: null as typeof committed.current | null });
  if (state.view !== view) setState({ view, previous: committed.current });
  useLayoutEffect(() => {
    committed.current = { view, children };
  });
  const enter = useRef<HTMLElement | null>(null);
  const leave = useRef<HTMLElement | null>(null);
  const latestSettled = useRef(onSettled);
  useLayoutEffect(() => {
    latestSettled.current = onSettled;
  });
  useLayoutEffect(() => {
    if (!state.previous || !enter.current || !leave.current) return;
    const settle = () => {
      setState((value) => ({ ...value, previous: null }));
      latestSettled.current?.();
    };
    if (prefersReducedMotion() || document.documentElement.dataset.pageTransition === 'off') {
      settle();
      return;
    }
    const easing = getComputedStyle(enter.current).getPropertyValue('--ease-ios-in-out').trim();
    const exitDuration = compact ? 180 : 650;
    const rest = { opacity: 1, transform: 'scale(1)', filter: 'blur(0)' };
    const old = leave.current.animate(
      [rest, { opacity: 0, transform: 'scale(.94)', filter: 'blur(7px)' }],
      { duration: exitDuration, easing, fill: 'both', id: 'fog-swap-exit' },
    );
    const next = enter.current.animate(
      [{ opacity: 0, transform: 'scale(.95)', filter: 'blur(3px)' }, rest],
      {
        delay: exitDuration,
        duration: compact ? 320 : 460,
        easing,
        fill: 'both',
        id: 'fog-swap-enter',
      },
    );
    let current = true;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)');
    const onMotion = () => {
      if (reduce.matches && current) settle();
    };
    reduce.addEventListener('change', onMotion);
    void next.finished.then(
      () => {
        if (current) settle();
      },
      () => {},
    );
    return () => {
      current = false;
      reduce.removeEventListener('change', onMotion);
      old.cancel();
      next.cancel();
    };
  }, [state.previous, compact]);
  const Tag = inline ? 'span' : 'div';
  return (
    <Tag className="fog-swap">
      {state.previous && (
        <Tag
          key={state.previous.view}
          className="fog-swap-previous"
          ref={(node) => {
            leave.current = node;
          }}
          aria-hidden="true"
          inert
        >
          {state.previous.children}
        </Tag>
      )}
      <Tag
        key={view}
        className="fog-swap-current"
        ref={(node) => {
          enter.current = node;
        }}
      >
        {children}
      </Tag>
    </Tag>
  );
}
