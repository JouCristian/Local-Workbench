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
  const [moving, setMoving] = useState(false);
  const rail = useRef<HTMLDivElement>(null);
  const cached = useRef(new Map<PairPage, ReactNode>());
  const run = useRef<{ animation: Animation; destination: number } | null>(null);
  const settling = useRef(false);
  const paused = useRef(false);

  useLayoutEffect(() => {
    cached.current.set(page, children);
  }, [page, children]);
  useLayoutEffect(() => {
    const el = rail.current!;
    if (settling.current) {
      // Slots have been rebased by this commit. Cancel the held endpoint before
      // paint, with both scenes at exactly the same screen coordinates.
      run.current?.animation.cancel();
      run.current = null;
      settling.current = false;
      el.style.transform = 'none';
    }
    if (reduced) {
      run.current?.animation.cancel();
      run.current = null;
      el.style.transform = 'none';
      setOrigin(selected);
      setMoving(false);
      return;
    }
    if (!run.current && selected === origin) return;
    // Read the one shared rail's live position before cancelling its animation.
    // A reversal starts here, never at a fresh page's entry position.
    const transform = getComputedStyle(el).transform;
    const height = el.clientHeight;
    if (!height) return;
    const y = new DOMMatrixReadOnly(transform).m42;
    const target = -(selected - origin) * height;
    const distance = Math.min(1, Math.abs(target - y) / height);
    el.style.transform = transform;
    run.current?.animation.cancel();
    const animation = el.animate(
      [{ transform }, { transform: `translateY(${-(selected - origin) * 100}%)` }],
      { duration: Math.max(120, 620 * distance), easing: appleEaseCss, fill: 'forwards' },
    );
    const current = { animation, destination: selected };
    run.current = current;
    setMoving(true);
    animation.onfinish = () => {
      if (run.current !== current) return;
      if (current.destination === origin) {
        el.style.transform = 'none';
        animation.cancel();
        run.current = null;
      } else {
        settling.current = true;
        setOrigin(current.destination);
      }
      setMoving(false);
    };
  }, [selected, origin, reduced]);

  useLayoutEffect(() => {
    const el = rail.current!;
    const route = el.closest('.page-transition');
    if (!route) return;
    const update = () => {
      if (route.getAttribute('data-present') === 'false') {
        if (run.current?.animation.playState === 'running') {
          run.current.animation.pause();
          paused.current = true;
        }
      } else if (paused.current) {
        paused.current = false;
        if (run.current?.animation.playState === 'paused') run.current.animation.play();
      }
    };
    const observer = new MutationObserver(update);
    observer.observe(route, { attributes: true, attributeFilter: ['data-present'] });
    return () => {
      observer.disconnect();
      run.current?.animation.cancel();
    };
  }, []);

  return (
    <div className="overview-settings-push" data-push-trial data-moving={moving}>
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
              style={{ top: `${(slot - origin) * 100}%` }}
            >
              {content}
            </div>
          ) : null;
        })}
      </div>
    </div>
  );
}
