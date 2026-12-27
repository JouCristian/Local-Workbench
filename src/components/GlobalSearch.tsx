import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Search,
  ListTodo,
  CalendarDays,
  Bell,
  Folder,
  Timer,
  MapPin,
  History,
  X,
} from 'lucide-react';
import { useStore } from '../state';
import { useV2 } from '../v2-state';
import { activeData, uniqueSchedules } from '../domain/records';
import { formatDate } from '../presentation/view';
import { scheduleTime } from '../domain/dates';
import { formatMinutesLabel, isPointReminder } from '../domain/v2-planning';
import { appleEase, useMotionPreference } from './motion';
import type { EditorSpec } from './Editor';

type SearchHit = {
  id: string;
  category: '任务' | '日程' | '提醒' | '项目' | '专注';
  title: string;
  subtitle: string;
  onOpen: () => void;
};

export function GlobalSearch({
  open,
  close,
  edit,
  onSelectProject,
  onOpenFocus,
}: {
  open: boolean;
  close: () => void;
  edit: (spec: EditorSpec) => void;
  onSelectProject: (id: string) => void;
  onOpenFocus: () => void;
}) {
  const { data: allData } = useStore();
  const { focusRecords, recentSearches, pushRecentSearch } = useV2();
  const data = activeData(allData);
  const reduced = useMotionPreference();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (!open) return;
    setActiveIndex(0);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => {
      cancelAnimationFrame(frame);
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  const hits = useMemo<SearchHit[]>(() => {
    const q = query.trim().toLowerCase();
    const out: SearchHit[] = [];
    if (!q) {
      // Show recent active tasks, upcoming schedules, and focus sessions when query is empty
      for (const t of data.tasks.filter((x) => x.status !== 'done').slice(0, 4)) {
        out.push({
          id: `t:${t.id}`,
          category: '任务',
          title: t.title,
          subtitle: t.due_date ? `截止 ${formatDate(t.due_date)}` : '未设置截止',
          onOpen: () => edit({ table: 'tasks', record: t }),
        });
      }
      for (const s of uniqueSchedules(data.schedules).slice(0, 4)) {
        out.push({
          id: `s:${s.id}`,
          category: isPointReminder(s) ? '提醒' : '日程',
          title: s.title,
          subtitle: `${formatDate(s.date)} ${scheduleTime(s)}${s.place ? ` · ${s.place}` : ''}`,
          onOpen: () => edit({ table: 'schedules', record: s }),
        });
      }
      return out;
    }

    for (const p of data.projects) {
      if (`${p.title} ${p.notes}`.toLowerCase().includes(q)) {
        out.push({
          id: `p:${p.id}`,
          category: '项目',
          title: p.title,
          subtitle: p.notes ? p.notes.slice(0, 48) : '项目',
          onOpen: () => onSelectProject(p.id),
        });
      }
    }

    for (const t of allData.tasks) {
      if (`${t.title} ${t.notes}`.toLowerCase().includes(q)) {
        out.push({
          id: `t:${t.id}`,
          category: '任务',
          title: t.title,
          subtitle: [
            t.archived_at ? '已归档' : t.status === 'done' ? '已完成' : '进行中/待办',
            t.due_date ? `截止 ${formatDate(t.due_date)}` : '',
            t.notes ? t.notes.slice(0, 32) : '',
          ]
            .filter(Boolean)
            .join(' · '),
          onOpen: () => edit({ table: 'tasks', record: t }),
        });
      }
    }

    for (const s of uniqueSchedules(allData.schedules)) {
      if (`${s.title} ${s.notes} ${s.place ?? ''} ${s.address ?? ''}`.toLowerCase().includes(q)) {
        out.push({
          id: `s:${s.id}`,
          category: isPointReminder(s) ? '提醒' : '日程',
          title: s.title,
          subtitle: [
            `${formatDate(s.date)} ${scheduleTime(s)}`,
            s.place ? `地点：${s.place}` : '',
            s.notes ? s.notes.slice(0, 28) : '',
          ]
            .filter(Boolean)
            .join(' · '),
          onOpen: () => edit({ table: 'schedules', record: s }),
        });
      }
    }

    for (const f of focusRecords) {
      const label = f.title || f.scheduleTitle || '自由专注';
      if (label.toLowerCase().includes(q)) {
        const day = f.minutes[0]?.day ?? '';
        out.push({
          id: `f:${f.id}`,
          category: '专注',
          title: label,
          subtitle: `${day ? formatDate(day) : ''} · 有效专注 ${formatMinutesLabel(Math.round(f.duration / 60000))}`,
          onOpen: onOpenFocus,
        });
      }
    }

    return out.slice(0, 30);
  }, [query, data, allData.tasks, allData.schedules, focusRecords, edit, onSelectProject, onOpenFocus]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, hits.length]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((i) => (hits.length ? (i + 1) % hits.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((i) => (hits.length ? (i - 1 + hits.length) % hits.length : 0));
      } else if (e.key === 'Enter' && hits[activeIndex]) {
        e.preventDefault();
        if (query.trim()) pushRecentSearch(query.trim());
        const target = hits[activeIndex];
        close();
        target.onOpen();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, hits, activeIndex, query, close, pushRecentSearch]);

  const iconFor = (cat: SearchHit['category']) => {
    if (cat === '任务') return <ListTodo size={15} />;
    if (cat === '日程') return <CalendarDays size={15} />;
    if (cat === '提醒') return <Bell size={15} />;
    if (cat === '项目') return <Folder size={15} />;
    return <Timer size={15} />;
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="search-palette-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduced ? 0 : 0.16, ease: appleEase }}
          onClick={(e) => {
            if (e.target === e.currentTarget) close();
          }}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="全局搜索"
            className="search-palette"
            initial={reduced ? { opacity: 1 } : { opacity: 0, y: -12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, y: -8, scale: 0.98 }}
            transition={{ duration: reduced ? 0 : 0.18, ease: appleEase }}
          >
            <div className="search-palette-input">
              <Search size={18} />
              <input
                ref={inputRef}
                aria-label="全局搜索工作台"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索任务、日程、提醒、项目、专注记录、备注或地点…"
              />
              {query && (
                <button
                  type="button"
                  className="icon-button"
                  aria-label="清空搜索"
                  onClick={() => setQuery('')}
                >
                  <X size={15} />
                </button>
              )}
              <kbd>ESC</kbd>
            </div>

            {!query && recentSearches.length > 0 && (
              <div style={{ padding: '8px 14px 4px', display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                <span className="item-meta" style={{ fontSize: '0.76rem' }}>
                  <History size={12} /> 最近搜索：
                </span>
                {recentSearches.slice(0, 6).map((term) => (
                  <button
                    key={term}
                    type="button"
                    className="text-button"
                    style={{ padding: '2px 8px', fontSize: '0.78rem', background: 'var(--canvas)' }}
                    onClick={() => setQuery(term)}
                  >
                    {term}
                  </button>
                ))}
              </div>
            )}

            <div className="search-palette-results stable-scroll">
              {hits.map((hit, idx) => (
                <button
                  key={hit.id}
                  type="button"
                  className={`search-palette-item ${idx === activeIndex ? 'is-active' : ''}`}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => {
                    if (query.trim()) pushRecentSearch(query.trim());
                    close();
                    hit.onOpen();
                  }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                    {iconFor(hit.category)}
                    <span style={{ minWidth: 0 }}>
                      <span className="item-title" style={{ display: 'block' }}>
                        {hit.title}
                      </span>
                      <span className="item-meta" style={{ fontSize: '0.78rem' }}>
                        {hit.subtitle.includes('地点：') && <MapPin size={11} />}
                        {hit.subtitle}
                      </span>
                    </span>
                  </span>
                  <span className="search-palette-cat">{hit.category}</span>
                </button>
              ))}
              {!hits.length && (
                <div style={{ padding: 28, textAlign: 'center', color: 'var(--text-2)' }}>
                  没有找到与「{query}」匹配的记录
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
