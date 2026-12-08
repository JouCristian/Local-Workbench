import { Component, createRef, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { prefersReducedMotion } from './preferences';

interface ConversationFrame {
  left: number;
  top: number;
  width: number;
  height: number;
  contentTop: number;
  welcomeHeight?: number;
  welcomeGap?: string;
  orbWidth?: number;
}

interface PaneProps {
  view: string;
  overlay: HTMLDivElement | null;
  capture: (frame: ConversationFrame | null) => void;
  children: ReactNode;
}

class ConversationPane extends Component<PaneProps, object, ConversationFrame | null> {
  private readonly pane = createRef<HTMLDivElement>();

  getSnapshotBeforeUpdate(previous: PaneProps): ConversationFrame | null {
    const { view, overlay } = this.props;
    if (view === previous.view || !overlay) return null;
    const pane = this.pane.current;
    const layer = pane?.firstElementChild;
    const viewport = pane?.closest('.assistant-reading-viewport');
    if (!viewport || !layer) return null;
    const bounds = layer.getBoundingClientRect();
    const clip = viewport.getBoundingClientRect();
    const stage = overlay.getBoundingClientRect();
    const welcome = layer.querySelector('.assistant-welcome');
    return {
      left: bounds.left - stage.left,
      top: clip.top - stage.top,
      width: bounds.width,
      height: clip.height,
      contentTop: bounds.top - clip.top,
      welcomeHeight: welcome?.getBoundingClientRect().height,
      welcomeGap: welcome ? getComputedStyle(welcome).rowGap : undefined,
      orbWidth: welcome?.querySelector('.assistant-orb-welcome')?.getBoundingClientRect().width,
    };
  }

  componentDidUpdate(previous: PaneProps, _state: object, snapshot: ConversationFrame | null) {
    if (previous.view !== this.props.view) this.props.capture(snapshot);
  }

  render() {
    return (
      <div className="content-fade assistant-pane" ref={this.pane}>
        {this.props.children}
      </div>
    );
  }
}

export function AssistantConversation({
  view,
  overlay,
  children,
}: {
  view: string;
  overlay: HTMLDivElement | null;
  children: ReactNode;
}) {
  const committed = useRef({ view, children });
  const [state, setState] = useState({
    view,
    previous: null as { view: string; children: ReactNode } | null,
  });
  if (state.view !== view) setState({ view, previous: committed.current });

  const incoming = useRef<HTMLDivElement>(null);
  const outgoing = useRef<HTMLDivElement>(null);
  const running = useRef<Animation[]>([]);
  const frozen = useRef<ConversationFrame | null>(null);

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
    if (!state.previous || !next) return;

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
    const animations: Animation[] = [];
    const frame = frozen.current;
    if (previous && frame) {
      Object.assign(previous.style, {
        left: `${frame.left}px`,
        top: `${frame.top}px`,
        width: `${frame.width}px`,
        height: `${frame.height}px`,
        visibility: 'visible',
      });
      previous.style.setProperty('--assistant-outgoing-scroll', `${frame.contentTop}px`);
      if (frame.welcomeHeight !== undefined) {
        previous.style.setProperty('--assistant-outgoing-welcome', `${frame.welcomeHeight}px`);
        previous.style.setProperty('--assistant-outgoing-gap', frame.welcomeGap ?? '');
        previous.style.setProperty('--assistant-outgoing-orb', `${frame.orbWidth ?? 0}px`);
      }
      animations.push(
        previous.animate(
          [
            { ...previousPaint, transform: 'translate3d(0, 0, 0) scale(1)' },
            { ...fog, transform: 'translate3d(0, 24px, 0) scale(0.96)' },
          ],
          {
            duration: 760,
            easing,
            fill: 'forwards',
            id: 'assistant-fog-exit',
          },
        ),
      );
    }
    if (view === 'welcome') {
      next
        .querySelectorAll<HTMLElement>('.assistant-welcome-labels > *, .assistant-suggestions')
        .forEach((element, index) => {
          animations.push(
            element.animate([fog, clear], {
              duration: 760,
              easing,
              delay: 180 + index * 90,
              fill: 'backwards',
              id: 'assistant-fog-welcome',
            }),
          );
        });
    } else {
      animations.push(
        next.animate([fog, clear], {
          duration: 760,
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
    <ConversationPane
      view={view}
      overlay={overlay}
      capture={(frame) => {
        frozen.current = frame;
      }}
    >
      <div key={view} className="content-fade-layer" ref={incoming}>
        {children}
      </div>
      {state.previous &&
        overlay &&
        createPortal(
          <div
            key={state.previous.view}
            className="assistant-departing"
            ref={outgoing}
            aria-hidden="true"
            inert
          >
            <div className="assistant-departing-content">{state.previous.children}</div>
          </div>,
          overlay,
        )}
    </ConversationPane>
  );
}
