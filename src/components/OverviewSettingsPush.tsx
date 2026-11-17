import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { appleEaseCss, useMotionPreference } from './motion';

const pages = ['dashboard', 'settings'] as const;
type PairPage = (typeof pages)[number];

/** Only this pair shares a viewport; all other routes keep their existing recipe. */
export function OverviewSettingsTrial({ page, children }: { page: string; children: ReactNode }) {
  return page === 'dashboard' || page === 'settings' ? (
    <PushPair page={page}>{children}</PushPair>
  ) : (
    <>{children}</>
  );
}

function PushPair({ page, children }: { page: PairPage; children: ReactNode }) {
  const reduced = useMotionPreference();
  const selected = pages.indexOf(page);
  const [origin, setOrigin] = useState(selected);
  const [front, setFront] = useState(selected);
  const [moving, setMoving] = useState(false);
  const rail = useRef<HTMLDivElement>(null);
  const cached = useRef(new Map<PairPage, ReactNode>());
  const run = useRef<{
    scenes: { el: HTMLElement; animation: Animation }[];
    destination: number;
    handoff: boolean;
  } | null>(null);
  const settling = useRef(false);
  const paused = useRef(false);

  useLayoutEffect(() => {
    cached.current.set(page, children);
  }, [page, children]);
  useLayoutEffect(() => {
    const container = rail.current!;
    const release = () => {
      run.current?.scenes.forEach(({ el, animation }) => {
        animation.cancel();
        el.style.transform = 'none';
      });
      run.current = null;
    };
    if (settling.current) {
      // Rebase both scenes before paint, then release their held endpoints.
      release();
      settling.current = false;
    }
    if (reduced) {
      release();
      setOrigin(selected);
      setFront(selected);
      setMoving(false);
      return;
    }
    if (!run.current && selected === origin) return;
    if (run.current && (run.current.destination === selected || run.current.handoff)) return;
    if (!run.current && front !== selected) {
      // Change stacking only at rest: the newly incoming page can be positioned
      // below the viewport before paint. Interrupted requests hand off upward.
      setFront(selected);
      return;
    }
    // The incoming foreground defines shared progress for both planes.
    const height = container.clientHeight;
    if (!height) return;
    const scenes = Array.from(container.children) as HTMLElement[];
    const positions = scenes.map((el) => ({ el, transform: getComputedStyle(el).transform }));
    const foreground = positions.find(({ el }) => el.dataset.pushPage === pages[front])!;
    const y = new DOMMatrixReadOnly(foreground.transform).m42;
    const target = -height;
    const distance = Math.min(1, Math.abs(target - y) / height);
    // Keep only the latest requested page. Finish this cover quickly before
    // starting the next one, rather than reversing or swapping overlapping planes.
    const handoff = !!run.current;
    const duration = handoff ? Math.max(60, Math.min(140, 680 * distance)) : 680;
    positions.forEach(({ el, transform }) => (el.style.transform = transform));
    run.current?.scenes.forEach(({ animation }) => animation.cancel());
    const animated = positions.map(({ el, transform }) => ({
      el,
      animation: el.animate(
        [
          { transform },
          {
            transform: `translateY(${el.dataset.pushPage === pages[front] ? -100 : -15}%)`,
          },
        ],
        { duration, easing: appleEaseCss, fill: 'forwards' },
      ),
    }));
    // One timeline, duration and easing keep the two compositor animations in
    // lockstep without a per-frame React update or animated inherited variable.
    const startTime = document.timeline.currentTime;
    if (typeof startTime === 'number')
      animated.forEach(({ animation }) => (animation.startTime = startTime));
    const current = { scenes: animated, destination: front, handoff };
    run.current = current;
    setMoving(true);
    animated.find(({ el }) => el.dataset.pushPage === pages[front])!.animation.onfinish = () => {
      if (run.current !== current) return;
      settling.current = true;
      setOrigin(current.destination);
      setMoving(false);
    };
  }, [selected, origin, front, reduced]);

  useLayoutEffect(() => {
    const el = rail.current!;
    const route = el.closest('.page-transition');
    if (!route) return;
    const update = () => {
      if (route.getAttribute('data-present') === 'false') {
        if (run.current?.scenes.some(({ animation }) => animation.playState === 'running')) {
          run.current.scenes.forEach(({ animation }) => animation.pause());
          paused.current = true;
        }
      } else if (paused.current) {
        paused.current = false;
        const animations = run.current?.scenes.map(({ animation }) => animation) ?? [];
        animations.forEach((animation) => animation.play());
        const time = document.timeline.currentTime;
        const elapsed = animations[0]?.currentTime;
        if (typeof time === 'number' && typeof elapsed === 'number')
          animations.forEach((animation) => (animation.startTime = time - elapsed));
      }
    };
    const observer = new MutationObserver(update);
    observer.observe(route, { attributes: true, attributeFilter: ['data-present'] });
    return () => {
      observer.disconnect();
      run.current?.scenes.forEach(({ animation }) => animation.cancel());
    };
  }, []);

  return (
    <div
      className="overview-settings-push"
      data-push-trial
      data-moving={moving}
      data-cover-front={pages[front]}
    >
      <div className="overview-settings-rail" ref={rail}>
        {pages.map((key, slot) => {
          const content = key === page ? children : cached.current.get(key);
          return content ? (
            <div
              key={key}
              className="overview-settings-scene"
              data-push-page={key}
              data-present={key === page}
              aria-hidden={key !== page || undefined}
              inert={key !== page}
              style={{
                top: `${slot === front ? (origin === front ? 0 : 100) : origin === front ? -15 : 0}%`,
                zIndex: slot === front ? 2 : 1,
              }}
            >
              {content}
            </div>
          ) : null;
        })}
      </div>
    </div>
  );
}
