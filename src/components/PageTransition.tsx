import { motion } from 'motion/react';
import {
  createContext,
  useContext,
  useEffect,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { appleEase, quickFadeMs, useMotionMode, useMotionPreference } from './motion';
import { scheduleTasksTransition as preset } from '../presentation/routeTransitions';
import type { MotionIntent } from '../presentation/navigation';

type TransitionRun = {
  direction: number;
  sequence: number;
  axis: MotionIntent['axis'];
  preserveScale?: boolean;
  enterOpacity?: number;
};
const TransitionContext = createContext<TransitionRun>({ direction: 1, sequence: 0, axis: 'x' });
function Pane({
  viewKey,
  page,
  children,
  measure,
  present,
  finish,
}: {
  viewKey: string;
  page?: string;
  children: ReactNode;
  measure?: (height: number) => void;
  present: boolean;
  finish: (sequence: number) => void;
}) {
  const mode = useMotionMode();
  const reduced = mode !== 'full';
  const run = useContext(TransitionContext);
  const calendarLevel = run.axis === 'depth';
  const enterY = run.axis === 'y' ? preset.enterOffsetPx : calendarLevel ? 24 : 0;
  const exitY = run.axis === 'y' ? preset.exitOffsetPx : calendarLevel ? 16 : 0;
  const keepSize = calendarLevel || run.preserveScale;
  const clipPath = reduced || page || keepSize ? 'none' : 'inset(0% 0% 0% 0% round 0px)';
  const fade = {
    duration: mode === 'fade' ? quickFadeMs / 1000 : 0,
    ease: appleEase,
    x: { duration: 0 },
    y: { duration: 0 },
    scale: { duration: 0 },
    clipPath: { duration: 0 },
  };
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (page && ref.current)
      ref.current.dataset.motionState = reduced || run.sequence === 0 ? 'settled' : 'moving';
  }, [page, present, reduced, run.sequence]);
  useEffect(() => {
    if (!present && mode === 'system') finish(run.sequence);
  }, [present, mode, finish, run.sequence]);
  useLayoutEffect(() => {
    if (!measure || !present || !ref.current) return;
    const el = ref.current,
      update = (entries?: ResizeObserverEntry[]) => {
        // Border-box sizes stay in layout coordinates, including fractional CSS
        // pixels. Bounding rectangles include the outer route's animated scale.
        const height =
          entries?.[0]?.borderBoxSize?.[0]?.blockSize ?? parseFloat(getComputedStyle(el).height);
        if (Number.isFinite(height)) measure(height);
      };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [present, measure]);
  return (
    <motion.div
      ref={ref}
      className={page ? 'page-transition view-switch-pane' : 'view-switch-pane'}
      data-page={page}
      data-view={viewKey}
      data-present={present}
      data-axis={run.axis}
      data-direction={run.direction}
      inert={!present}
      aria-hidden={!present || undefined}
      onAnimationComplete={() => {
        // All switches clear old content when its exit actually completes.
        // A cancelled exit must not remove a page reused by rapid navigation.
        const el = ref.current;
        if (!el) return;
        const opacity = getComputedStyle(el).opacity;
        if (present && opacity === '1') el.dataset.motionState = 'settled';
        if (!present && opacity === '0') {
          el.dataset.motionState = 'settled';
          finish(run.sequence);
        }
      }}
      initial={
        mode === 'system' || run.sequence === 0
          ? false
          : reduced
            ? { opacity: run.enterOpacity ?? 0 }
            : {
                x: run.axis === 'x' ? run.direction * preset.enterOffsetPx : 0,
                y: run.direction * enterY,
                scale: keepSize ? 1 : preset.enterScale,
                clipPath,
                opacity: run.enterOpacity ?? 0,
              }
      }
      animate={
        present
          ? {
              x: 0,
              y: 0,
              scale: 1,
              opacity: 1,
              clipPath,
              transition: reduced
                ? fade
                : {
                    duration: preset.enterMs / 1000,
                    ease: preset.ease,
                  },
            }
          : {
              x: !reduced && run.axis === 'x' ? -run.direction * preset.exitOffsetPx : 0,
              y: reduced ? 0 : -run.direction * exitY,
              scale: reduced || keepSize ? 1 : preset.exitScale,
              clipPath,
              opacity: 0,
              transition: reduced
                ? fade
                : {
                    duration: preset.exitMs / 1000,
                    ease: preset.ease,
                  },
            }
      }
      style={{
        position: present ? 'relative' : 'absolute',
        top: 0,
        left: 0,
        width: '100%',
        zIndex: present ? 2 : 1,
        pointerEvents: present ? 'auto' : 'none',
        transformOrigin: '50% 0',
      }}
    >
      {children}
    </motion.div>
  );
}

