import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import {
  CalendarDays,
  CheckSquare,
  ChevronRight,
  Clock3,
  Flag,
  FolderKanban,
  Search,
  Sparkles,
  Timer,
  X,
} from 'lucide-react';
import { formatDate, localDate, scheduleTime } from '../../src/domain/dates';
import { priorityLabels, statusLabels, type Data } from '../../src/domain/model';
import type { AgendaEntry } from './AgendaDetail';
import { formatHHmm, subscribeFocusRecords, readFocusRecords, type FocusRecord } from './focus-records';
import { calendarMotionReduced } from './use-calendar-pager';
import './global-search.css';

type FilterKind = 'all' | 'schedule' | 'task' | 'project' | 'focus';

type SearchHit =
  | {
      key: string;
      kind: 'schedule' | 'task' | 'project' | 'event';
      scopeKind: Exclude<FilterKind, 'all'>;
      title: string;
      meta: string;
      snippet?: string;
      score: number;
      sortKey: string;
      entry: AgendaEntry;
    }
  | {
      key: string;
      kind: 'focus';
      scopeKind: 'focus';
      title: string;
      meta: string;
      snippet?: string;
      score: number;
      sortKey: string;
      day: string;
      record: FocusRecord;
    };

const filters: { id: FilterKind; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'schedule', label: '日程' },
  { id: 'task', label: '任务' },
  { id: 'project', label: '项目' },
  { id: 'focus', label: '专注' },
];

const recentKey = (scope: string) => 'wb:global-search-recent:' + scope;

function readRecentQueries(scope: string): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(recentKey(scope)) || '[]');
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string' && !!x.trim()).slice(0, 5) : [];
  } catch {
    return [];
  }
}

function saveRecentQuery(scope: string, q: string): string[] {
  const clean = q.trim();
  if (!clean) return readRecentQueries(scope);
  const next = [clean, ...readRecentQueries(scope).filter((x) => x !== clean)].slice(0, 5);
  try {
    localStorage.setItem(recentKey(scope), JSON.stringify(next));
  } catch {}
  return next;
}

function clearRecentQueries(scope: string) {
  try {
    localStorage.removeItem(recentKey(scope));
  } catch {}
}

function highlight(text: string, term: string) {
  if (!term) return text;
  const idx = text.toLowerCase().indexOf(term);
  if (idx < 0) return text;
  return (
    <>
      {text.slice(0, idx)}
      <mark>{text.slice(idx, idx + term.length)}</mark>
      {text.slice(idx + term.length)}
    </>
  );
}

function snippetFor(text: string | undefined, term: string): string | undefined {
  if (!text || !term) return undefined;
  const idx = text.toLowerCase().indexOf(term);
  if (idx < 0) return undefined;
  const start = Math.max(0, idx - 16);
  const end = Math.min(text.length, idx + term.length + 34);
  return (start > 0 ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '');
}

function matchScore(title: string, extra: string, term: string): number {
  const tl = title.toLowerCase();
  if (tl === term) return 100;
  if (tl.startsWith(term)) return 85;
  if (tl.includes(term)) return 70;
  if (extra.toLowerCase().includes(term)) return 40;
  return 0;
}

