import {FocusSetup,launchDuration,launchSteps} from './FocusSetup'
import { settleFocus, type Targets } from './focus-settlement';
import {
  persist,
  importCheckpoint,
  syncFocus,
  snapshot,
  resize,
  formatHHmm,
  parseLocalDateTime,
  type FocusRecord,
} from './focus-records';
import { FocusEditor, endOf, short, stamp } from './FocusEditor';
import { PlatformSelect, PlatformTimeInput } from './IosPickers';
import { formatDate, localDate } from '../../src/domain/dates';
import type { Data } from '../../src/domain/model';
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronDown,
  ChevronRight,
  ImagePlus,
  Pause,
  Play,
  Square,
  Check,
  Settings,
  RotateCcw,
  Clock3,
  CheckCircle2,
} from 'lucide-react';
import type { Schedule } from '../../src/domain/model';
import { scheduleTime } from '../../src/domain/dates';
import { isOfflineOrNetworkError } from './offline-queue';
import type { WorkspaceView } from './cloud-workspace';
import { begin, displayTime, elapsed, pause, resume, dailyMinutes, type Clock } from './focus-time';
import {
  choose,
  wallpapers,
  photoStore,
  compressPhoto,
  prefetch,
  getPreviewUrl,
  subscribePreviews,
  getCachedFull,
  loadFullWallpaper,
  sampleTopColor,
  type Mode,
} from './focus-wallpapers';
import { growthRequest, saveMinutes } from './growth-sync';
import { MobileSheet } from './MobileSheet';
import { AssistantDeleteDialog } from './AssistantDeleteDialog';
import { IosSwitch } from './IosSwitch';
import { FogSwap } from './FogSwap';
import { SaveFeedbackContent, useSaveFeedback } from './SaveFeedback';
import './focus.css';