/** SWUST page recipe: incoming starts immediately; obsolete outgoing panes are cancelled. */
export function ViewSwitch({
  viewKey,
  order = 0,
  axis = 'x',
  direction,
  page,
  children,
  className = '',
  layout = 'content',
  preserveScale = false,
}: {
  viewKey: string;
  order?: number;
  axis?: MotionIntent['axis'];
  direction?: 1 | -1;
  page?: string;
  children: ReactNode;
  className?: string;
  preserveScale?: boolean;
  /** The workspace owns viewport height; content sections animate measured height. */
  layout?: 'viewport' | 'content';
}) {
  const reduced = useMotionPreference(),
    container = useRef<HTMLDivElement>(null),
    previous = useRef({
      key: viewKey,
      order,
      direction: 1,
      sequence: 0,
      axis,
      enterOpacity: 0,
    }),
    current = useRef({ key: viewKey, children, page }),
    outgoing = useRef<typeof current.current | null>(null);
  if (previous.current.key !== viewKey) {
    // During a rapid reversal the newest pane can still be almost transparent.
    // Keep the more visible outgoing pane as the background, rather than dropping
    // it and exposing the canvas beneath two newly transparent views.
    const panes = Array.from(container.current?.children ?? []) as HTMLElement[];
    const prior = panes.find((el) => el.dataset.view === outgoing.current?.key);
    const active = panes.find((el) => el.dataset.view === current.current.key);
    const retain =
      prior &&
      active &&
      outgoing.current?.key !== viewKey &&
      Number(getComputedStyle(prior).opacity) > Number(getComputedStyle(active).opacity);
    // Carry the opacity of the discarded view into a fresh incoming pane. Otherwise
    // interrupting a 50/50 crossfade would suddenly remove half the visible image.
    const existing = panes.some((el) => el.dataset.view === viewKey);
    const discarded = retain ? active : prior;
    const enterOpacity = !existing && discarded ? Number(getComputedStyle(discarded).opacity) : 0;
    if (!retain) outgoing.current = current.current;
    previous.current = {
      key: viewKey,
      order,
      direction: direction ?? (order >= previous.current.order ? 1 : -1),
      axis,
      enterOpacity,
      sequence: previous.current.sequence + 1,
    };
  }
  current.current = { key: viewKey, children, page };
  const [finished, setFinished] = useState(0),
    finish = useCallback((sequence: number) => setFinished((old) => Math.max(old, sequence)), []);
  const retained = finished !== previous.current.sequence ? outgoing.current : null;
  const [height, setHeight] = useState<number | null>(null),
    measure = useCallback(
      (next: number) =>
        setHeight((old) => (old !== null && Math.abs(old - next) < 1 / 128 ? old : next)),
      [],
    );
  const frameProps = {
    ref: container,
    className: `view-switch ${className}`,
    'data-switch': page ? 'route' : 'section',
    'data-layout': layout,
  };
  const panes = [...(retained ? [retained] : []), current.current].map((view) => (
    <Pane
      key={view.key}
      viewKey={view.key}
      page={view.page}
      measure={layout === 'content' ? measure : undefined}
      present={view.key === viewKey}
      finish={finish}
    >
      {view.children}
    </Pane>
  ));
  return (
    <TransitionContext.Provider
      value={{
        direction: previous.current.direction,
        sequence: previous.current.sequence,
        axis: previous.current.axis,
        preserveScale,
        enterOpacity: previous.current.enterOpacity,
      }}
    >
      {layout === 'viewport' ? (
        <div {...frameProps}>{panes}</div>
      ) : (
        <motion.div
          {...frameProps}
          initial={false}
          // Establish a numeric first height without an auto-to-pixel animation:
          // Motion's auto measurement would include the ancestor's current scale.
          style={{ height: height ?? 'auto' }}
          animate={height === null ? undefined : { height }}
          transition={{ duration: reduced ? 0 : preset.exitMs / 1000, ease: preset.ease }}
        >
          {panes}
        </motion.div>
      )}
    </TransitionContext.Provider>
  );
}
