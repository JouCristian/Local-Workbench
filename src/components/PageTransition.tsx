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
import { appleEase, useMotionPreference } from './motion';
import { routeTransitionFor, type RouteTransitionPreset } from '../presentation/routeTransitions';

type TransitionRun = {
  direction: number;
  sequence: number;
  axis: 'x' | 'y' | 'z';
  origin?: string;
  enterOpacity?: number;
  preset?: RouteTransitionPreset;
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
  const reduced = useMotionPreference(),
    run = useContext(TransitionContext);
  const ordinaryPage = !!page && run.axis !== 'z';
  const preset = ordinaryPage ? run.preset : undefined;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (present) return;
    if (preset) {
      if (reduced) finish(run.sequence);
      return;
    }
    const timer = setTimeout(() => finish(run.sequence), reduced ? 0 : 560);
    return () => clearTimeout(timer);
  }, [present, reduced, finish, run.sequence, preset]);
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
        // Pair-specific timing trials use actual exit completion.
        // A cancelled exit must not remove a page reused by rapid navigation.
        if (preset && !present && ref.current && getComputedStyle(ref.current).opacity === '0')
          finish(run.sequence);
      }}
      initial={
        reduced || run.sequence === 0
          ? false
          : {
              x: run.axis === 'x' ? run.direction * (preset?.enterOffsetPx ?? 150) : 0,
              y: run.axis === 'y' ? run.direction * (preset?.enterOffsetPx ?? 90) : 0,
              // Trial: ordinary full-page entries move/fade at 1:1. Existing
              // exit, section transitions and calendar depth zoom stay intact.
              scale:
                run.axis === 'z'
                  ? run.direction > 0
                    ? 0.88
                    : 1.1
                  : page
                    ? (preset?.enterScale ?? 1)
                    : 1.008,
              clipPath:
                run.axis === 'z'
                  ? 'inset(4% 4% 4% 4% round 10px)'
                  : ordinaryPage
                    ? 'none'
                    : 'inset(0% 0% 0% 0% round 0px)',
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
              clipPath: ordinaryPage ? 'none' : 'inset(0% 0% 0% 0% round 0px)',
              transition: {
                duration: reduced ? 0 : (preset?.enterMs ?? 760) / 1000,
                ease: preset?.ease ?? appleEase,
              },
            }
          : {
              x: run.axis === 'x' ? -run.direction * (preset?.exitOffsetPx ?? 90) : 0,
              y: run.axis === 'y' ? -run.direction * (preset?.exitOffsetPx ?? 60) : 0,
              scale:
                run.axis === 'z' ? (run.direction > 0 ? 1.12 : 0.82) : (preset?.exitScale ?? 0.985),
              clipPath:
                run.axis === 'z'
                  ? 'inset(3% 3% 3% 3% round 10px)'
                  : ordinaryPage
                    ? 'none'
                    : 'inset(0% 0% 0% 0% round 0px)',
              opacity: 0,
              transition: {
                duration: reduced ? 0 : (preset?.exitMs ?? 540) / 1000,
                ease: preset?.ease ?? appleEase,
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
        transformOrigin: run.axis === 'z' ? (run.origin ?? '50% 35%') : '50% 0',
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
  origin,
  page,
  children,
  className = '',
  layout = 'content',
}: {
  viewKey: string;
  order?: number;
  axis?: 'x' | 'y' | 'z';
  direction?: 1 | -1;
  origin?: string;
  page?: string;
  children: ReactNode;
  className?: string;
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
      origin,
      enterOpacity: 0,
      preset: undefined as RouteTransitionPreset | undefined,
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
      origin,
      enterOpacity,
      preset: routeTransitionFor(current.current.page, page),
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
        origin: previous.current.origin,
        enterOpacity: previous.current.enterOpacity,
        preset: previous.current.preset,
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
          transition={{ duration: reduced ? 0 : 0.54, ease: appleEase }}
        >
          {panes}
        </motion.div>
      )}
    </TransitionContext.Provider>
  );
}
