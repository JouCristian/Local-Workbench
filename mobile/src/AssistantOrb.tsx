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
const travelMs = 760;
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
  const [ready, setReady] = useState(false);
  const [appearance, setAppearance] = useState(() => readAppearance());
  const [mounted, setMounted] = useState(false);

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
    if (!active || appearance.reduced || mounted) return;
    const timer = window.setTimeout(() => setMounted(true), 0);
    return () => clearTimeout(timer);
  }, [active, appearance.reduced, mounted]);

  useLayoutEffect(() => {
    const element = host.current;
    const layout = element?.parentElement;
    const area = reading.current;
    if (!element || !layout || !area) return;
    const anchor = threadOpen
      ? compactAnchor.current
      : area.querySelector<HTMLElement>('.content-fade-layer:not([inert]) .assistant-orb-welcome');
    if (!anchor) return;
    let frame = 0;

    function place() {
      if (!element || !layout || !anchor || !area) return;
      // Offset geometry stays in the stage coordinate space during route and keyboard transforms.
      const width = anchor.offsetWidth;
      const height = anchor.offsetHeight;
      if (!width || !height) return;
      let left = (width - size) / 2;
      let top = (height - size) / 2 - (threadOpen ? 0 : area.scrollTop);
      for (let node: HTMLElement | null = anchor; node && node !== layout; ) {
        left += node.offsetLeft;
        top += node.offsetTop;
        node = node.offsetParent as HTMLElement | null;
      }
      const transform = `translate3d(${left}px, ${top}px, 0) scale(${width / size})`;
      const switched = previousMode.current !== null && previousMode.current !== threadOpen;
      previousMode.current = threadOpen;
      if (destination.current === transform && !appearance.reduced) return;
      destination.current = transform;
      const moving = flight.current;
      const remaining =
        moving?.playState === 'running'
          ? Number(moving.effect?.getTiming().duration) - Number(moving.currentTime)
          : 0;
      const duration = !active || appearance.reduced ? 0 : switched ? travelMs : remaining;
      const from = duration > 0 ? getComputedStyle(element).transform : undefined;

      moving?.cancel();
      flight.current = null;
      element.style.transform = transform;
      element.style.visibility = 'visible';
      if (from && duration > 16) {
        flight.current = element.animate([{ transform: from }, { transform }], {
          duration,
          easing: getComputedStyle(layout).getPropertyValue('--ease-ios-decel').trim(),
        });
      }
    }

    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        place();
      });
    };
    place();
    const observer = new ResizeObserver(schedule);
    observer.observe(layout);
    observer.observe(area);
    observer.observe(anchor);
    if (anchor.parentElement) observer.observe(anchor.parentElement);
    if (!threadOpen) area.addEventListener('scroll', schedule, { passive: true });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      area.removeEventListener('scroll', schedule);
    };
  }, [active, appearance.reduced, compactAnchor, reading, threadOpen]);

  useLayoutEffect(() => () => flight.current?.cancel(), []);

  const busy = phase !== 'idle';
  return (
    <div
      className="assistant-orb"
      ref={host}
      style={{ width: size, height: size }}
      aria-hidden="true"
      data-phase={phase}
      data-static={!ready || appearance.reduced || undefined}
    >
      <div className="assistant-orb-fallback" />
      {mounted && (
        <Suspense fallback={null}>
          <Strands
            className="assistant-orb-shader"
            colors={busy ? spectrum : appearance.colors}
            mode={phase === 'waiting' ? 'thinking' : busy ? 'output' : 'idle'}
            paused={!active || covered || appearance.reduced}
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
        </Suspense>
      )}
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
