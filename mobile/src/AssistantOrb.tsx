import { createPortal } from 'react-dom';
import { createContext, useContext, type ReactNode } from 'react';
import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { prefersReducedMotion } from './preferences';

const Strands = lazy(() => import('../../src/vendor/strands/Strands'));
const size = 184;
const travelMs = 960;
const spectrum = ['#f76a8c', '#f2a05d', '#eed686', '#73cfa4', '#69d5e4', '#739ff3', '#bb91ea'];

export function AssistantOrb({
  active,
  covered,
  threadOpen,
  phase,
  compactAnchor,
  reading,
}: {
  active: boolean;
  covered: boolean;
  threadOpen: boolean;
  phase: 'idle' | 'waiting' | 'output';
  compactAnchor: RefObject<HTMLDivElement | null>;
  reading: RefObject<HTMLDivElement | null>;
}) {
  const host = useRef<HTMLDivElement>(null);
  const previousMode = useRef<boolean>(null);
  const destination = useRef('');
  const flight = useRef<Animation>(null);
  const labelMotion = useRef<{ node: HTMLElement; top: number; animation?: Animation }>(null);
  const { surface, display, appearance, ready } = useContext(OrbContext)!;
  useLayoutEffect(() => {
    const node = host.current!;
    node.appendChild(surface);
    return () => {
      if (node.contains(surface)) document.body.appendChild(surface);
    };
  }, [surface]);
  useLayoutEffect(() => {
    display({ phase, paused: !active || covered });
    return () => display({ phase: 'idle', paused: true });
  }, [phase, active, covered, display]);
  useLayoutEffect(() => {
    const element = host.current;
    const layout = element?.parentElement;
    const area = reading.current;
    if (!element || !layout || !area) return;
    const anchor = threadOpen
      ? compactAnchor.current
      : area.querySelector<HTMLElement>('.content-fade-layer:not([inert]) .assistant-orb-welcome');
    if (!anchor) return;
    const labels = threadOpen
      ? null
      : anchor.parentElement?.querySelector<HTMLElement>('.assistant-welcome-labels');
    const frame = layout.closest<HTMLElement>('.app-frame');

    function layoutPosition(node: HTMLElement) {
      let left = 0;
      let top = 0;
      for (let item: HTMLElement | null = node; item && item !== layout; ) {
        left += item.offsetLeft;
        top += item.offsetTop;
        item = item.offsetParent as HTMLElement | null;
      }
      return { left, top };
    }

    function place() {
      if (!element || !layout || !anchor || !area) return;
      // Offset geometry stays in the stage coordinate space during route and keyboard transforms.
      const width = anchor.offsetWidth;
      const height = anchor.offsetHeight;
      if (!width || !height) return;
      const position = layoutPosition(anchor);
      const left = position.left + (width - size) / 2;
      const top = position.top + (height - size) / 2 - (threadOpen ? 0 : area.scrollTop);
      const transform = `translate3d(${left}px, ${top}px, 0px) scale(${width / size})`;
      const switched = previousMode.current !== null && previousMode.current !== threadOpen;
      const placed = previousMode.current !== null;
      previousMode.current = threadOpen;
      const moving = flight.current;
      const remaining =
        moving?.playState === 'running'
          ? Number(moving.effect?.getTiming().duration) - Number(moving.currentTime)
          : 0;
      const typing =
        !switched &&
        !threadOpen &&
        Boolean(
          frame?.querySelector('.assistant-page[data-assistant-typed]') ||
            frame?.hasAttribute('data-assistant-resizing'),
        );
      const batchDuration = Number(frame?.style.getPropertyValue('--assistant-welcome-duration'));
      const duration =
        !active || appearance.reduced || !placed
          ? 0
          : switched
            ? travelMs
            : typing
              ? Math.max(batchDuration || 0, remaining ? Math.max(180, remaining) : 480)
              : remaining;
      const easing = typing
        ? 'cubic-bezier(0.32, 0.14, 0.28, 1)'
        : getComputedStyle(layout).getPropertyValue('--ease-ios-decel').trim();

      if (destination.current !== transform || appearance.reduced) {
        destination.current = transform;
        const from = duration > 16 ? getComputedStyle(element).transform : null;
        moving?.cancel();
        flight.current = null;
        element.style.transform = transform;
        element.style.visibility = 'visible';
        if (from && from !== transform) {
          flight.current = element.animate([{ transform: from }, { transform }], {
            duration,
            easing,
          });
        }
      }
      const last = labelMotion.current;
      if (!labels || last?.node !== labels) {
        last?.animation?.cancel();
        labelMotion.current = labels ? { node: labels, top: layoutPosition(labels).top } : null;
      } else {
        const nextTop = layoutPosition(labels).top;
        if (nextTop === last.top && !appearance.reduced) return;
        const offset =
          typing && duration > 16
            ? last.top -
              nextTop +
              new DOMMatrixReadOnly(
                getComputedStyle(labels).transform === 'none'
                  ? undefined
                  : getComputedStyle(labels).transform,
              ).m42
            : 0;
        last.animation?.cancel();
        last.top = nextTop;
        last.animation = offset
          ? labels.animate([{ transform: `translateY(${offset}px)` }, { transform: 'none' }], {
              duration,
              easing,
            })
          : undefined;
      }
    }

    place();
    const observer = new ResizeObserver(place);
    observer.observe(layout);
    observer.observe(area);
    observer.observe(anchor);
    if (anchor.parentElement) observer.observe(anchor.parentElement);
    const welcome = anchor.closest('.assistant-welcome');
    if (welcome) observer.observe(welcome);
    if (!threadOpen) area.addEventListener('scroll', place, { passive: true });
    return () => {
      observer.disconnect();
      area.removeEventListener('scroll', place);
    };
  }, [active, appearance.reduced, compactAnchor, reading, threadOpen]);

  useLayoutEffect(
    () => () => {
      flight.current?.cancel();
      labelMotion.current?.animation?.cancel();
    },
    [],
  );

  return (
    <div
      className="assistant-orb"
      ref={host}
      style={{ width: size, height: size }}
      aria-hidden="true"
      data-phase={phase}
      data-visible={ready !== null || appearance.reduced || undefined}
      data-static={ready === false || appearance.reduced || undefined}
    >
      <div className="assistant-orb-fallback" />
    </div>
  );
}

