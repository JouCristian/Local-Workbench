import {
  useEffect,
  useState,
  useRef,
  useLayoutEffect,
  type ReactNode,
  type CSSProperties,
} from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Sunrise,
  Sparkles,
  X,
  Settings2,
  Eye,
  EyeOff,
  Clock3,
  CalendarDays,
} from 'lucide-react';
import type { Schedule, Task } from '../../src/domain/model';
import { addDays, formatDate, scheduleTime } from '../../src/domain/dates';
import { metrics, duration, type Metrics } from './day-metrics';
import { streamDeepSeek, type DeepSeekSession } from './assistant-deepseek';
import { scopedDemoKey } from './demo-storage';
import { FlowSwap } from './FlowSwap';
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
type Layout = { order: ID[]; hidden: ID[]; fold: ID[]; ai: boolean };
const defaults: Layout = { order: ids, hidden: [], fold: [], ai: false };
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
    fold: valid(data?.fold),
    ai: data?.ai === true,
  };
}
const toggle = (xs: ID[], id: ID) => (xs.includes(id) ? xs.filter((k) => k !== id) : [...xs, id]);
const layoutKey = (uid?: string) => scopedDemoKey('wb:home:v1', uid);
const layoutHref = meLinks['me-layout'] + '?from=today';
export function HomeLayout({ uid }: { uid?: string }) {
  const key = layoutKey(uid);
  const [layout, set] = useState(() => getLayout(key));
  const [error, warn] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const positions = useRef(new Map<string, number>());
  function update(v: Layout) {
    list.current
      ?.querySelectorAll<HTMLElement>('[data-row]')
      .forEach((el) => positions.current.set(el.dataset.row!, el.getBoundingClientRect().top));
    set(v);
    warn(!write(key, v));
  }
  useLayoutEffect(() => {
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
    const order = [...layout.order];
    [order[i], order[n]] = [order[n], order[i]];
    update({ ...layout, order });
  }
  return (
    <div className="dash-settings">
      <p>按箭头排序，点眼睛显示或隐藏模块。首页长按可直接编辑。</p>
      <div ref={list} className="dash-stack">
        {layout.order.map((id, i) => {
          const hidden = layout.hidden.includes(id),
            fold = layout.fold.includes(id);
          return (
            <div data-row={id} key={id} className="dash-setting" data-hidden={hidden || undefined}>
              <button
                aria-label={(hidden ? '显示' : '隐藏') + labels[id]}
                onClick={() => update({ ...layout, hidden: toggle(layout.hidden, id) })}
              >
                {hidden ? <EyeOff /> : <Eye />}
              </button>
              <button
                disabled={hidden}
                aria-label={labels[id] + '，' + (fold ? '默认折叠' : '默认展开')}
                onClick={() => update({ ...layout, fold: toggle(layout.fold, id) })}
              >
                <b>{labels[id]}</b>
                <small>
                  {fold ? '默认折叠' : '默认展开'} <ChevronDown />
                </small>
              </button>
              <button disabled={!i} aria-label={'上移' + labels[id]} onClick={() => move(i, i - 1)}>
                <ArrowUp />
              </button>
              <button
                disabled={i === ids.length - 1}
                aria-label={'下移' + labels[id]}
                onClick={() => move(i, i + 1)}
              >
                <ArrowDown />
              </button>
            </div>
          );
        })}
      </div>
      <button
        className="dash-ai"
        role="switch"
        aria-checked={layout.ai}
        onClick={() => update({ ...layout, ai: !layout.ai })}
      >
        AI 个性化建议
        <i />
      </button>
      <p>
        开启后，每天向已配置的 DeepSeek 发送一次日程、任务和计划时长汇总，不含标题或备注。可能产生
        API 费用。未连接时使用本地建议。
      </p>
      <button
        className="dash-reset"
        onClick={() => {
          write(scopedDemoKey('wb:brief:closed', uid), null);
          update({ ...defaults, ai: layout.ai });
        }}
      >
        恢复默认布局
      </button>
      {error && <p role="alert">无法保存布局，请检查浏览器存储空间。</p>}
    </div>
  );
}

function Rings({ m, detail = false }: { m: Metrics; detail?: boolean }) {
  const values = [
    ['日程', m.finished, m.events, '#ff476e'],
    ['任务', m.checked, m.tasks, '#a0e638'],
    ['计划时间', m.used, m.planned, '#32d9ef'],
  ] as const;
  return (
    <div className="dash-rings">
      <svg viewBox="0 0 128 128" aria-hidden="true">
        {values.map(([title, a, b, c], i) => {
          const r = 56 - 15 * i,
            p = b ? a / b : 0;
          return (
            <g key={title} fill="none" stroke={c} strokeWidth="12" transform="rotate(-90 64 64)">
              <circle cx="64" cy="64" r={r} opacity=".17" />
              <circle
                className="dash-arc"
                cx="64"
                cy="64"
                r={r}
                pathLength="1"
                strokeDasharray="1"
                strokeDashoffset={1 - p}
                strokeLinecap="round"
                opacity={p ? 1 : 0}
              />
            </g>
          );
        })}
      </svg>
      <div>
        {values.map(([title, a, b, c], i) => (
          <div key={title} style={{ '--ring': c } as CSSProperties}>
            <span>{title}</span>
            <strong>{b ? Math.round((a / b) * 100) + '%' : '—'}</strong>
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
export function DayDetails({ day, events, tasks }: Day) {
  const m = metrics(day, events, tasks);
  return (
    <div className="dash-settings">
      <p>{formatDate(day, true)}</p>
      <Rings m={m} detail />
      {[
        {
          name: '日程完成度',
          rows: events.map((s) => ({
            title: s.title,
            done: !!s.completed_at,
            time: scheduleTime(s),
          })),
          note: '已跳过和已取消的日程不计入。',
        },
        {
          name: '任务完成度',
          rows: tasks.map((t) => ({
            title: t.title,
            done: t.status === 'done',
            time: t.due_date === day ? '今日截止' : '关联日程',
          })),
          note: '包含今天截止或关联今日日程的任务，同一任务只计一次。',
        },
      ].map((group) => (
        <section key={group.name}>
          <h2>{group.name}</h2>
          <p>{group.note}</p>
          {group.rows.length ? (
            group.rows.map((row, i) => (
              <div className="dash-line" key={i}>
                <span>
                  {row.title}
                  <small>{row.time}</small>
                </span>
                <small>{row.done ? '已完成' : '待完成'}</small>
              </div>
            ))
          ) : (
            <p>今天暂无安排</p>
          )}
        </section>
      ))}
      <section>
        <h2>计划时间利用率</h2>
        <div className="dash-line">
          已完成时段<strong>{duration(m.used)}</strong>
        </div>
        <div className="dash-line">
          计划总时长<strong>{duration(m.planned)}</strong>
        </div>
        <p>
          已完成日程覆盖的分钟数除以计划总分钟数。仅计算有明确起止时间的日程，跨天只计当日，重叠时段合并。未追踪实际用时。没有计划时长时显示「—」。
        </p>
      </section>
    </div>
  );
}

const pending = new Map<string, Promise<string>>();
function daily(key: string, day: string, session: DeepSeekSession, m: Metrics) {
  const id = key + day;
  if (pending.has(id)) return pending.get(id)!;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  const result = streamDeepSeek(
    session,
    [
      {
        role: 'user',
        content:
          '根据今日汇总给一句中文时间安排建议，最多36字，不加标题、格式或数字，不虚构具体事项。' +
          JSON.stringify({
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
      if (text) write(key, { day, text });
      return text;
    });
  pending.set(id, result);
  return result;
}
function Brief({
  day,
  uid,
  session,
  m,
  tasks,
  upcoming,
  live,
  now,
}: {
  day: string;
  uid?: string;
  session?: DeepSeekSession | null;
  m: Metrics;
  tasks: Task[];
  upcoming?: Schedule;
  live: boolean;
  now: Date;
}) {
  const key = scopedDemoKey('wb:brief:ai', uid);
  const [advice, set] = useState('');
  useEffect(() => {
    if (!session || (m.tasks === m.checked && m.events === m.finished)) return;
    let alive = true;
    const stored = read(key);
    if (stored?.day === day && typeof stored.text === 'string') {
      set(stored.text);
      return;
    }
    void daily(key, day, session, m).then((text) => {
      if (alive) set(text);
    });
    return () => {
      alive = false;
    };
  }, [day, key, session?.key, session?.model, m.tasks === m.checked && m.events === m.finished]);
  const hour = now.getHours();
  const greeting = hour < 6 ? '夜深了' : hour < 12 ? '早上好' : hour < 18 ? '下午好' : '晚上好';
  const left = m.tasks - m.checked,
    remaining = m.events - m.finished;
  const summary =
    !m.tasks && !m.events
      ? '今天还没有安排。'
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
          ? '接下来是「' + upcoming.title + '」。'
          : left
            ? '挑一项待办，给它留出一段专注时间。'
            : remaining
              ? '回顾今天还未确认完成的日程。'
              : hour >= 18
                ? '可以看看明天的安排了。'
                : '留一点时间给自己。';
  const ai = session && advice && (left || remaining) ? advice : '';
  return (
    <FlowSwap identity={greeting + summary + tip + ai}>
      <div className="dash-brief">
        <strong>
          {greeting}，{summary}
        </strong>
        <p>{tip}</p>
        {!!ai && (
          <p>
            <Sparkles /> {ai}
          </p>
        )}
      </div>
    </FlowSwap>
  );
}

type Props = Day & {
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
  blocks: Record<'next' | 'free' | 'tasks' | 'projects' | 'deadlines', ReactNode>;
};
export function Dashboard(p: Props) {
  const { day, uid, now, events, tasks, active, ready, session, live } = p;
  const key = layoutKey(uid),
    closedKey = scopedDemoKey('wb:brief:closed', uid);
  const [layout, set] = useState(() => getLayout(key));
  const [fold, collapse] = useState(layout.fold);
  const [closed, close] = useState(() => read(closedKey) === day);
  const held = useRef(false);
  const timer = useRef<number>(0);
  const point = useRef([0, 0]);
  const stop = () => clearTimeout(timer.current);
  useEffect(() => {
    if (active) {
      const value = getLayout(key);
      set(value);
      collapse(value.fold);
      close(read(closedKey) === day);
    }
    return stop;
  }, [active, key, day]);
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
        <Rings m={m} />
      </a>
    ),
    brief: !closed && ready && (
      <Brief
        key={day}
        {...p}
        m={m}
        session={active && layout.ai && !fold.includes('brief') ? session : null}
      />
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
  const shown = layout.order.filter((id) => !layout.hidden.includes(id) && blocks[id]);
  return (
    <div
      className="dash"
      onClickCapture={(e) => {
        if (held.current && e.detail) {
          e.preventDefault();
          e.stopPropagation();
          held.current = false;
        }
      }}
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={(e) => {
        stop();
        held.current = false;
        if (!e.isPrimary || e.button !== 0) return;
        point.current = [e.clientX, e.clientY];
        timer.current = window.setTimeout(() => {
          held.current = true;
          location.hash = layoutHref;
        }, 550);
      }}
      onPointerMove={(e) => {
        if (Math.hypot(e.clientX - point.current[0], e.clientY - point.current[1]) > 9) stop();
      }}
      onPointerCancel={stop}
      onPointerUp={stop}
      onPointerLeave={stop}
    >
      {shown.map((id) => {
        const folded = fold.includes(id);
        const name = id === 'next' && live ? '正在进行' : labels[id];

        return (
          <div key={id} className="dash-block" data-fold={folded || undefined}>
            <header>
              <h2 aria-label={name}>
                <button
                  className="dash-toggle"
                  aria-label={(folded ? '展开' : '折叠') + name}
                  aria-expanded={!folded}
                  onClick={() => collapse(toggle(fold, id))}
                >
                  {name}
                  <ChevronDown />
                </button>
              </h2>
              {!folded && p.actions[id]}
              {id === 'brief' && (
                <button
                  className="dash-close"
                  aria-label="今天关闭简报"
                  onClick={(e) => {
                    write(closedKey, day);
                    const block = e.currentTarget.closest<HTMLElement>('.dash-block');
                    if (!block || prefersReducedMotion()) {
                      close(true);
                      return;
                    }
                    block.inert = true;
                    const height = block.offsetHeight;
                    block.style.overflow = 'clip';
                    const exit = block.animate(
                      [
                        {
                          height: height + 'px',
                          opacity: 1,
                          filter: 'blur(0)',
                          marginBottom: '0px',
                        },
                        { height: '0px', opacity: 0, filter: 'blur(5px)', marginBottom: '-22px' },
                      ],
                      { duration: 360, easing: 'cubic-bezier(.32,.14,.28,1)', fill: 'forwards' },
                    );
                    exit.onfinish = () => close(true);
                  }}
                >
                  <X />
                </button>
              )}
            </header>
            <div className="dash-reveal" inert={folded}>
              <div>{blocks[id]}</div>
            </div>
          </div>
        );
      })}
      <a className="dash-edit" href={layoutHref}>
        <Settings2 />
        编辑首页
      </a>
    </div>
  );
}
