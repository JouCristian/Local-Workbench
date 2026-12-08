import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { prefersReducedMotion } from './preferences';

/** The outgoing viewport is frozen independently from the incoming conversation's scroll. */
export function AssistantConversation({ view, children }: { view: string; children: ReactNode }) {
  const committed = useRef({ view, children });
  const [state, setState] = useState({
    view,
    previous: null as { view: string; children: ReactNode } | null,
  });
  if (state.view !== view) setState({ view, previous: committed.current });

  const incoming = useRef<HTMLDivElement>(null);
  const outgoing = useRef<HTMLDivElement>(null);
  const running = useRef<Animation[]>([]);

  useLayoutEffect(() => {
    committed.current = { view, children };
  });
  useLayoutEffect(() => {
    const previous = outgoing.current;
    const next = incoming.current;
    const entryProgress = running.current
      .find(({ id }) => id === 'assistant-fog-enter')
      ?.effect?.getComputedTiming().progress;
    running.current.forEach((animation) => animation.cancel());
    running.current = [];
    if (!state.previous || !previous || !next) return;

    const media = matchMedia('(prefers-reduced-motion: reduce)');
    let valid = true;
    const settle = () => {
      if (valid) setState((current) => ({ ...current, previous: null }));
    };
    if (prefersReducedMotion() || document.documentElement.dataset.pageTransition === 'off') {
      settle();
      return;
    }

    const easing = getComputedStyle(next).getPropertyValue('--ease-ios-decel').trim();
    const clear = { opacity: 1, filter: 'blur(0px)' };
    const fog = { opacity: 0, filter: 'blur(6px)' };
    const previousPaint =
      typeof entryProgress === 'number'
        ? { opacity: entryProgress, filter: `blur(${(1 - entryProgress) * 6}px)` }
        : clear;
    const animations = [
      previous.animate([previousPaint, fog], {
        duration: 540,
        easing,
        fill: 'forwards',
        id: 'assistant-fog-exit',
      }),
    ];
    if (view === 'welcome') {
      next
        .querySelectorAll<HTMLElement>('.assistant-welcome-labels > *, .assistant-suggestions')
        .forEach((element, index) => {
          animations.push(
            element.animate([fog, clear], {
              duration: 650,
              easing,
              delay: 140 + index * 75,
              fill: 'backwards',
              id: 'assistant-fog-welcome',
            }),
          );
        });
    } else {
      animations.push(
        next.animate([fog, clear], {
          duration: 540,
          easing,
          fill: 'backwards',
          id: 'assistant-fog-enter',
        }),
      );
    }
    running.current = animations;
    void Promise.all(animations.map((animation) => animation.finished)).then(settle, () => {});
    const reduce = () => {
      if (!media.matches) return;
      animations.forEach((animation) => animation.cancel());
      settle();
    };
    media.addEventListener('change', reduce);
    return () => {
      valid = false;
      media.removeEventListener('change', reduce);
    };
  }, [state.previous, view]);

  useLayoutEffect(() => () => running.current.forEach((animation) => animation.cancel()), []);

  return (
    <div className="content-fade assistant-pane">
      {state.previous && (
        <div
          className="content-fade-layer assistant-departing"
          ref={outgoing}
          aria-hidden="true"
          inert
        >
          <div className="assistant-departing-content">{state.previous.children}</div>
        </div>
      )}
      <div key={view} className="content-fade-layer" ref={incoming}>
        {children}
      </div>
    </div>
  );
}