function readAppearance() {
  const root = document.documentElement;
  return {
    reduced: prefersReducedMotion() || root.dataset.pageTransition === 'off',
    light: root.dataset.theme === 'light',
    colors: [getComputedStyle(root).getPropertyValue('--accent').trim()],
  };
}

type OrbMode = { phase: 'idle' | 'waiting' | 'output'; paused: boolean };
const OrbContext = createContext<{
  surface: HTMLDivElement;
  display: (mode: OrbMode) => void;
  ready: boolean | null;
  appearance: ReturnType<typeof readAppearance>;
} | null>(null);
export function OrbProvider({ children }: { children: ReactNode }) {
  const [surface] = useState(() => {
    const node = document.createElement('div');
    node.className = 'orb-surface';
    return node;
  });
  const [{ phase, paused }, display] = useState<OrbMode>({ phase: 'idle', paused: true });
  const busy = phase !== 'idle';
  const [ready, setReady] = useState<boolean | null>(null);
  const [appearance, setAppearance] = useState(() => readAppearance());

  useEffect(() => {
    const root = document.documentElement;
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const refresh = () => setAppearance(readAppearance());
    const observer = new MutationObserver(refresh);
    observer.observe(root, {
      attributes: true,
      attributeFilter: ['data-accent', 'data-theme', 'data-reduced-motion', 'data-page-transition'],
    });
    motion.addEventListener('change', refresh);
    refresh();
    return () => {
      motion.removeEventListener('change', refresh);
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!surface.parentNode) document.body.appendChild(surface);
    return () => surface.remove();
  }, [surface]);
  return (
    <OrbContext.Provider value={{ surface, display, ready, appearance }}>
      {children}
      {!appearance.reduced &&
        createPortal(
          <Suspense fallback={null}>
            <Strands
              className="assistant-orb-shader"
              colors={busy ? spectrum : appearance.colors}
              mode={phase === 'waiting' ? 'thinking' : busy ? 'output' : 'idle'}
              paused={paused || appearance.reduced}
              reducedMotion={appearance.reduced}
              speed={busy ? 0.65 : 0.38}
              energy={busy ? 0.46 : 0.26}
              waviness={busy ? 2.4 : 1.2}
              lightMode={appearance.light}
              interactive={false}
              clickPulse={false}
              intro={false}
              maxDevicePixelRatio={1}
              maxFps={30}
              saturation={busy ? 1.2 : 0.85}
              intensity={busy ? 1.4 : 1.1}
              contrast={busy ? 1.14 : 1}
              listening={phase === 'output'}
              onRenderReady={setReady}
            />
          </Suspense>,
          surface,
        )}
    </OrbContext.Provider>
  );
}
