import { FlowSwap } from './FlowSwap'
import { ledger } from './growth-data';
import { briefContext, resolveBrief } from './brief-context';
import { flushSync } from 'react-dom';
import { ActivityRings } from './Activity';
import { IosSwitch } from './IosSwitch';
import { AssistantDeleteDialog } from './AssistantDeleteDialog';
import {
  useEffect,
  useState,
  useRef,
  useLayoutEffect,useMemo,
  type ReactNode,
  type CSSProperties,
  type PointerEvent,
} from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Sunrise,
  Sparkles,
  Eye,
  EyeOff,
  Clock3,
  CalendarDays,
  GripVertical,
} from 'lucide-react';
import { FogSwap } from './FogSwap';
import type { Schedule, Task } from '../../src/domain/model';
import { addDays, scheduleTime } from '../../src/domain/dates';
import { metrics, duration, type Metrics } from './day-metrics';
import { streamDeepSeek, type DeepSeekSession } from './assistant-deepseek';
import { scopedDemoKey } from './demo-storage';
import { meLinks } from './navigation';
import { prefersReducedMotion } from './preferences';
import './dashboard.css';

const labels = {
  rings: '今日进度',
  brief: '每日简报',
  next: '接下来',
  free: '下一段空闲时间',
  tasks: '今日待办',
  deadlines: '即将截止',
  tomorrow: '明天',
  projects: '正在推进',
};
type ID = keyof typeof labels;
const ids = Object.keys(labels) as ID[];
type Layout = { order: ID[]; hidden: ID[]; ai: boolean };
const defaults: Layout = { order: ids, hidden: [], ai: false };
function read(key: string) {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null');
  } catch {
    return null;
  }
}
function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
function getLayout(key: string): Layout {
  const data = read(key);
  const valid = (x: unknown): ID[] =>
    Array.isArray(x) ? [...new Set(x.filter((k) => ids.includes(k)))] : [];
  return {
    order: [...new Set([...valid(data?.order), ...ids])],
    hidden: valid(data?.hidden),
    ai: data?.ai === true,
  };
}
const toggle = (xs: ID[], id: ID) => (xs.includes(id) ? xs.filter((k) => k !== id) : [...xs, id]);
const layoutKey = (uid?: string) => scopedDemoKey('wb:home:v1', uid);
export function HomeLayout({ uid }: { uid?: string }) {
  const key = layoutKey(uid);
  const [layout, set] = useState(() => getLayout(key));
  const [confirming, confirm] = useState(false);
  const [error, warn] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const positions = useRef(new Map<string, number>());
  const skipFlip = useRef(false);
  const dragGen = useRef(0);
  const drag = useRef<{
    pointerId: number;
    id: ID;
    startY: number;
    dy: number;
    startIndex: number;
    targetIndex: number;
    rects: { id: ID; top: number; height: number; el: HTMLElement }[];
    settleAnim?: Animation;
    commitPending?: () => void;
  } | null>(null);

  function clearDragStyles() {
    const container = list.current;
    if (!container) return;
    delete container.dataset.reordering;
    container.querySelectorAll<HTMLElement>('[data-row]').forEach((el) => {
      el.getAnimations().forEach((a) => a.cancel());
      el.style.transform = '';
      el.style.transition = '';
      delete el.dataset.dragging;
      delete el.dataset.settling;
    });
  }

  function update(v: Layout, animateFlip = true) {
    skipFlip.current = !animateFlip;
    if (animateFlip) {
      list.current
        ?.querySelectorAll<HTMLElement>('[data-row]')
        .forEach((el) => positions.current.set(el.dataset.row!, el.getBoundingClientRect().top));
    } else {
      positions.current.clear();
    }
    set(v);
    warn(!write(key, v));
  }

  useLayoutEffect(() => {
    if (skipFlip.current) {
      skipFlip.current = false;
      clearDragStyles();
      return;
    }
    if (prefersReducedMotion()) return;
    list.current?.querySelectorAll<HTMLElement>('[data-row]').forEach((el) => {
      const y = positions.current.get(el.dataset.row!);
      if (y === undefined) return;
      el.getAnimations().forEach((a) => a.cancel());
      const d = y - el.getBoundingClientRect().top;
      if (d)
        el.animate([{ transform: 'translateY(' + d + 'px)' }, { transform: 'none' }], {
          duration: 390,
          easing: 'cubic-bezier(.22,1,.36,1)',
        });
    });
  }, [layout]);

  function move(i: number, n: number) {
    if (drag.current) return;
    const order = [...layout.order];
    [order[i], order[n]] = [order[n], order[i]];
    update({ ...layout, order }, true);
  }

  function applySiblingShifts(
    rects: { id: ID; top: number; height: number; el: HTMLElement }[],
    startIndex: number,
    targetIndex: number,
  ) {
    const dragHeight = rects[startIndex].height;
    for (let i = 0; i < rects.length; i++) {
      if (i === startIndex) continue;
      const el = rects[i].el;
      if (targetIndex > startIndex && i > startIndex && i <= targetIndex) {
        el.style.transform = `translate3d(0, ${-dragHeight}px, 0)`;
      } else if (targetIndex < startIndex && i >= targetIndex && i < startIndex) {
        el.style.transform = `translate3d(0, ${dragHeight}px, 0)`;
      } else {
        el.style.transform = 'translate3d(0, 0, 0)';
      }
    }
  }

  function startDrag(id: ID, event: PointerEvent<HTMLButtonElement>) {
    if (!event.isPrimary || event.button !== 0) return;
    const container = list.current;
    if (!container) return;
    // Flush any in-flight settle cleanly so rapid consecutive drags never lose order or jump.
    if (drag.current?.settleAnim) {
      const pending = drag.current;
      dragGen.current += 1;
      pending.settleAnim?.cancel();
      drag.current = null;
      if (pending.commitPending) {
        flushSync(() => pending.commitPending!());
      } else {
        clearDragStyles();
      }
    }
    const rows = Array.from(container.querySelectorAll<HTMLElement>('[data-row]'));
    const rects = rows.map((el) => {
      const box = el.getBoundingClientRect();
      return { id: el.dataset.row as ID, top: box.top, height: box.height, el };
    });
    const startIndex = rects.findIndex((r) => r.id === id);
    if (startIndex < 0) return;
    dragGen.current += 1;
    container.dataset.reordering = 'true';
    // Prime every sibling with an explicit translate3d(0,0,0) before pointermove so
    // the very first upward or downward shift always transitions smoothly on WebKit.
    for (let i = 0; i < rects.length; i++) {
      if (i === startIndex) continue;
      rects[i].el.getAnimations().forEach((a) => a.cancel());
      rects[i].el.style.transform = 'translate3d(0, 0, 0)';
    }
    void container.offsetHeight;
    const draggedEl = rects[startIndex].el;
    draggedEl.getAnimations().forEach((a) => a.cancel());
    draggedEl.dataset.dragging = 'true';
    draggedEl.style.transition = 'none';
    draggedEl.style.transform = 'translate3d(0, 0, 0) scale(1.02)';
    drag.current = {
      pointerId: event.pointerId,
      id,
      startY: event.clientY,
      dy: 0,
      startIndex,
      targetIndex: startIndex,
      rects,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveDrag(event: PointerEvent<HTMLButtonElement>) {
    const state = drag.current;
    if (!state || state.pointerId !== event.pointerId || state.settleAnim) return;
    const { rects, startIndex } = state;
    const first = rects[0];
    const last = rects[rects.length - 1];
    const current = rects[startIndex];
    const minDy = first.top - current.top - 10;
    const maxDy = last.top + last.height - (current.top + current.height) + 10;
    const rawDy = event.clientY - state.startY;
    const dy =
      rawDy < minDy
        ? minDy + (rawDy - minDy) * 0.25
        : rawDy > maxDy
          ? maxDy + (rawDy - maxDy) * 0.25
          : rawDy;
    state.dy = dy;
    current.el.style.transform = `translate3d(0, ${dy}px, 0) scale(1.02)`;

    const centerY = current.top + current.height / 2 + dy;
    let nextTarget = startIndex;
    for (let i = 0; i < rects.length; i++) {
      const mid = rects[i].top + rects[i].height / 2;
      if (i > startIndex && centerY >= mid - 2) nextTarget = i;
      else if (i < startIndex && centerY <= mid + 2 && nextTarget === startIndex) {
        nextTarget = i;
        break;
      }
    }
    if (nextTarget !== state.targetIndex) {
      state.targetIndex = nextTarget;
      applySiblingShifts(rects, startIndex, nextTarget);
    }
  }

  function finishDrag(event: PointerEvent<HTMLButtonElement>, cancelled: boolean) {
    const state = drag.current;
    if (!state || state.pointerId !== event.pointerId || state.settleAnim) return;
    const gen = dragGen.current;
    const { rects, startIndex, dy } = state;
    const targetIndex = cancelled ? startIndex : state.targetIndex;
    const dragged = rects[startIndex];
    const destDy =
      targetIndex === startIndex
        ? 0
        : targetIndex > startIndex
          ? rects[targetIndex].top + rects[targetIndex].height - dragged.height - dragged.top
          : rects[targetIndex].top - dragged.top;

    if (cancelled) applySiblingShifts(rects, startIndex, startIndex);

    const commitMove =
      !cancelled && targetIndex !== startIndex
        ? () => {
            const order = [...layout.order];
            const [moved] = order.splice(startIndex, 1);
            order.splice(targetIndex, 0, moved);
            update({ ...layout, order }, false);
          }
        : undefined;

    const finalize = () => {
      if (dragGen.current !== gen) return;
      drag.current = null;
      if (commitMove) commitMove();
      else clearDragStyles();
    };

    const reduced =
      prefersReducedMotion() || document.documentElement.dataset.pageTransition === 'off';
    if (reduced || Math.abs(destDy - dy) < 0.5) {
      finalize();
      return;
    }

    state.commitPending = commitMove;
    dragged.el.dataset.settling = 'true';
    const anim = dragged.el.animate(
      [
        { transform: `translate3d(0, ${dy}px, 0) scale(1.02)` },
        { transform: `translate3d(0, ${destDy}px, 0) scale(1)` },
      ],
      { duration: 240, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'forwards' },
    );
    state.settleAnim = anim;
    void anim.finished.then(finalize, () => {});
  }

  return (
    <div className="dash-settings">
      <p>拖动右侧手柄或点击箭头排序，点击眼睛显示或隐藏模块。</p>
      <div ref={list} className="dash-stack">
        {layout.order.map((id, i) => {
          const hidden = layout.hidden.includes(id);
          return (
            <div data-row={id} key={id} className="dash-setting" data-hidden={hidden || undefined}>
              <button
                type="button"
                aria-label={(hidden ? '显示' : '隐藏') + labels[id]}
                onClick={() => update({ ...layout, hidden: toggle(layout.hidden, id) })}
              >
                <FogSwap inline compact view={String(hidden)}>
                  {hidden ? <EyeOff /> : <Eye />}
                </FogSwap>
              </button>
              <b>{labels[id]}</b>
              <button
                type="button"
                className="dash-step"
                disabled={!i}
                aria-label={'上移' + labels[id]}
                onClick={() => move(i, i - 1)}
              >
                <ArrowUp />
              </button>
              <button
                type="button"
                className="dash-step"
                disabled={i === ids.length - 1}
                aria-label={'下移' + labels[id]}
                onClick={() => move(i, i + 1)}
              >
                <ArrowDown />
              </button>
              <button
                type="button"
                className="dash-drag-handle"
                aria-label={'拖动排序' + labels[id]}
                onPointerDown={(event) => startDrag(id, event)}
                onPointerMove={moveDrag}
                onPointerUp={(event) => finishDrag(event, false)}
                onPointerCancel={(event) => finishDrag(event, true)}
                onLostPointerCapture={(event) => finishDrag(event, false)}
              >
                <GripVertical aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
      <div className="dash-ai">
        AI 个性化建议
        <IosSwitch
          checked={layout.ai}
          label="AI 个性化建议"
          onChange={(ai) => update({ ...layout, ai })}
        />
      </div>
      <p>
        开启后，每天向已配置的 DeepSeek
        发送一次匿名日程时间、优先级、截止与用时信息，不含标题或备注。可能产生 API
        费用。未连接时使用本地建议。
      </p>
      <button className="dash-reset" onClick={() => confirm(true)}>
        恢复默认布局
      </button>
      {confirming && (
        <AssistantDeleteDialog
          kind="layout"
          headingText="恢复默认布局？"
          title="所有模块将重新显示，并恢复默认顺序。"
          description="不会更改 AI 个性化建议设置。"
          confirmText="确认恢复"
          onSettled={(ok) => {
            confirm(false);
            if (ok) update({ ...defaults, ai: layout.ai });
          }}
        />
      )}
      {error && <p role="alert">无法保存布局，请检查浏览器存储空间。</p>}
    </div>
  );
}

function Rings({
  m,
  recorded: _recorded,
  detail = false,
  visit = 0,
}: {
  m: Metrics;
  recorded: boolean;
  detail?: boolean;
  visit?: number;
}) {
  const values = [
    ['日程', m.finished, m.events, '#ff476e'],
    ['任务', m.checked, m.tasks, '#a0e638'],
    ['时间利用', m.used, m.planned, '#32d9ef'],
  ] as const;
  return (
    <div className="dash-rings">
      <ActivityRings key={visit} m={m} />
      <div>
        {values.map(([title, a, b, c], i) => (
          <div key={title} style={{ '--ring': c } as CSSProperties}>
            <span>{title}</span>
            <strong>{b ? Math.round((a / b) * 100) + '%' : i === 2 ? '0%' : '—'}</strong>
            <small>
              {a} / {b} {i === 2 ? '分钟' : i === 1 ? '已完成' : '项'}
            </small>
          </div>
        ))}
      </div>
      {!detail && <ChevronRight />}
    </div>
  );
}
type Day = { day: string; events: Schedule[]; tasks: Task[] };
const pending = new Map<string, Promise<string>>();
const latestBrief=new Map<string,string>()
function daily(key: string, day: string, session: DeepSeekSession, m: Metrics, context: string) {
  const id = JSON.stringify([key,day,context])
  latestBrief.set(key,id)
  const cached = read(key);
  if (cached?.day === day&&cached.context===context) return Promise.resolve(cached.text);
  if (pending.has(id)) return pending.get(id)!;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  const result = streamDeepSeek(
    session,
    [
      {
        role: 'user',
        content:
          '用一句55字内的中文给出具体行动建议。必须原样引用一个未完成编号如[T0]或[S0]，不编造事项或空档。待办字段为编号、优先级、截止日期、截止时间、预计分钟。安排字段为编号、开始、结束、是否完成、状态。优先考虑进行中、临近截止和紧急事项。' +
          JSON.stringify({
            今日详情: JSON.parse(context),
            日程: m.events,
            已完成日程: m.finished,
            任务: m.tasks,
            完成任务: m.checked,
            今日待截止: m.due,
            计划分钟: m.planned,
            已完成分钟: m.used,
          }),
      },
    ],
    controller.signal,
    () => {},
    { maxTokens: 180 },
  )
    .then((r) => r.content?.trim().slice(0, 96) || '')
    .catch(() => '')
    .then((text) => {
      clearTimeout(timer);
      if (text&&latestBrief.get(key)===id) write(key, { day, text, context });
      pending.delete(id);
      return text;
    });
  pending.set(id, result);
  return result;
}
function Brief({
  aiEnabled,day,
  uid,
  active,
  session,
  m,
  tasks,
  upcoming,
  events,
  live,
  now,
}: {
  aiEnabled:boolean;
  day: string;
  uid?: string;
  active: boolean;
  session?: DeepSeekSession | null;
  m: Metrics;
  tasks: Task[];
  events: Schedule[];
  upcoming?: Schedule;
  live: boolean;
  now: Date;
}) {
  const key = scopedDemoKey('wb:brief:ai:'+session?.model, uid);
  const { context, titles, first } = briefContext(day, now, tasks, events, upcoming, live);
  const [advice, set] = useState<{key:string;context:string;text:string}>()
  const [retry,again]=useState(0)
  const cache=useMemo(()=>read(key),[key,context,active])
  const valid=session&&cache?.day===day&&cache.context===context?resolveBrief(cache.text,titles):''
  useEffect(() => {
    if (!active || !session || !Object.keys(titles).length) return;
    let alive = true;
    const debounce=setTimeout(()=>void daily(key, day, session, m, context).then((text) => {
      if (alive) set({ key,context, text });
    }),600);
    return () => {
      clearTimeout(debounce)
      alive = false;
    };
  }, [active, context, key, session?.key, session?.model,retry]);
  const hour = now.getHours();
  const greeting = hour < 6 ? '夜深了' : hour < 12 ? '早上好' : hour < 18 ? '下午好' : '晚上好';
  const left = m.tasks - m.checked,
    remaining = m.events - m.finished;
  const summary =
    !m.tasks && !m.events
      ? upcoming?.reminder?'今天有提醒事项。':'今天还没有安排。'
      : !left && !remaining
        ? '今天的日程和任务都完成了。'
        : [
            m.events ? '日程完成 ' + m.finished + '/' + m.events : '',
            m.tasks ? '任务完成 ' + m.checked + '/' + m.tasks : '',
          ]
            .filter(Boolean)
            .join('，') + '。';
  const dueTask = tasks
    .filter((t) => t.status !== 'done' && t.due_date === day)
    .sort((a, b) => (a.due_time ?? '23:59').localeCompare(b.due_time ?? '23:59'))[0];
  const tip =
    live && upcoming
      ? '正在进行「' + upcoming.title + '」。'
      : m.due
        ? '今天有 ' +
          m.due +
          ' 项任务到期，优先处理「' +
          dueTask.title +
          '」' +
          (dueTask.due_time ? '（' + dueTask.due_time + ' 截止）' : '') +
          '。'
        : upcoming
          ? (upcoming.reminder&&new Date(upcoming.date+'T'+upcoming.start_time)<=now?'待处理提醒「':'接下来是「') + upcoming.title + '」。'
          : left
            ? first
              ? '优先处理「' +
                first.title +
                '」' +
                (first.estimated_minutes ? '，预计 ' + first.estimated_minutes + ' 分钟' : '') +
                '。'
              : '检查今天剩余的待办。'
            : remaining
              ? '回顾今天还未确认完成的日程。'
              : hour >= 18
                ? '可以看看明天的安排了。'
                : '留一点时间给自己。';
  const resolved=advice?.context===context&&advice.key===key?advice:undefined
  const ai=valid||(resolved?resolveBrief(resolved.text,titles):'')
  return (
    <div className="dash-brief">
      <strong>
        {greeting}，{summary}
      </strong>
      <FlowSwap identity={aiEnabled ? ai || (resolved?"retry":"loading") : tip}>
      {!aiEnabled&&<p>{tip}</p>}
      {aiEnabled&&!session&&<p><Sparkles/> 等待连接 AI 模型</p>}
      {session&&!ai&&!!Object.keys(titles).length&&<p role="status"><Sparkles/>{resolved?<button onClick={()=>{set(undefined);try{localStorage.removeItem(key)}catch{}again(n=>n+1)}}>建议生成失败，轻点重试</button>:<span className="point-thinking">正在生成个性化建议…</span>}</p>}
      {session&&!!ai && (
        <p>
          <Sparkles /> {ai}
        </p>
      )}
      </FlowSwap>
    </div>
  );
}

type Props = Day & {
  version?:number;
  uid?: string;
  active: boolean;
  ready: boolean;
  session?: DeepSeekSession | null;
  now: Date;
  live: boolean;
  upcoming?: Schedule;
  tomorrow: Schedule[];
  dueTomorrow: Task[];
  actions: Partial<Record<ID, ReactNode>>;
  populated: Record<'tasks'|'projects'|'deadlines', boolean>;
  blocks: Record<'next' | 'free' | 'tasks' | 'projects' | 'deadlines', ReactNode>;
};
export function Dashboard(p: Props) {
  const { day, uid, now, events, tasks, active, ready, session, live } = p;
  const key = layoutKey(uid);
  const [layout, set] = useState(() => getLayout(key));
  const [visit, setVisit] = useState(0);
  const wasActive = useRef(active);
  useLayoutEffect(() => {
    if (active) {
      set(getLayout(key));
      if (!wasActive.current) setVisit((v) => v + 1);
    }
    wasActive.current = active;
  }, [active, key]);

  const actual = useMemo(()=>uid ? ledger(uid)[day]?.actual : undefined,[uid,day,p.version,active]);
  const m = metrics(day, events, tasks);
  const nextDay = addDays(day, 1);
  // Fuzzy periods keep their label. Sort them ahead of exact events within the same period.
  const orderTime = (s: Schedule) =>
    s.date < nextDay
      ? '00:00'
      : (s.start_time ??
        { morning: '00:01', afternoon: '12:00', evening: '18:00', anytime: '99', exact: '99' }[
          s.period
        ]);
  const tomorrow = [...p.tomorrow].sort((a, b) => orderTime(a).localeCompare(orderTime(b)));
  const first = tomorrow[0];
  const minutes = metrics(nextDay, tomorrow, []).planned;
  const density =
    minutes >= 360 || tomorrow.length >= 6
      ? '紧凑'
      : minutes >= 180 || tomorrow.length >= 3
        ? '适中'
        : '宽松';
  const blocks: Record<ID, ReactNode> = {
    ...p.blocks,
    rings: (
      <a aria-label="查看今日统计" href={meLinks['me-stats'] + '?from=today'}>
        <Rings m={{ ...m, used: actual ?? 0 }} recorded={actual != null} visit={visit} />
      </a>
    ),
    brief: ready && (
      <Brief key={day} aiEnabled={layout.ai} {...p} active={active} m={m} session={layout.ai ? session : null} />
    ),
    tomorrow: now.getHours() >= 18 && ready && (
      <div className="dash-tomorrow">
        <b>
          <Sunrise /> {density} · {tomorrow.length} 项日程
          {minutes > 0 ? ' · 已排 ' + duration(minutes) : ''}
        </b>
        <p>
          <CalendarDays />
          {first
            ? (first.date < nextDay ? '跨天延续' : scheduleTime(first)) + '　' + first.title
            : '暂无日程'}
        </p>
        {p.dueTomorrow.length ? (
          p.dueTomorrow.map((t) => (
            <p key={t.id}>
              <Clock3 />
              {t.due_time || '全天'} 截止　{t.title}
            </p>
          ))
        ) : (
          <p>没有到期任务</p>
        )}
      </div>
    ),
  };
  // Split the visible modules without mutating the user's saved order.
  const populated: Record<ID, boolean> = {
    ...p.populated,
    rings: !!(m.events || m.tasks || actual),
    brief: true,
    next: !!p.upcoming,
    free: !!blocks.free,
    tomorrow: !!(first || p.dueTomorrow.length),
  };
  const visible = layout.order.filter(id => !layout.hidden.includes(id) && blocks[id]);
  const shown = [...visible.filter(id => populated[id]), ...visible.filter(id => !populated[id])];
  return (
    <div className="dash">
      {shown.map((id) => (
        <section key={id} className="dash-block" data-module={id}>
          <header>
            <h2>{id === 'next' && live ? '正在进行' : id==='next'&&p.upcoming?.reminder&&new Date(p.upcoming.date+'T'+p.upcoming.start_time)<=now?'待处理提醒':labels[id]}</h2>
            {p.actions[id]}
          </header>
          <div className="dash-reveal">{blocks[id]}</div>
        </section>
      ))}
      {!shown.length && <p className="workbench-empty">暂无显示内容，点右上角编辑首页。</p>}
    </div>
  );
}