type Active = {
  preparing?:boolean
  timer?:'up'|'down'|'end'|'tomato'
  targetMs?:number
  breakUntil?:number
  cycle?:number
  workMinutes?:number
  restMinutes?:number
  reached?:boolean
  id: string;
  schedule: Schedule;
  clock: Clock;
  mode: Mode;
  wall: string;
  targets?: Targets;
  savedRow?: FocusRecord;
  draft?: FocusRecord;
  notified?: number;
  overtime?: boolean;
  recovered?: [number, number][];
};
type Choice = { locked?: string; previous?: string };
type Prefs = { light: Choice; dark: Choice; awake: boolean; reminder?: number };
type Start = (s: Schedule, demo?: (s: Schedule) => void) => void;
const Context = createContext<{ current?: string; start: Start; free: () => void } | null>(null);
export const useFocusMode = () => useContext(Context);
function read<T>(key: string, initial: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null') ?? initial;
  } catch {
    return initial;
  }
}
function put(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function useAwake(enabled: boolean) {
  useEffect(() => {
    if (!enabled || !navigator.wakeLock) return;
    let lock: WakeLockSentinel | undefined,
      closed = false,
      pending = false;
    async function update() {
      if (document.hidden || closed) {
        void lock?.release().catch(() => {});
        lock = undefined;
        return;
      }
      if (pending || (lock && !lock.released)) return;
      pending = true;
      try {
        const next = await navigator.wakeLock.request('screen');
        if (closed || document.hidden) await next.release();
        else lock = next;
      } catch {
      } finally {
        pending = false;
      }
    }
    void update();
    document.addEventListener('visibilitychange', update);
    return () => {
      closed = true;
      document.removeEventListener('visibilitychange', update);
      void update();
    };
  }, [enabled]);
}

function measureSafeInsets() {
  const probe = document.createElement('div');
  probe.style.cssText =
    'position:fixed;top:0;left:0;width:0;height:0;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px);padding-left:env(safe-area-inset-left,0px);padding-right:env(safe-area-inset-right,0px);visibility:hidden;pointer-events:none';
  document.body.appendChild(probe);
  const style = getComputedStyle(probe);
  const insets = {
    top: parseFloat(style.paddingTop) || 0,
    bottom: parseFloat(style.paddingBottom) || 0,
    left: parseFloat(style.paddingLeft) || 0,
    right: parseFloat(style.paddingRight) || 0,
  };
  probe.remove();
  return insets;
}

function useImmersiveStatusBar(active: boolean, topColor?: string) {
  const detached = useRef<{ meta: HTMLMetaElement; parent: Node; next: ChildNode | null } | null>(
    null,
  );
  useLayoutEffect(() => {
    if (!active) return;
    const root = document.documentElement;
    const body = document.body;
    const prevSysBg = root.style.getPropertyValue('--system-background');
    const prevHtmlBg = root.style.backgroundColor;
    const prevBodyBg = body.style.backgroundColor;
    const safeTop = measureSafeInsets().top;

    root.setAttribute('data-focus-immersive', '');
    if (safeTop > 0) {
      // True edge-to-edge WebView (black-translucent + viewport-fit=cover): detach theme-color
      // so iOS lets the wallpaper paint directly behind the translucent status bar.
      const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
      if (meta && meta.parentNode) {
        detached.current = { meta, parent: meta.parentNode, next: meta.nextSibling };
        meta.parentNode.removeChild(meta);
      }
    }

    return () => {
      root.removeAttribute('data-focus-immersive');
      if (prevSysBg) root.style.setProperty('--system-background', prevSysBg);
      else root.style.removeProperty('--system-background');
      root.style.backgroundColor = prevHtmlBg;
      body.style.backgroundColor = prevBodyBg;

      const bg = getComputedStyle(root).getPropertyValue('--mobile-background').trim() || '#000000';
      if (detached.current) {
        const { meta, parent, next } = detached.current;
        detached.current = null;
        if (!document.querySelector('meta[name="theme-color"]')) {
          meta.content = bg;
          parent.insertBefore(meta, next && next.parentNode === parent ? next : null);
        }
      } else {
        const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
        if (meta) meta.content = bg;
      }
    };
  }, [active]);

  useLayoutEffect(() => {
    if (!active || !topColor) return;
    const root = document.documentElement;
    root.style.setProperty('--system-background', topColor);
    root.style.backgroundColor = topColor;
    document.body.style.backgroundColor = topColor;
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (meta) meta.content = topColor;
  }, [active, topColor]);
}

export function FocusProvider({
  uid,
  theme,
  workspace,
  children,
}: {
  uid?: string;
  theme: Mode;
  workspace: WorkspaceView;
  children: ReactNode;
}) {
  const scope = uid ?? 'demo',
    key = 'wb:focus:' + scope,
    prefKey = 'wb:walls:' + scope;
  useEffect(() => {
    if (!uid) return;
    const sync = () => {
      if (!document.hidden) void syncFocus(uid).catch(() => {});
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('online', sync);
    window.addEventListener('focus', sync);
    const poll = setInterval(sync, 90000);
    return () => {
      clearInterval(poll);
      document.removeEventListener('visibilitychange', sync);
      window.removeEventListener('online', sync);
      window.removeEventListener('focus', sync);
    };
  }, [uid]);
  const [active, set] = useState(() => read<Active | null>(key, null));
  const [full, show] = useState(false);
  const [prefs, update] = useState(() =>
    read<Prefs>(prefKey, { light: {}, dark: {}, awake: true }),
  );
  const demo = useRef<Parameters<Start>[1]>(undefined);
  const lockedWall = prefs[theme].locked;
  useEffect(() => prefetch(theme, lockedWall), [theme, lockedWall]);
  const liveSchedule = active
    ? (workspace.data?.schedules.find((s) => s.id === active.schedule.id) ??
      workspace.allData?.schedules.find((s) => s.id === active.schedule.id))
    : undefined;
  const liveActive = active && liveSchedule ? { ...active, schedule: liveSchedule } : active;

  useEffect(() => {
    if (!active || !liveSchedule) return;
    const prev = active.schedule;
    if (
      prev.title === liveSchedule.title &&
      prev.date === liveSchedule.date &&
      prev.end_date === liveSchedule.end_date &&
      prev.period === liveSchedule.period &&
      prev.start_time === liveSchedule.start_time &&
      prev.end_time === liveSchedule.end_time &&
      prev.task_id === liveSchedule.task_id &&
      prev.updated_at === liveSchedule.updated_at
    ) {
      return;
    }
    const synced: Active = { ...active, schedule: liveSchedule };
    if(!active.preparing) put(key, synced);
    set(synced);
  }, [active, key, liveSchedule]);

  function change(next: Active | null) {
    if(!next?.preparing) put(key, next);
    set(next);
  }
  function configure(next: Prefs) {
    update(next);
    put(prefKey, next);
  }
  const start: Start = (schedule, callback) => {
    if (!active) {
      const choice = prefs[theme],
        wall = choice.locked ?? choose(theme, choice.previous).id;
      configure({ ...prefs, [theme]: { ...choice, previous: wall } });
      demo.current = callback;
      const t=Date.now()
      set({ preparing:true,id: crypto.randomUUID(), schedule, clock: pause(begin(t),t), mode: theme, wall });
    }
    show(true);
  };
  useEffect(() => {
    if (!active || active.mode === theme) return;
    const choice = prefs[theme],
      wall = choice.locked ?? choose(theme, choice.previous).id;
    configure({ ...prefs, [theme]: { ...choice, previous: wall } });
    change({ ...active, mode: theme, wall });
  }, [theme]);
  async function save(s: Active, complete: boolean) {
    const row = s.savedRow ?? s.draft ?? recordOf(s);
    if (uid && s.targets) {
      await settleFocus(
        s,
        complete,
        workspace,
        () => growthRequest(uid),
        (day, total) => saveMinutes(uid, day, total),
        () => {},
      );
      await importCheckpoint(uid, row);
      return;
    }
    if (!s.savedRow) {
      await persist(scope, uid, row);
      change({ ...s, savedRow: row });
    }
    if (!complete || !row.scheduleId) return;
    if (!uid) {
      demo.current?.({ ...s.schedule, completed_at: new Date().toISOString() });
      return;
    }
    if (!workspace.commit) throw Error('时长已保存，请联网后重试标记完成');
    let item = (workspace.allData ?? workspace.data)?.schedules.find((x) => x.id === row.scheduleId);
    if (workspace.inspect && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
      try {
        const latest = await workspace.inspect(AbortSignal.timeout(15000));
        item = latest.data.schedules.find((x) => x.id === row.scheduleId);
      } catch (e) {
        if (!isOfflineOrNetworkError(e)) throw e;
      }
    }
    if (!item) throw Error('时长已保存，日程已移除，请选择仅保存');
    if (!item.completed_at)
      await workspace.commit([
        {
          table: 'schedules',
          expected: item.updated_at,
          record: { ...item, completed_at: new Date().toISOString() },
        },
      ]);
  }
  function free() {
    const iso = new Date().toISOString();
    start({
      id: '',
      title: '自由专注',
      date: localDate(new Date()),
      period: 'anytime',
      start_time: null,
      end_time: null,
      task_id: null,
      notes: '',
      created_at: iso,
      updated_at: iso,
    });
  }
  return (
    <Context.Provider
      value={{ current: active ? active.schedule.id || 'free' : undefined, start, free }}
    >
      {children}
      {liveActive &&
        createPortal(
          <FocusSession
            key={liveActive.id}
            active={liveActive}
            data={workspace.allData ?? workspace.data ?? undefined}
            prefs={prefs}
            full={full}
            show={show}
            scope={scope}
            configure={configure}
            change={change}
            save={save}
          />,
          document.body,
        )}
    </Context.Provider>
  );
}

type OrbDock = { side: 'left' | 'right'; yRatio: number };

function DraggableMiniOrb({
  scope,
  paused,
  title,
  time,
  leaving,
  onOpen,
  onLeft,
}: {
  scope: string;
  paused: boolean;
  title: string;
  time: string;
  leaving?: boolean;
  onOpen: () => void;
  onLeft?: () => void;
}) {
  const dockKey = 'wb:focus-orb:' + scope;
  const orbRef = useRef<HTMLButtonElement>(null);
  const [dock, setDock] = useState<OrbDock>(() =>
    read<OrbDock>(dockKey, { side: 'left', yRatio: 0.78 }),
  );
  const hasHours = time.length > 5;
  const size = hasHours ? 74 : 60;
  const edge = 12;

  const insetsRef = useRef({ top: 0, bottom: 0, left: 0, right: 0 });
  const posRef = useRef({ x: edge, y: 520 });
  const draggingRef = useRef(false);
  const suppressClick = useRef(false);

  const drag = useRef<{
    id: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    lastX: number;
    lastT: number;
    vx: number;
    moved: boolean;
  } | null>(null);

  const computeAnchored = (d: OrbDock, orbSize: number) => {
    const insets = insetsRef.current;
    const minY = insets.top + 14;
    const maxY = Math.max(minY, window.innerHeight - insets.bottom - orbSize - 14);
    const y = Math.round(minY + (maxY - minY) * Math.min(1, Math.max(0, d.yRatio)));
    const x =
      d.side === 'left'
        ? Math.round(edge + insets.left)
        : Math.round(window.innerWidth - edge - insets.right - orbSize);
    return { x, y };
  };

  useLayoutEffect(() => {
    const sync = () => {
      insetsRef.current = measureSafeInsets();
      if (draggingRef.current) return;
      const next = computeAnchored(dock, size);
      posRef.current = next;
      if (orbRef.current) {
        orbRef.current.style.transform = `translate3d(${next.x}px, ${next.y}px, 0)`;
      }
    };
    sync();
    window.addEventListener('resize', sync);
    window.addEventListener('orientationchange', sync);
    return () => {
      window.removeEventListener('resize', sync);
      window.removeEventListener('orientationchange', sync);
    };
  }, [dock, size]);

  return (
    <button
      ref={orbRef}
      type="button"
      className="focus-mini"
      data-paused={paused}
      data-leaving={leaving || undefined}
      aria-label={'返回专注 ' + title + ' ' + time}
      onPointerDown={(e) => {
        if (!e.isPrimary || leaving) return;
        const el = e.currentTarget;
        el.setPointerCapture(e.pointerId);
        el.removeAttribute('data-snapping');
        el.setAttribute('data-pressed', '');
        // Read live visual position in case user grabs mid-snap.
        const box = el.getBoundingClientRect();
        posRef.current = { x: box.left, y: box.top };
        el.style.transform = `translate3d(${box.left}px, ${box.top}px, 0)`;
        drag.current = {
          id: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          originX: box.left,
          originY: box.top,
          lastX: e.clientX,
          lastT: e.timeStamp,
          vx: 0,
          moved: false,
        };
      }}
      onPointerMove={(e) => {
        const g = drag.current;
        const el = orbRef.current;
        if (!g || !el || g.id !== e.pointerId) return;
        const dx = e.clientX - g.startX;
        const dy = e.clientY - g.startY;
        if (!g.moved && Math.hypot(dx, dy) > 5) {
          g.moved = true;
          draggingRef.current = true;
          el.setAttribute('data-dragging', '');
        }
        if (!g.moved) return;
        const dt = Math.max(1, e.timeStamp - g.lastT);
        g.vx = (e.clientX - g.lastX) / dt;
        g.lastX = e.clientX;
        g.lastT = e.timeStamp;
        const insets = insetsRef.current;
        const minX = 6 + insets.left;
        const maxX = Math.max(minX, window.innerWidth - size - 6 - insets.right);
        const minY = insets.top + 10;
        const maxY = Math.max(minY, window.innerHeight - size - insets.bottom - 10);
        const nx = Math.min(maxX, Math.max(minX, g.originX + dx));
        const ny = Math.min(maxY, Math.max(minY, g.originY + dy));
        posRef.current = { x: nx, y: ny };
        el.style.transform = `translate3d(${nx}px, ${ny}px, 0)`;
      }}
      onPointerUp={(e) => {
        const g = drag.current;
        const el = orbRef.current;
        el?.removeAttribute('data-pressed');
        if (!g || !el || g.id !== e.pointerId) return;
        drag.current = null;
        if (!g.moved) return;
        suppressClick.current = true;
        draggingRef.current = false;
        el.removeAttribute('data-dragging');
        const insets = insetsRef.current;
        const minY = insets.top + 14;
        const maxY = Math.max(minY, window.innerHeight - insets.bottom - size - 14);
        const curX = posRef.current.x;
        const curY = Math.min(maxY, Math.max(minY, posRef.current.y));
        const projectedCenter = curX + size / 2 + g.vx * 110;
        const side: 'left' | 'right' = projectedCenter < window.innerWidth / 2 ? 'left' : 'right';
        const yRatio = maxY > minY ? (curY - minY) / (maxY - minY) : 0.5;
        const snappedX =
          side === 'left'
            ? Math.round(edge + insets.left)
            : Math.round(window.innerWidth - edge - insets.right - size);
        const snappedY = Math.round(curY);
        posRef.current = { x: snappedX, y: snappedY };
        el.setAttribute('data-snapping', '');
        el.style.transform = `translate3d(${snappedX}px, ${snappedY}px, 0)`;
        const nextDock: OrbDock = { side, yRatio };
        put(dockKey, nextDock);
        setDock(nextDock);
      }}
      onPointerCancel={() => {
        const el = orbRef.current;
        el?.removeAttribute('data-pressed');
        if (!drag.current || !el) return;
        drag.current = null;
        draggingRef.current = false;
        el.removeAttribute('data-dragging');
        const next = computeAnchored(dock, size);
        posRef.current = next;
        el.setAttribute('data-snapping', '');
        el.style.transform = `translate3d(${next.x}px, ${next.y}px, 0)`;
      }}
      onTransitionEnd={(e) => {
        if (e.propertyName === 'transform') e.currentTarget.removeAttribute('data-snapping');
      }}
      onClick={() => {
        if (leaving) return;
        if (suppressClick.current) {
          suppressClick.current = false;
          return;
        }
        onOpen();
      }}
    >
      <span
        className="focus-mini-face"
        onAnimationEnd={(e) => {
          if (leaving && e.animationName === 'focus-mini-fog-out') onLeft?.();
        }}
      >
        <b data-hours={hasHours}>
          <Digits time={time} />
        </b>
      </span>
    </button>
  );
}

type WallVisual = {
  url: string;
  ink: Mode;
  id: string;
  instant?: boolean;
  topColor?: string;
};

function mergeTouchingSegments(list: [number, number][]): [number, number][] {
  const valid = list.filter(([x, y]) => y > x).sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const [x, y] of valid) {
    const last = merged[merged.length - 1];
    if (last && x <= last[1]) last[1] = Math.max(last[1], y);
    else merged.push([x, y]);
  }
  return merged;
}

function recordOf(a: Active, ended = a.clock.pausedAt ?? Date.now()): FocusRecord {
  const { clock: c, schedule: s } = a;
  const segments = mergeTouchingSegments(c.segments);
  const lastEnd = segments.length ? segments[segments.length - 1][1] : ended;
  const safeEnded = c.pausedAt != null ? Math.max(c.started, Math.min(ended, lastEnd)) : ended;
  const duration = elapsed(c, safeEnded);
  return {
    id: a.id,
    scheduleId: s.id,
    scheduleTitle: s.title,
    taskId: s.task_id,
    started: c.started,
    ended: safeEnded,
    duration,
    pausedMs: Math.max(0, safeEnded - c.started - duration),
    segments,
    minutes: dailyMinutes({ ...c, segments }),
    source: 'timer',
  };
}
function FocusSession({
  data,
  active: a,
  full,
  show,
  scope,
  prefs,
  change,
  configure,
  save,
}: {
  active: Active;
  data?: Data;
  full: boolean;
  show: (value: boolean) => void;
  scope: string;
  prefs: Prefs;
  change: (s: Active | null) => void;
  configure: (p: Prefs) => void;
  save: (s: Active, complete: boolean) => Promise<void>;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [discard, confirmDiscard] = useState(false);
  const [closing, exit] = useState<'mini' | 'end'>();
  const [orbLeaving, setOrbLeaving] = useState(false);
  useEffect(() => {
    if (!orbLeaving) return;
    const t = window.setTimeout(() => setOrbLeaving(false), 320);
    return () => clearTimeout(t);
  }, [orbLeaving]);
  const [panel, open] = useState<'walls' | 'discard' | 'summary' | 'remind'>();
  const [quiet, hide] = useState(false),
    [now, tick] = useState(Date.now);
  const [problem, warn] = useState(''),
    [importing, load] = useState(false);
  const [choice, select] = useState<boolean>();
  const [, setPreviewTick] = useState(0);
  const feedback = useSaveFeedback(true);
  const clock = a.clock,
    paused = clock.pausedAt != null;
  const launching=!a.preparing && now<clock.started && clock.started-now<=launchDuration
  const launchStep=launching?launchSteps.findIndex(at=>at>now-clock.started+launchDuration)-1:-1
  const mode = a.mode,
    photoKey = scope + ':' + mode;
  const wall = wallpapers.find((w) => w.id === a.wall) ?? wallpapers.find((w) => w.mode === mode)!;
  const [image, setImage] = useState<WallVisual | undefined>(() => {
    if (a.wall === 'photo') return undefined;
    const hit = getCachedFull(wall.id);
    return hit ? { ...hit, id: a.wall, instant: true } : undefined;
  });
  const [prevImage, setPrevImage] = useState<WallVisual | undefined>(undefined);
  const [photoVersion, bump] = useState(0);
  const busy = choice !== undefined;
  const timer = useRef(0),
    hold = useRef(0),
    touch = useRef<{ x: number; y: number } | null>(null);
  const [holding, press] = useState(false);
  useAwake(!paused && prefs.awake);
  useImmersiveStatusBar(full, image?.topColor);
  useEffect(
    () => (panel === 'walls' ? subscribePreviews(() => setPreviewTick((n) => n + 1)) : undefined),
    [panel],
  );
  useLayoutEffect(() => {
    const el = container.current;
    if (!full || !el) return;
    if (a.targets || a.savedRow || a.draft) open('summary');
    el.focus({ preventScroll: true });
    // Guard against iOS standalone black-translucent WebKit bug where 100%/100vh can stop
    // short of the physical screen bottom by safe-area-inset-top.
    const syncFullHeight = () => {
      const standalone =
        (navigator as Navigator & { standalone?: boolean }).standalone === true ||
        matchMedia('(display-mode: standalone)').matches;
      if (!standalone) {
        el.style.removeProperty('height');
        return;
      }
      el.style.removeProperty('height');
      const portrait = window.innerHeight >= window.innerWidth;
      const physicalH = portrait
        ? Math.max(window.screen.height, window.screen.width)
        : Math.min(window.screen.height, window.screen.width);
      const renderedH = el.getBoundingClientRect().height;
      if (physicalH > renderedH + 2 && physicalH - renderedH <= 140) {
        el.style.height = `${physicalH}px`;
      }
    };
    syncFullHeight();
    window.addEventListener('resize', syncFullHeight);
    window.addEventListener('orientationchange', syncFullHeight);
    return () => {
      window.removeEventListener('resize', syncFullHeight);
      window.removeEventListener('orientationchange', syncFullHeight);
      el.style.removeProperty('height');
    };
  }, [full]);
  useEffect(() => {
    let id = 0;
    function update() {
      if (document.hidden) cancelHold();
      clearTimeout(id);
      const t = Date.now();
      tick(t);
      const progress=t-clock.started+launchDuration
      if(!paused&&!document.hidden&&progress>=0&&progress<launchDuration){
        id=window.setTimeout(update,launchSteps.find(at=>at>progress)!-progress)
        return
      }
      if (paused && !document.hidden) id = window.setTimeout(update,(a.breakUntil&&a.breakUntil>t)||a.timer==='end'?1000:10000);
      if (!paused && !document.hidden)
        id = window.setTimeout(update, 1000 - (elapsed(clock, t) % 1000) + 5);
    }
    update();
    document.addEventListener('visibilitychange', update);
    return () => {
      clearTimeout(id);
      document.removeEventListener('visibilitychange', update);
    };
  }, [clock, paused, full,a.breakUntil,a.timer]);
  function wake() {
    hide(false);
    clearTimeout(timer.current);
    if (full && !paused && !panel && !launching)
      timer.current = window.setTimeout(() => {
        hide(true);
      }, 6200);
  }
  useEffect(() => {
    wake();
    return () => {
      clearTimeout(timer.current);
      clearTimeout(hold.current);
    };
  }, [full, paused, panel, launching]);
  useEffect(() => {
    if (!full) return;
    const onBack = (e: Event) => {
      if (e.defaultPrevented || panel || discard) return;
      e.preventDefault();
      minimize();
    };
    window.addEventListener('wb-android-back', onBack);
    return () => window.removeEventListener('wb-android-back', onBack);
  }, [full, panel, discard, a.preparing, launching]);
  useEffect(() => {
    let alive = true,
      ownedPhotoURL = '';
    const applyNext = (next: WallVisual) => {
      setImage((prev) => {
        if (prev && prev.url !== next.url) {
          setPrevImage(prev);
          return { ...next, instant: false };
        }
        return next;
      });
    };
    if (a.wall !== 'photo') {
      const hit = getCachedFull(wall.id);
      if (hit) {
        applyNext({ ...hit, id: a.wall, instant: true });
        return;
      }
    }
    async function fetchImage() {
      if (a.wall === 'photo') {
        const photo = await photoStore(photoKey);
        if (!photo || !alive) {
          if (alive) {
            setPrevImage(undefined);
            setImage(undefined);
            warn('照片暂不可用，已显示默认渐变');
          }
          return;
        }
        ownedPhotoURL = URL.createObjectURL(photo.blob);
        const img = new Image();
        img.src = ownedPhotoURL;
        await img.decode();
        if (alive)
          applyNext({
            url: ownedPhotoURL,
            ink: photo.textTheme,
            id: 'photo',
            topColor: sampleTopColor(img),
          });
        return;
      }
      const loaded = await loadFullWallpaper(wall);
      if (loaded && alive) applyNext({ ...loaded, id: a.wall });
    }
    void fetchImage().catch(() => {
      if (alive && a.wall === 'photo') {
        setPrevImage(undefined);
        setImage(undefined);
        warn('照片暂不可用，已显示默认渐变');
      }
    });
    return () => {
      alive = false;
      if (ownedPhotoURL) URL.revokeObjectURL(ownedPhotoURL);
    };
  }, [a.wall, photoKey, photoVersion, wall]);
  useEffect(() => {
    if (!prevImage) return;
    const t = window.setTimeout(() => setPrevImage(undefined), 540);
    return () => clearTimeout(t);
  }, [prevImage]);
  function pick(id: string, random = false) {
    configure({ ...prefs, [mode]: { previous: id, locked: random ? undefined : id } });
    change({ ...a, wall: id });
  }
  function finish(extra?: Partial<Active>) {
    clearTimeout(hold.current);
    press(false);
    const nowMs = Date.now();
    const c = pause(clock, timerMode==='up'?nowMs:Math.min(nowMs,timerMode==='end'?endOf(a.schedule):clock.started+clock.pausedMs+(a.targetMs??0)));
    const endAt = c.pausedAt ?? nowMs;
    const r = recordOf({ ...a, clock: c }, endAt);
    r.projectId = data?.tasks.find((t) => t.id === r.taskId)?.project_id;
    if (a.recovered?.length) {
      const segments = (r.segments ?? [])
        .map(([x, y]) => [a.recovered!.find(([at]) => at === x)?.[1] ?? x, y] as [number, number])
        .filter(([x, y]) => y > x);
      const duration = segments.reduce((sum, [x, y]) => sum + y - x, 0);
      if (duration >= 60000)
        r.original = {
          started: r.started,
          ended: r.ended,
          segments,
          duration,
          minutes: dailyMinutes({ ...c, segments }),
        };
    }
    change({ ...a, ...extra, clock: c, draft: r.duration >= 60000 ? r : undefined });
    warn('');
    open(elapsed(c, endAt) < 60000 ? 'discard' : 'summary');
  }
  function cancelHold() {
    clearTimeout(hold.current);
    press(false);
  }
  function minimize() {
    if (!panel && !closing) {
      cancelHold();
      exit(a.preparing?'end':'mini');
    }
  }
  const [editing, edit] = useState(false);
  const frozen = !!(a.targets || a.savedRow);
  const row = a.savedRow ?? a.draft ?? recordOf(a);
  const attached =
    !!row.scheduleId && (!data || data.schedules.some((x) => x.id === row.scheduleId));
  const timerMode=a.timer??'up'
  const remaining=timerMode==='end'?endOf(a.schedule)-Math.max(now,clock.started):(a.targetMs??0)-elapsed(clock,now)
  const breaking=!!a.breakUntil
  const remainingMs=breaking?a.breakUntil!-now:remaining
  const time = displayTime(timerMode==='up'?elapsed(clock,now):Math.max(0,Math.ceil(remainingMs/1000)*1000))
  const label=breaking?(remainingMs>0?'番茄休息':'休息结束'):a.reached?'已到时间':paused?'已暂停':timerMode==='up'?'专注中':timerMode==='tomato'?'番茄专注 · 第 '+(a.cycle??1)+' 轮':timerMode==='end'?'日程剩余':'倒计时'
  useEffect(()=>{
    if(timerMode==='up'||remaining>0||(paused&&timerMode!=='end')||frozen||a.draft||a.reached||closing)return
    const at=Math.max(clock.since,now+remaining)
    const stopped=pause(clock,at)
    change({...a,clock:stopped,reached:true,breakUntil:timerMode==='tomato'?at+(a.restMinutes??5)*60000:undefined})
    wake()
  },[remaining,paused,timerMode,frozen,closing])
  const wallStrip=useRef<HTMLElement>(null)
  useLayoutEffect(()=>{
    if(panel==='walls'&&wallStrip.current){
      try{wallStrip.current.scrollLeft=Number(sessionStorage.getItem('focus-strip:'+photoKey))}catch{}
    }
  },[panel,photoKey])
  const [acknowledged,ack]=useState<number>()
  const prompt=a.reached&&!a.draft&&!panel&&!closing&&acknowledged!==clock.pausedAt
  useEffect(()=>{if(prompt&&!full)show(true)},[prompt,full])
  function continueTiming(nextRound:boolean){
    const t=Date.now()
    tick(t)
    change({...a,timer:nextRound?'tomato':'up',clock:resume(clock,t),breakUntil:undefined,reached:false,cycle:(a.cycle??1)+1,targetMs:elapsed(clock,t)+(a.workMinutes??25)*60000})
  }
  const timeLabel = scheduleTime(a.schedule);
  function submit(complete: boolean) {
    if (busy) return;
    select(complete);
    warn('');
    void feedback
      .run(() => save(a, complete))
      .catch((e) => {
        select(undefined);
        warn(e instanceof Error ? e.message : '保存失败，请重试');
      });
  }
  const limit = prefs.reminder ?? 10;
  const pendingPause =
    paused && !a.preparing && !a.reached &&
    !a.draft &&
    !frozen &&
    limit > 0 &&
    a.notified !== clock.pausedAt &&
    now - clock.pausedAt! >= limit * 60000;
  const planned = endOf(a.schedule);
  const overdue =
    timerMode==='up' && !paused &&
    !a.overtime &&
    (elapsed(clock, now) >= 10800000 || (planned > clock.started && now - planned >= 1800000));
  const nudge = pendingPause || overdue;
  const [chosenDay, setChosenDay] = useState('');
  const [chosenTime, setChosenTime] = useState('');
  const [askOnOpen, ask] = useState(false);
  const remindHandled = useRef(false);
  const wantNudge = nudge && !panel && !closing;
  const [nudgeMounted, setNudgeMounted] = useState(wantNudge);
  const [nudgeLeaving, setNudgeLeaving] = useState(false);
  const lastNudgeText = useRef('');
  const liveNudgeText = paused
    ? '已暂停 ' + short(now - clock.pausedAt!) + ' · 补计或继续'
    : '已专注 ' + short(elapsed(clock, now)) + ' · 核对时间';
  if (wantNudge) lastNudgeText.current = liveNudgeText;

  useEffect(() => {
    if (wantNudge) {
      setNudgeLeaving(false);
      setNudgeMounted(true);
      return;
    }
    if (!nudgeMounted) return;
    setNudgeLeaving(true);
    const t = window.setTimeout(() => {
      setNudgeMounted(false);
      setNudgeLeaving(false);
    }, 260);
    return () => clearTimeout(t);
  }, [wantNudge, nudgeMounted]);

  function openRemindSheet() {
    remindHandled.current = false;
    warn('');
    const nowMs = Date.now();
    const minBound = paused ? clock.pausedAt! : clock.started + 60000;
    const defaultMs = paused
      ? Math.max(minBound, Math.min(nowMs, nowMs - Math.min(5 * 60000, Math.floor((nowMs - minBound) / 2))))
      : planned > clock.started && planned <= nowMs
        ? planned
        : Math.max(minBound, nowMs - 10 * 60000);
    setChosenDay(localDate(new Date(defaultMs)));
    setChosenTime(formatHHmm(defaultMs));
    open('remind');
  }

  useEffect(() => {
    if (askOnOpen && full) {
      ask(false);
      if (nudge) openRemindSheet();
    }
  }, [askOnOpen, full]);
  function recover(at: number) {
    const t = Date.now();
    if (!paused || at < clock.pausedAt! || at > t || !Number.isFinite(at)) {
      warn('恢复时间需在本次暂停与此刻之间');
      return;
    }

    const next = resume(clock, at);
    tick(t);
    change({
      ...a,
      clock: next,
      recovered: at < t ? [...(a.recovered ?? []), [at, t]] : a.recovered,
      notified: clock.pausedAt,
    });
  }
  function settleAt(end: number) {
    try {
      const c = pause(clock, Date.now()),
        raw = recordOf({ ...a, clock: c });
      const draft = resize(raw, raw.started, end);
      draft.original = snapshot(raw);
      change({ ...a, clock: c, draft, overtime: true });
      warn('');
      open('summary');
    } catch (e) {
      warn((e as Error).message);
    }
  }
  const hint = nudgeMounted && (
    <button
      type="button"
      className="fe-nudge"
      data-mini={!full}
      data-leaving={nudgeLeaving || undefined}
      onClick={() => {
        if (nudgeLeaving) return;
        if (full) openRemindSheet();
        else {
          ask(true);
          show(true);
        }
      }}
    >
      <span>{lastNudgeText.current || liveNudgeText}</span>
      <ChevronRight size={15} aria-hidden="true" />
    </button>
  );
  const miniOrb = (!full || orbLeaving) && (
    <DraggableMiniOrb
      scope={scope}
      paused={paused}
      title={a.schedule.title}
      time={time}
      leaving={orbLeaving}
      onOpen={() => {
        setOrbLeaving(true);
        show(true);
      }}
      onLeft={() => setOrbLeaving(false)}
    />
  );
  if (!full)
    return (
      <>
        {miniOrb}
        {hint}
      </>
    );
  const current = image;
  return (
    <>
      {miniOrb}
      <div
        className="focus-mode"
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        data-open=""
        ref={container}
        aria-label="专注模式"
        data-exit={closing}
        data-quiet={quiet && !paused}
        data-paused={paused}
        onPointerDown={(e) => {
          wake();
          if (!a.preparing && !(e.target as Element).closest('button'))
            touch.current = { x: e.clientX, y: e.clientY };
        }}
        onPointerUp={(e) => {
          const t = touch.current;
          touch.current = null;
          if (t && e.clientY - t.y > 75 && e.clientY - t.y > Math.abs(e.clientX - t.x) * 1.3)
            minimize();
        }}
        onPointerCancel={() => {
          touch.current = null;
          cancelHold();
        }}
        onKeyDown={(e) => {
          wake();
          if (e.key === 'Escape') {
            e.preventDefault();
            minimize();
          }
        }}
      >
        <div className="focus-scrim" aria-hidden="true" />
        <div
          className="focus-sheet"
          onAnimationEnd={(e) => {
            if (e.target !== e.currentTarget || !closing || e.animationName !== 'focus-sheet-out')
              return;
            if (closing === 'end') change(null);
            show(false);
            exit(undefined);
          }}
        >
          <div className="focus-sky" style={{ background: wall.fallbackGradient }}>
            {prevImage && prevImage.url !== current?.url && (
              <img className="focus-sky-prev" src={prevImage.url} alt="" />
            )}
            {current && (
              <img
                key={current.url}
                src={current.url}
                alt=""
                data-instant={current.instant || undefined}
                onAnimationEnd={() => setPrevImage(undefined)}
              />
            )}
          </div>
          {a.preparing||launching?<FocusSetup step={launchStep} cancel={minimize} end={a.schedule.end_time?planned:0}
            start={(timer,workMinutes,restMinutes)=>{
              const t=Date.now()
              tick(t)
              change({...a,preparing:undefined,timer,workMinutes,restMinutes,clock:begin(t+launchDuration),cycle:1,targetMs:workMinutes*60000})
            }}/>:<>
          {hint}
          <div className="focus-tools">
            <button aria-label="最小化专注" onClick={minimize}>
              <ChevronDown />
            </button>
            <button
              aria-label="壁纸与设置"
              onClick={() => {
                warn('');
                open('walls');
              }}
            >
              <Settings />
            </button>
          </div>
          <div className="focus-center">
            <div className="focus-title">
              <span>{a.schedule.title}</span>
              {timeLabel && <small>· {timeLabel}</small>}
            </div>
            <div key={timerMode} className="focus-time" data-hours={time.length > 5} role="timer">
              <Digits time={time} />
            </div>
            <div className="focus-caption">
              <FogSwap inline compact view={label}>
                {label}
              </FogSwap>
            </div>
          </div>
          <div className="focus-buttons">
            <button
              onClick={() => {
                const t = Date.now();
                tick(t);
                if(a.reached||paused&&timerMode==='end'&&endOf(a.schedule)<=t){
                  continueTiming(timerMode==='tomato')
                  return
                }
                if (pendingPause) {
                  openRemindSheet();
                  return;
                }
                change({ ...a, clock: paused ? resume(clock, t) : pause(clock, t) });
              }}
            >
              <FogSwap compact inline view={String(paused)}>
                {paused ? (
                  <>
                    <Play />
                    {breaking?'下一轮':a.reached?'继续正计时':'继续'}
                  </>
                ) : (
                  <>
                    <Pause />
                    暂停
                  </>
                )}
              </FogSwap>
            </button>
            <button
              aria-label={paused ? '结束专注' : '长按结束专注'}
              className="focus-stop"
              onPointerDown={(e) => {
                if (paused || !e.isPrimary) return;
                e.currentTarget.setPointerCapture(e.pointerId);
                press(true);
                hold.current = window.setTimeout(finish, 900);
              }}
              onPointerMove={(e) => {
                if (holding) {
                  const box = e.currentTarget.getBoundingClientRect();
                  if (
                    e.clientX < box.left ||
                    e.clientX > box.right ||
                    e.clientY < box.top ||
                    e.clientY > box.bottom
                  )
                    cancelHold();
                }
              }}
              onPointerUp={cancelHold}
              onLostPointerCapture={cancelHold}
              onContextMenu={(e) => e.preventDefault()}
              onClick={() => {
                if (paused) finish();
              }}
            >
              <Square />
              {holding && (
                <svg className="focus-hold" viewBox="0 0 60 60">
                  <circle cx="30" cy="30" r="28" pathLength="1" />
                </svg>
              )}
            </button>
          </div>
          </>}
        </div>
        {prompt&&<MobileSheet title={breaking?'本轮专注结束':'已到时间'} kind="focus" subtitle={null} onDismiss={()=>ack(clock.pausedAt)}>
          {close=><div className="focus-summary launch-end">
            <p>{breaking?'休息时间不计入专注':'计时已暂停，本次专注时长已保留'}</p>
            <button className="workbench-detail-button" onClick={()=>close(()=>continueTiming(false))}>继续正向计时</button>
            {breaking&&<button className="workbench-detail-button" onClick={()=>remainingMs>0?close():close(()=>continueTiming(true))}>{remainingMs>0?'继续休息':'开始下一轮'}</button>}
            <button className="workbench-detail-button" onClick={()=>close(()=>finish())}>结算专注</button>
          </div>}
        </MobileSheet>}
        {panel === 'walls' && (
          <MobileSheet
            title="壁纸与设置"
            kind="focus"
            subtitle={null}
            swipeToClose
            dismissDisabled={importing}
            onDismiss={() => open(undefined)}
          >
            <div className="focus-settings">
              <div>
                随主题随机
                <IosSwitch
                  label="随主题随机"
                  checked={!prefs[mode].locked}
                  onChange={(on) => pick(on ? choose(mode, a.wall).id : a.wall, on)}
                />
              </div>
              <section ref={wallStrip} onScroll={e=>{try{sessionStorage.setItem('focus-strip:'+photoKey,String(e.currentTarget.scrollLeft))}catch{}}}>
                {wallpapers
                  .filter((w) => w.mode === mode)
                  .map((w) => {
                    const previewSrc = w.preview ? getPreviewUrl(w.preview) : w.url;
                    return (
                      <button
                        key={w.id}
                        style={{ background: w.fallbackGradient }}
                        aria-pressed={a.wall === w.id}
                        onClick={() => pick(w.id)}
                      >
                        {previewSrc && <img decoding="sync" src={previewSrc} alt="" />}
                        <span>
                          {w.name}
                          {a.wall === w.id && <Check size={16} />}
                        </span>
                      </button>
                    );
                  })}
              </section>
              <label>
                <ImagePlus size={20} />
                {importing ? '正在处理…' : a.wall === 'photo' ? '更换相册照片' : '从相册选择'}
                <input
                  type="file"
                  accept="image/*"
                  disabled={importing}
                  onChange={async (e) => {
                    const file = e.currentTarget.files?.[0];
                    e.currentTarget.value = '';
                    if (!file) return;
                    load(true);
                    warn('');
                    try {
                      const photo = await compressPhoto(file);
                      await photoStore(photoKey, photo);
                      pick('photo');
                      bump((n) => n + 1);
                    } catch {
                      warn('照片处理失败，请检查图片格式或本机空间');
                    } finally {
                      load(false);
                    }
                  }}
                />
              </label>
              <div>
                暂停提醒
                <span className="fe-native">
                  <PlatformSelect
                    className="fe-select"
                    aria-label="暂停提醒"
                    value={limit}
                    onChange={(e) => configure({ ...prefs, reminder: +e.target.value })}
                  >
                    {[5, 10, 15, 30, 0].map((v) => (
                      <option key={v} value={v}>
                        {v ? v + ' 分钟' : '不提醒'}
                      </option>
                    ))}
                  </PlatformSelect>
                  <ChevronDown size={14} aria-hidden="true" />
                </span>
              </div>
              <div>
                屏幕常亮
                <IosSwitch
                  label="屏幕常亮"
                  checked={prefs.awake}
                  onChange={(awake) => configure({ ...prefs, awake })}
                />
              </div>
              {problem && <p role="alert">{problem}</p>}
            </div>
          </MobileSheet>
        )}
        {panel === 'remind' && (
          <MobileSheet
            title={paused ? '已暂停 ' + short(now - clock.pausedAt!) : '还在专注吗？'}
            kind="focus-remind"
            subtitle={null}
            swipeToClose
            onDismiss={() => {
              open(undefined);
              warn('');
              if (!remindHandled.current) {
                change({ ...a, ...(paused ? { notified: clock.pausedAt } : { overtime: true }) });
              }
            }}
          >
            {(close) => {
              const minBound = paused ? clock.pausedAt! : clock.started;
              const minDay = localDate(new Date(minBound));
              const nowDay = localDate(new Date(now));
              const spansDays = minDay !== nowDay;
              const quickBackOffsets = paused
                ? [5, 10, 15].filter((n) => n * 60000 < now - clock.pausedAt!)
                : [];
              const canTruncatePlanned =
                !paused &&
                planned > clock.started &&
                planned <= now &&
                [...clock.segments, [clock.since, now]].reduce(
                  (sum, [x, y]) => sum + Math.max(0, Math.min(y, planned) - x),
                  0,
                ) >= 60000;
              const act = (fn: () => void) => {
                remindHandled.current = true;
                close(fn);
              };
              return (
                <div className="fe-panel fe-remind-panel">
                  <div className="fe-remind-hero">
                    <span className="fe-remind-icon" aria-hidden="true">
                      <Clock3 size={20} />
                    </span>
                    <div className="fe-remind-copy">
                      <strong>
                        {paused
                          ? `暂停于 ${formatHHmm(clock.pausedAt!)} · 当前 ${formatHHmm(now)}`
                          : `开始于 ${formatHHmm(clock.started)} · 已计时 ${short(elapsed(clock, now))}`}
                      </strong>
                      <small>
                        {paused
                          ? '如果刚才忘了点恢复，可以直接继续，或把暂停时段补回。'
                          : '若已经提前结束，可按原计划或指定时间直接结算。'}
                      </small>
                    </div>
                  </div>

                  <div className="fe-remind-group">
                    {paused ? (
                      <>
                        <button
                          type="button"
                          className="fe-remind-card fe-remind-primary"
                          onClick={() =>
                            act(() => {
                              const t = Date.now();
                              tick(t);
                              change({ ...a, clock: resume(clock, t), notified: clock.pausedAt });
                            })
                          }
                        >
                          <span className="fe-remind-card-icon" aria-hidden="true">
                            <Play size={18} />
                          </span>
                          <span className="fe-remind-card-copy">
                            <strong>从现在继续</strong>
                            <small>保留本次暂停，不补计时长</small>
                          </span>
                          <ChevronRight size={16} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="fe-remind-card"
                          onClick={() => act(() => recover(clock.pausedAt!))}
                        >
                          <span className="fe-remind-card-icon" aria-hidden="true">
                            <RotateCcw size={18} />
                          </span>
                          <span className="fe-remind-card-copy">
                            <strong>补回全部暂停并继续</strong>
                            <small>将 {short(now - clock.pausedAt!)} 计入有效专注</small>
                          </span>
                          <ChevronRight size={16} aria-hidden="true" />
                        </button>
                        {quickBackOffsets.length > 0 && (
                          <div className="fe-remind-quick">
                            <span>从刚才恢复</span>
                            <div className="fe-chips">
                              {quickBackOffsets.map((n) => (
                                <button
                                  key={n}
                                  type="button"
                                  onClick={() => act(() => recover(Date.now() - n * 60000))}
                                >
                                  {n} 分钟前
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="fe-remind-card fe-remind-primary"
                          onClick={() => close()}
                        >
                          <span className="fe-remind-card-icon" aria-hidden="true">
                            <Play size={18} />
                          </span>
                          <span className="fe-remind-card-copy">
                            <strong>仍在专注，继续计时</strong>
                            <small>关闭提醒并继续记录</small>
                          </span>
                          <ChevronRight size={16} aria-hidden="true" />
                        </button>
                        {canTruncatePlanned && (
                          <button
                            type="button"
                            className="fe-remind-card"
                            onClick={() => act(() => settleAt(planned))}
                          >
                            <span className="fe-remind-card-icon" aria-hidden="true">
                              <Clock3 size={18} />
                            </span>
                            <span className="fe-remind-card-copy">
                              <strong>按原计划结束 · {formatHHmm(planned)}</strong>
                              <small>自动截断超时部分并进入结算</small>
                            </span>
                            <ChevronRight size={16} aria-hidden="true" />
                          </button>
                        )}
                        <button
                          type="button"
                          className="fe-remind-card"
                          onClick={() => act(() => finish({ overtime: true }))}
                        >
                          <span className="fe-remind-card-icon" aria-hidden="true">
                            <CheckCircle2 size={18} />
                          </span>
                          <span className="fe-remind-card-copy">
                            <strong>现在结算</strong>
                            <small>立即停止计时并核对本次专注</small>
                          </span>
                          <ChevronRight size={16} aria-hidden="true" />
                        </button>
                      </>
                    )}
                  </div>

                  <div className="fe-remind-custom">
                    <div className="fe-remind-custom-row">
                      <span className="fe-line-label">
                        {paused ? '指定恢复时间' : '指定结束时间'}
                      </span>
                      <div className="fe-time-controls">
                        {spansDays && (
                          <div className="fe-day-toggle" role="group" aria-label="选择日期">
                            {[minDay, nowDay].map((d) => (
                              <button
                                key={d}
                                type="button"
                                aria-pressed={chosenDay === d}
                                onClick={() => {
                                  warn('');
                                  setChosenDay(d);
                                }}
                              >
                                {formatDate(d)}
                              </button>
                            ))}
                          </div>
                        )}
                        <label className="fe-time-pill">
                          <span>{chosenTime || '--:--'}</span>
                          <PlatformTimeInput
                            overlay
                            aria-label={paused ? '实际恢复时间' : '实际结束时间'}
                            value={chosenTime}
                            onChange={(e) => {
                              warn('');
                              if (e.target.value) setChosenTime(e.target.value.slice(0, 5));
                            }}
                          />
                        </label>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="workbench-detail-button focus-slot-save fe-remind-submit"
                      data-invalid={!!problem || undefined}
                      aria-live="polite"
                      disabled={!chosenTime}
                      onClick={() => {
                        const targetDay = spansDays ? chosenDay || nowDay : nowDay;
                        const t = parseLocalDateTime(targetDay, chosenTime);
                        const lowerBound = paused
                          ? Math.floor(clock.pausedAt! / 60000) * 60000
                          : Math.floor(clock.started / 60000) * 60000;
                        const nowMs = Date.now();
                        const clamped = paused ? Math.max(clock.pausedAt!, Math.min(t, nowMs)) : t;
                        if (!Number.isFinite(t) || t < lowerBound || t > nowMs + 59000) {
                          warn(
                            paused
                              ? `请选择 ${formatHHmm(clock.pausedAt!)} – ${formatHHmm(nowMs)} 之间的时间`
                              : `请选择 ${formatHHmm(clock.started)} – ${formatHHmm(nowMs)} 之间的时间`,
                          );
                          return;
                        }
                        if (!paused) {
                          try {
                            const c = pause(clock, nowMs);
                            resize(recordOf({ ...a, clock: c }), clock.started, Math.min(t, nowMs));
                          } catch {
                            warn('请至少保留 1 分钟有效专注');
                            return;
                          }
                        }
                        act(() => (paused ? recover(clamped) : settleAt(Math.min(t, nowMs))));
                      }}
                    >
                      <FogSwap inline compact view={problem}>
                        {problem || (paused ? `从 ${chosenTime} 继续` : `按 ${chosenTime} 结算`)}
                      </FogSwap>
                    </button>
                  </div>
                </div>
              );
            }}
          </MobileSheet>
        )}
        {panel === 'discard' && (
          <AssistantDeleteDialog
            title={a.schedule.title}
            headingText="放弃本次专注？"
            description="专注不足 1 分钟，放弃后不会保存记录。"
            confirmText="放弃记录"
            onSettled={(ok) => {
              open(undefined);
              if (ok) exit('end');
            }}
          />
        )}
        {panel === 'summary' && (
          <MobileSheet
            title="本次专注"
            kind="focus"
            subtitle={null}
            swipeToClose
            dismissDisabled={frozen || busy}
            onDismiss={() => {
              open(undefined);
              if (!frozen) change({ ...a, draft: undefined });
            }}
          >
            {(close) => (
              <div className="focus-summary">
                <FogSwap inline view={String(row.duration)}>
                  <b>{displayTime(row.duration)}</b>
                </FogSwap>
                <p>
                  {row.title || row.scheduleTitle}
                  {row.scheduleId && !attached ? ' · 原日程已移除' : ''}
                </p>
                <div className="fe-review">
                  <button disabled={frozen || busy} onClick={() => edit(true)}>
                    {stamp(row.started).slice(11)} – {stamp(row.ended).slice(11)} · 暂停{' '}
                    {short(row.ended - row.started - row.duration)} {frozen ? '' : ' · 调整 ›'}
                  </button>
                </div>
                {editing && (
                  <FocusEditor
                    initial={row}
                    mode="draft"
                    data={data}
                    onDismiss={() => edit(false)}
                    onSave={async (r) => {
                      change({ ...a, draft: r });
                      warn('');
                    }}
                  />
                )}
                {(attached ? [true, false] : [false]).map((complete) => (
                  <button
                    key={String(complete)}
                    disabled={busy}
                    className="workbench-detail-button me-avatar-action"
                    data-fog-feedback=""
                    data-feedback={choice === complete ? (feedback.phase ?? undefined) : undefined}
                    onClick={() => submit(complete)}
                  >
                    <SaveFeedbackContent
                      feedback={choice === complete ? feedback : { ...feedback, phase: null }}
                      fog
                      onFinished={() => close(() => exit('end'))}
                    >
                      {complete
                        ? a.schedule.reminder?'保存记录并完成提醒':'保存记录并标记日程已完成'
                        : attached
                          ? a.schedule.reminder?'仅保存专注时长（提醒未完）':'仅保存专注时长（日程未完）'
                          : '保存专注记录'}
                    </SaveFeedbackContent>
                  </button>
                ))}
                {problem && <p role="alert">{problem}</p>}
                {(!frozen || busy) && (
                  <button
                    className="focus-abandon"
                    disabled={busy || frozen}
                    onClick={() => confirmDiscard(true)}
                  >
                    放弃本次专注时长
                  </button>
                )}
                {discard && (
                  <AssistantDeleteDialog
                    title={a.schedule.title}
                    headingText="放弃本次专注？"
                    description="本次专注时长将不会保存，日程状态保持不变。"
                    confirmText="放弃记录"
                    onSettled={(ok) => {
                      confirmDiscard(false);
                      if (ok) close(() => exit('end'));
                    }}
                  />
                )}
                {problem && frozen && !busy && (
                  <button className="focus-retry-later" onClick={() => close(() => exit('mini'))}>
                    稍后重试
                  </button>
                )}
              </div>
            )}
          </MobileSheet>
        )}
      </div>
    </>
  );
}

function Digits({ time }: { time: string }) {
  const previous = useRef(time);
  useLayoutEffect(() => {
    previous.current = time;
  }, [time]);
  return (
    <span className="flip-clock" aria-label={time}>
      {Array.from(time, (digit, i) => {
        const old = previous.current[previous.current.length + i - time.length];
        return (
          <span aria-hidden="true" data-old={old} key={time.length - i + digit}>
            <span key={digit} className={old && old !== digit ? 'turn' : ''} data-old={old}>
              {digit}
            </span>
          </span>
        );
      })}
    </span>
  );
}