export function GlobalSearch({
  data,
  scope,
  today,
  onSelectEntry,
  onSelectFocus,
  onClose,
}: {
  data: Data;
  scope: string;
  today: string;
  onSelectEntry: (entry: AgendaEntry) => void;
  onSelectFocus: (day: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterKind>('all');
  const [recentTerms, setRecentTerms] = useState<string[]>(() => readRecentQueries(scope));
  const [focused, setFocused] = useState(false);

  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const bodyCardRef = useRef<HTMLDivElement>(null);
  const bodyMeasureRef = useRef<HTMLDivElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const scopeTrackRef = useRef<HTMLDivElement>(null);
  const scopeBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [thumb, setThumb] = useState<{ x: number; w: number; ready: boolean }>({
    x: 0,
    w: 0,
    ready: false,
  });
  const closing = useRef(false);
  const term = query.trim().toLowerCase();

  const [tick,bump]=useState(0)
  useEffect(()=>subscribeFocusRecords(scope,()=>bump(n=>n+1)),[scope])
  const focusRecords = useMemo(() => readFocusRecords(scope), [scope,tick]);

  // Compute all matches across scopes once so live scope counts stay accurate and instant.
  const { allMatches, counts, quickItems } = useMemo(() => {
    const quick: SearchHit[] = [];
    if (!term) {
      const upcomingSchedules = data.schedules
        .filter((s) => s.date >= today && !s.completed_at)
        .sort((a, b) => (a.date + (a.start_time ?? '')).localeCompare(b.date + (b.start_time ?? '')))
        .slice(0, 2);
      for (const s of upcomingSchedules) {
        quick.push({
          key: 's:' + s.id,
          kind: 'schedule',
          scopeKind: 'schedule',
          title: s.title,
          meta: `${formatDate(s.date)} · ${scheduleTime(s)}`,
          score: 1,
          sortKey: s.date,
          entry: { kind: 'schedule', item: s },
        });
      }
      const openTasks = data.tasks
        .filter((t) => t.status !== 'done' && !t.archived_at)
        .sort((a, b) => (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999'))
        .slice(0, 2);
      for (const t of openTasks) {
        quick.push({
          key: 't:' + t.id,
          kind: 'task',
          scopeKind: 'task',
          title: t.title,
          meta: [
            statusLabels[t.status],
            t.due_date ? formatDate(t.due_date) + '截止' : '未设截止',
          ].join(' · '),
          score: 1,
          sortKey: t.due_date ?? '',
          entry: { kind: 'deadline', item: t },
        });
      }
      const latestFocus = [...focusRecords].sort((a, b) => b.started - a.started).slice(0, 1);
      for (const rec of latestFocus) {
        const day = localDate(new Date(rec.started));
        const mins = Math.max(1, Math.round(rec.duration / 60000));
        quick.push({
          key: 'f:' + rec.id,
          kind: 'focus',
          scopeKind: 'focus',
          title: rec.title || rec.scheduleTitle || '自由专注',
          meta: `${formatDate(day)} ${formatHHmm(rec.started)} · 专注 ${mins} 分钟`,
          score: 1,
          sortKey: day,
          day,
          record: rec,
        });
      }
      return {
        allMatches: [] as SearchHit[],
        counts: { all: 0, schedule: 0, task: 0, project: 0, focus: 0 } as Record<FilterKind, number>,
        quickItems: quick,
      };
    }

    const list: SearchHit[] = [];
    for (const s of data.schedules) {
      const extra = [s.reminder?'提醒事项':'',s.notes, s.place, s.address, s.date, formatDate(s.date)].filter(Boolean).join(' ');
      const score = matchScore(s.title, extra, term);
      if (!score) continue;
      list.push({
        key: 's:' + s.id,
        kind: 'schedule',
        scopeKind: 'schedule',
        title: s.title,
        meta: [s.reminder?'提醒事项':'',formatDate(s.date), scheduleTime(s), s.place].filter(Boolean).join(' · '),
        snippet: snippetFor(s.notes || s.place || s.address, term),
        score,
        sortKey: s.date + ' ' + (s.start_time ?? '99:99'),
        entry: { kind: 'schedule', item: s },
      });
    }
    for (const e of data.events) {
      const extra = [e.notes, e.date, formatDate(e.date)].filter(Boolean).join(' ');
      const score = matchScore(e.title, extra, term);
      if (!score) continue;
      list.push({
        key: 'e:' + e.id,
        kind: 'event',
        scopeKind: 'schedule',
        title: e.title,
        meta: `${formatDate(e.date)} · ${e.kind === 'rest' ? '休息日' : '固定事件'}`,
        snippet: snippetFor(e.notes, term),
        score,
        sortKey: e.date,
        entry: { kind: e.kind, item: e },
      });
    }
    for (const t of data.tasks) {
      const extra = [t.notes, t.due_date, t.due_date ? formatDate(t.due_date) : '']
        .filter(Boolean)
        .join(' ');
      const score = matchScore(t.title, extra, term);
      if (!score) continue;
      const prio = t.urgency === 'urgent' ? '紧急' : priorityLabels[t.priority];
      list.push({
        key: 't:' + t.id,
        kind: 'task',
        scopeKind: 'task',
        title: t.title,
        meta: [
          t.archived_at ? '已归档' : statusLabels[t.status],
          prio,
          t.due_date ? formatDate(t.due_date) + '截止' : null,
        ]
          .filter(Boolean)
          .join(' · '),
        snippet: snippetFor(t.notes, term),
        score: t.archived_at ? score - 12 : score,
        sortKey: t.due_date ?? '0000',
        entry: { kind: 'deadline', item: t },
      });
    }
    for (const p of data.projects) {
      const score = matchScore(p.title, p.notes ?? '', term);
      if (!score) continue;
      list.push({
        key: 'p:' + p.id,
        kind: 'project',
        scopeKind: 'project',
        title: p.title,
        meta: p.archived_at ? '项目 · 已归档' : '项目',
        snippet: snippetFor(p.notes, term),
        score: p.archived_at ? score - 12 : score,
        sortKey: p.updated_at,
        entry: { kind: 'project', item: p },
      });
    }
    for (const rec of focusRecords) {
      const day = localDate(new Date(rec.started));
      const label = rec.title || rec.scheduleTitle || '自由专注';
      const extra = `${day} ${formatDate(day)} 专注 ${Math.round(rec.duration / 60000)}分钟`;
      const score = matchScore(label, extra, term);
      if (!score) continue;
      const mins = Math.max(1, Math.round(rec.duration / 60000));
      list.push({
        key: 'f:' + rec.id,
        kind: 'focus',
        scopeKind: 'focus',
        title: label,
        meta: `${formatDate(day)} ${formatHHmm(rec.started)}–${formatHHmm(rec.ended)} · ${mins} 分钟`,
        score,
        sortKey: day + ' ' + formatHHmm(rec.started),
        day,
        record: rec,
      });
    }

    list.sort((a, b) => b.score - a.score || b.sortKey.localeCompare(a.sortKey));
    const bucketCounts: Record<FilterKind, number> = {
      all: list.length,
      schedule: 0,
      task: 0,
      project: 0,
      focus: 0,
    };
    for (const item of list) bucketCounts[item.scopeKind]++;

    return { allMatches: list, counts: bucketCounts, quickItems: [] as SearchHit[] };
  }, [data, focusRecords, term, today]);

  const hits = useMemo(
    () => (filter === 'all' ? allMatches : allMatches.filter((h) => h.scopeKind === filter)).slice(0, 36),
    [allMatches, filter],
  );

  const featured = term && hits.length > 0 ? hits[0] : undefined;
  const restHits = featured ? hits.slice(1) : hits;

  // Measure and smoothly glide the active scope pill thumb.
  const syncThumb = useCallback(() => {
    const btn = scopeBtnRefs.current[filter];
    const track = scopeTrackRef.current;
    if (!btn || !track) return;
    setThumb({
      x: btn.offsetLeft,
      w: btn.offsetWidth,
      ready: true,
    });
  }, [filter]);

  useLayoutEffect(() => {
    syncThumb();
  }, [syncThumb, term, counts.all, counts.schedule, counts.task, counts.project, counts.focus]);

  const hasBody = Boolean(term || recentTerms.length > 0 || quickItems.length > 0);
  // Smoothly animate the dropdown body card height via ResizeObserver (Motion Brew choreography).
  useLayoutEffect(() => {
    const card = bodyCardRef.current;
    const inner = bodyMeasureRef.current;
    if (!card || !inner) return;
    const updateHeight = () => {
      if (!hasBody) {
        card.style.height = '0px';
        return;
      }
      const maxH = parseFloat(getComputedStyle(card).maxHeight) || window.innerHeight * 0.56;
      const target = Math.min(inner.scrollHeight, maxH);
      card.style.height = target + 'px';
    };
    updateHeight();
    const ro = new ResizeObserver(updateHeight);
    ro.observe(inner);
    return () => ro.disconnect();
  }, [hasBody, term, filter, hits.length, recentTerms.length, quickItems.length]);

  useLayoutEffect(() => {
    const el = dialog.current!;
    const position = () => {
      const vv = window.visualViewport;
      const pan = vv?.offsetTop ?? 0;
      const safeTop =
        parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--safe-top')) || 0;
      const actualTop = pan + safeTop + 10;
      const avail = (vv?.height ?? window.innerHeight) - safeTop - 22;
      el.style.top = Math.max(actualTop, 14) + 'px';
      el.style.setProperty('--gs-room', Math.max(190, Math.min(avail, window.innerHeight * 0.66)) + 'px');
    };
    position();
    const blockBackground=(event:Event)=>{
      if(event.cancelable&&!(event.target as Element)?.closest?.('.gs-results,.gs-filters,input'))event.preventDefault()
    }
    el.addEventListener('touchmove',blockBackground,{passive:false})
    el.addEventListener('wheel',blockBackground,{passive:false})
    if (!el.open) el.showModal();
    input.current?.focus({ preventScroll: true });
    const onAndroidBack = (e: Event) => {
      e.preventDefault();
      dismiss();
    };
    window.addEventListener('wb-android-back', onAndroidBack);
    window.visualViewport?.addEventListener('resize', position);
    window.visualViewport?.addEventListener('scroll', position);
    window.addEventListener('resize', position);
    return () => {
      window.removeEventListener('wb-android-back', onAndroidBack);
      el.removeEventListener('touchmove',blockBackground)
      el.removeEventListener('wheel',blockBackground)
      window.visualViewport?.removeEventListener('resize', position);
      window.visualViewport?.removeEventListener('scroll', position);
      window.removeEventListener('resize', position);
      if (el.open) el.close();
    };
  }, []);

  useEffect(() => {
    if (resultsRef.current) resultsRef.current.scrollTop = 0;
  }, [term, filter]);

  function dismiss(hit?: SearchHit) {
    if (closing.current) return;
    closing.current = true;
    input.current?.blur();
    if (hit && term) {
      setRecentTerms(saveRecentQuery(scope, query));
    }
    const finish = () => {
      dialog.current?.close();
      onClose();
      if (!hit) return;
      if (hit.kind === 'focus') onSelectFocus(hit.day);
      else onSelectEntry(hit.entry);
    };
    if (calendarMotionReduced()) {
      finish();
      return;
    }
    const el = dialog.current!;
    const easing =
      getComputedStyle(document.documentElement).getPropertyValue('--ease-ios-in-out').trim() ||
      'cubic-bezier(0.65, 0, 0.35, 1)';
    el.dataset.closing = 'true';
    el.animate(
      [
        { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)', filter: 'blur(0px)' },
        { opacity: 0, transform: 'translate3d(0, -16px, 0) scale(0.97)', filter: 'blur(4px)' },
      ],
      { duration: 290, easing, fill: 'forwards' },
    ).onfinish = finish;
  }

  function renderIcon(kind: SearchHit['kind']) {
    switch (kind) {
      case 'schedule':
        return <CalendarDays size={16} aria-hidden="true" />;
      case 'task':
        return <CheckSquare size={16} aria-hidden="true" />;
      case 'project':
        return <FolderKanban size={16} aria-hidden="true" />;
      case 'event':
        return <Flag size={16} aria-hidden="true" />;
      case 'focus':
        return <Timer size={16} aria-hidden="true" />;
    }
  }

  const stageKey = term ? `res:${filter}:${hits.length > 0 ? 'hit' : 'none'}` : `idle:${recentTerms.length}`;

  return (
    <dialog
      ref={dialog}
      aria-label="全局搜索"
      className="global-search-dialog"
      onCancel={(e) => {
        e.preventDefault();
        dismiss();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) dismiss();
      }}
    >
      <div className="gs-stack">
        {/* Top Floating Search Input Pill */}
        <form
          className="gs-bar-card"
          data-focused={focused || undefined}
          onSubmit={(e) => {
            e.preventDefault();
            if (featured) dismiss(featured);
            else input.current?.blur();
          }}
        >
          <span className="gs-bar-icon" data-active={Boolean(term) || undefined} aria-hidden="true">
            <Search size={18} />
          </span>
          <input
            ref={input}
            type="search"
            placeholder="搜索日程、任务、项目、专注记录"
            aria-label="搜索工作台内容"
            value={query}
            maxLength={120}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button
            type="button"
            className="gs-clear"
            data-visible={Boolean(query) || undefined}
            tabIndex={query ? 0 : -1}
            aria-hidden={!query}
            aria-label="清空关键词"
            onClick={() => {
              setQuery('');
              setFilter('all');
              input.current?.focus();
            }}
          >
            清空
          </button>
          <button
            type="button"
            className="gs-close"
            aria-label="关闭搜索"
            onClick={() => dismiss()}
          >
            <X size={17} />
          </button>
        </form>

        {/* Smoothly height-animated dropdown card */}
        <div className="gs-body-card" ref={bodyCardRef} data-empty={!hasBody || undefined}>
          <div className="gs-body-inner" ref={bodyMeasureRef}>
            {/* Gliding Scope Control with live counts — height morph owned by outer .gs-body-card */}
            {term && (
              <div className="gs-filters" role="tablist" aria-label="筛选分类" ref={scopeTrackRef}>
                <span
                  className="gs-filter-thumb"
                  data-ready={thumb.ready || undefined}
                  style={{
                    transform: `translate3d(${thumb.x}px, 0, 0)`,
                    width: thumb.w + 'px',
                  }}
                  aria-hidden="true"
                />
                {filters.map((f) => {
                  const count = counts[f.id];
                  return (
                    <button
                      key={f.id}
                      ref={(node) => {
                        scopeBtnRefs.current[f.id] = node;
                      }}
                      type="button"
                      role="tab"
                      aria-selected={filter === f.id}
                      onClick={() => setFilter(f.id)}
                    >
                      <span>{f.label}</span>
                      <em className="gs-count">{count}</em>
                    </button>
                  );
                })}
              </div>
            )}

            <div className="gs-results" ref={resultsRef}>
              <div key={stageKey} className="gs-stage">
                {!term ? (
                  <>
                    {recentTerms.length > 0 && (
                      <div className="gs-recent-block">
                        <div className="gs-section-head">
                          <span>最近搜索</span>
                          <button
                            type="button"
                            className="gs-text-btn"
                            onClick={() => {
                              clearRecentQueries(scope);
                              setRecentTerms([]);
                            }}
                          >
                            清除
                          </button>
                        </div>
                        <div className="gs-recent-chips">
                          {recentTerms.map((item, idx) => (
                            <button
                              key={item}
                              type="button"
                              className="gs-recent-chip"
                              style={{ '--i': idx } as CSSProperties}
                              onClick={() => {
                                setQuery(item);
                                input.current?.focus();
                              }}
                            >
                              <Clock3 size={13} aria-hidden="true" />
                              <span>{item}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {quickItems.length > 0 && (
                      <div className="gs-quick-block">
                        <div className="gs-section-head">
                          <span>快捷直达</span>
                        </div>
                        <div className="gs-list">
                          {quickItems.map((hit, idx) => (
                            <button
                              key={hit.key}
                              type="button"
                              className="gs-row"
                              style={{ '--i': idx } as CSSProperties}
                              onClick={() => dismiss(hit)}
                            >
                              <span className="gs-row-badge" data-kind={hit.kind}>
                                {renderIcon(hit.kind)}
                              </span>
                              <span className="gs-row-copy">
                                <strong>{hit.title}</strong>
                                <small>{hit.meta}</small>
                              </span>
                              <ChevronRight size={15} className="gs-row-arrow" aria-hidden="true" />
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                ) : !hits.length ? (
                  <div className="gs-empty">
                    <Search size={22} aria-hidden="true" />
                    <strong>未找到匹配记录</strong>
                    <small>试试换个关键词，或切换上方分类</small>
                  </div>
                ) : (
                  <>
                    {featured && (
                      <div className="gs-featured-wrap">
                        <div className="gs-section-head">
                          <span className="gs-featured-label">
                            <Sparkles size={12} aria-hidden="true" />
                            最佳匹配
                          </span>
                        </div>
                        <button
                          type="button"
                          className="gs-featured"
                          onClick={() => dismiss(featured)}
                        >
                          <span className="gs-row-badge" data-kind={featured.kind}>
                            {renderIcon(featured.kind)}
                          </span>
                          <span className="gs-row-copy">
                            <strong>{highlight(featured.title, term)}</strong>
                            <small>{highlight(featured.meta, term)}</small>
                            {featured.snippet && (
                              <span className="gs-row-snippet">
                                {highlight(featured.snippet, term)}
                              </span>
                            )}
                          </span>
                          <ChevronRight size={16} className="gs-row-arrow" aria-hidden="true" />
                        </button>
                      </div>
                    )}

                    {restHits.length > 0 && (
                      <div className="gs-list">
                        {restHits.map((hit, idx) => (
                          <button
                            key={hit.key}
                            type="button"
                            className="gs-row"
                            style={{ '--i': Math.min(idx, 6) } as CSSProperties}
                            onClick={() => dismiss(hit)}
                          >
                            <span className="gs-row-badge" data-kind={hit.kind}>
                              {renderIcon(hit.kind)}
                            </span>
                            <span className="gs-row-copy">
                              <strong>{highlight(hit.title, term)}</strong>
                              <small>{highlight(hit.meta, term)}</small>
                              {hit.snippet && (
                                <span className="gs-row-snippet">
                                  {highlight(hit.snippet, term)}
                                </span>
                              )}
                            </span>
                            <ChevronRight size={15} className="gs-row-arrow" aria-hidden="true" />
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </dialog>
  );
}
