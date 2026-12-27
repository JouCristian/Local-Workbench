import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import {
  Play,
  Pause,
  Timer,
  Hourglass,
  CalendarClock,
  Flame,
  Image as ImageIcon,
  Shuffle,
  Lock,
  Unlock,
  Upload,
  PictureInPicture2,
  Minimize2,
  Square,
  Plus,
  Sparkles,
  Trash2,
  Sun,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { useStore } from '../state';
import { useV2 } from '../v2-state';
import { activeData, uniqueSchedules } from '../domain/records';
import { localDate, scheduleTime } from '../domain/dates';
import {
  beginClock,
  displayClockTime,
  elapsedClockMs,
  finishClock,
  formatHHmm,
  parseLocalDateTime,
  pauseClock,
  readActiveCheckpoint,
  resumeClock,
  saveActiveCheckpoint,
  type ActiveFocusCheckpoint,
  type FocusModeKind,
} from '../domain/v2-focus';
import {
  focusWallpapers,
  loadCustomWallpaperFile,
  pickRandomWallpaper,
  type FocusWallpaper,
} from '../domain/v2-wallpapers';
import { formatMinutesLabel, isPointReminder, scheduleOnDay } from '../domain/v2-planning';
import { formatDate } from '../presentation/view';
import { appleEase, useContentEntrance, useMotionPreference } from '../components/motion';
import { Confirm, Modal } from '../components/Modal';
import { Select } from '../components/Controls';
import { FocusEditorModal } from '../components/FocusEditorModal';
import type { FocusRecord } from '../data/v2';

export function FocusPage({
  activeCheckpoint,
  setActiveCheckpoint,
  immersive,
  setImmersive,
}: {
  activeCheckpoint: ActiveFocusCheckpoint | null;
  setActiveCheckpoint: (cp: ActiveFocusCheckpoint | null) => void;
  immersive: boolean;
  setImmersive: (v: boolean) => void;
}) {
  const entrance = useContentEntrance();
  const reduced = useMotionPreference();
  const { data: allData, colorScheme, notify } = useStore();
  const { focusRecords, focusLaunch, clearFocusLaunch, openAiWithContext } = useV2();
  const data = activeData(allData);
  const today = localDate();

  // Setup state (before session starts)
  const [mode, setMode] = useState<FocusModeKind>('pomodoro');
  const [durationMin, setDurationMin] = useState(25);
  const [pomoWork, setPomoWork] = useState(25);
  const [pomoBreak, setPomoBreak] = useState(5);
  const [pomoLongBreak, setPomoLongBreak] = useState(15);
  const [selectedScheduleId, setSelectedScheduleId] = useState('');
  const [customTitle, setCustomTitle] = useState('');

  // Launch 3-2-1 countdown
  const [launchCount, setLaunchCount] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [controlsDimmed, setControlsDimmed] = useState(false);
  const [wakeLockOn, setWakeLockOn] = useState(true);
  const [scheduleDetailOpen, setScheduleDetailOpen] = useState(false);
  const [wallpaperPickerOpen, setWallpaperPickerOpen] = useState(false);
  const [wallpaperLocked, setWallpaperLocked] = useState(false);
  const [wallpaper, setWallpaper] = useState<FocusWallpaper>(() =>
    pickRandomWallpaper(colorScheme),
  );
  const [customWall, setCustomWall] = useState<{ dataUrl: string; ink: 'light' | 'dark' } | null>(
    null,
  );

  // Settlement / manual edit / abandon / countdown finished modals
  const [settlement, setSettlement] = useState<{
    record: FocusRecord;
    plannedEndMs?: number | null;
  } | null>(null);
  const [editingRecord, setEditingRecord] = useState<FocusRecord | 'manual' | null>(null);
  const [confirmAbandon, setConfirmAbandon] = useState(false);
  const [countdownDonePrompt, setCountdownDonePrompt] = useState(false);
  const [idleAlert, setIdleAlert] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);

  const todaySchedules = useMemo(
    () =>
      uniqueSchedules(data.schedules)
        .filter((s) => !isPointReminder(s) && !s.completed_at && scheduleOnDay(s, today))
        .sort((a, b) => (a.start_time ?? '23:59').localeCompare(b.start_time ?? '23:59')),
    [data.schedules, today],
  );

  // Consume external launch spec (e.g. clicking "开始专注" from task/schedule/dashboard)
  useEffect(() => {
    if (!focusLaunch) return;
    if (focusLaunch.scheduleId) {
      setSelectedScheduleId(focusLaunch.scheduleId);
      setCustomTitle(focusLaunch.title ?? '');
      if (focusLaunch.scheduleEndTime) setMode('schedule');
    } else if (focusLaunch.title) {
      setCustomTitle(focusLaunch.title);
    }
    clearFocusLaunch();
  }, [focusLaunch, clearFocusLaunch]);

  // Restore saved checkpoint on mount
  useEffect(() => {
    if (!activeCheckpoint) {
      const saved = readActiveCheckpoint();
      if (saved) setActiveCheckpoint(saved);
    }
  }, [activeCheckpoint, setActiveCheckpoint]);

  // Broadcast live checkpoint to Tauri floating focus widget & listen to widget pause/resume commands
  useEffect(() => {
    saveActiveCheckpoint(activeCheckpoint);
    void invoke('v2_focus_broadcast', {
      event: 'v2:focus-state',
      payload: activeCheckpoint,
    }).catch(() => {});
  }, [activeCheckpoint]);

  useEffect(() => {
    let unlistenCmd: (() => void) | undefined;
    let unlistenRestore: (() => void) | undefined;
    void listen<{ command: string }>('v2:focus-command', (ev) => {
      if (!activeCheckpoint) return;
      if (ev.payload.command === 'pause') {
        setActiveCheckpoint({
          ...activeCheckpoint,
          clock: pauseClock(activeCheckpoint.clock, Date.now()),
        });
      } else if (ev.payload.command === 'resume') {
        setActiveCheckpoint({
          ...activeCheckpoint,
          clock: resumeClock(activeCheckpoint.clock, Date.now()),
        });
      }
    }).then((fn) => {
      unlistenCmd = fn;
    });
    void listen('v2:focus-restore-main', () => {
      if (readActiveCheckpoint()) setImmersive(true);
    }).then((fn) => {
      unlistenRestore = fn;
    });
    return () => {
      unlistenCmd?.();
      unlistenRestore?.();
    };
  }, [activeCheckpoint, setActiveCheckpoint, setImmersive]);

  // High-precision timestamp tick (never accumulates via setInterval counter!)
  useEffect(() => {
    if (!activeCheckpoint && launchCount === null) return;
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [activeCheckpoint, launchCount]);

  // 3-2-1 Launch countdown
  useEffect(() => {
    if (launchCount === null) return;
    if (launchCount === 0) {
      const t = window.setTimeout(() => {
        setLaunchCount(null);
        commitStartSession();
      }, 420);
      return () => window.clearTimeout(t);
    }
    const t = window.setTimeout(() => setLaunchCount((c) => (c !== null ? c - 1 : null)), 850);
    return () => window.clearTimeout(t);
  }, [launchCount]);

  // Wake Lock while immersive & running
  useEffect(() => {
    const running = Boolean(activeCheckpoint && activeCheckpoint.clock.pausedAt == null);
    if (!wakeLockOn || !running || !('wakeLock' in navigator)) {
      void wakeLockRef.current?.release().catch(() => {});
      wakeLockRef.current = null;
      return;
    }
    let active = true;
    void (navigator as Navigator & { wakeLock: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } })
      .wakeLock.request('screen')
      .then((sentinel) => {
        if (active) wakeLockRef.current = sentinel;
        else void sentinel.release().catch(() => {});
      })
      .catch(() => {});
    return () => {
      active = false;
      void wakeLockRef.current?.release().catch(() => {});
      wakeLockRef.current = null;
    };
  }, [wakeLockOn, activeCheckpoint]);

  // Auto-hide controls in immersive mode after 4s idle
  useEffect(() => {
    if (!immersive) {
      setControlsDimmed(false);
      return;
    }
    let timer = window.setTimeout(() => setControlsDimmed(true), 4000);
    const poke = () => {
      setControlsDimmed(false);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setControlsDimmed(true), 4000);
    };
    window.addEventListener('pointermove', poke, { passive: true });
    window.addEventListener('keydown', poke);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointermove', poke);
      window.removeEventListener('keydown', poke);
    };
  }, [immersive]);

  // Detect countdown finish, Pomodoro transitions, long pause (>30m), or marathon idle (>4h)
  useEffect(() => {
    if (!activeCheckpoint) {
      setIdleAlert('');
      return;
    }
    const elapsed = elapsedClockMs(activeCheckpoint.clock, now);
    if (activeCheckpoint.clock.pausedAt != null) {
      const pausedDur = now - activeCheckpoint.clock.pausedAt;
      if (pausedDur > 30 * 60000) {
        setIdleAlert('已暂停超过 30 分钟，如需继续请恢复计时或结束结算。');
      } else {
        setIdleAlert('');
      }
      return;
    }
    if (elapsed > 4 * 3600000) {
      setIdleAlert('本次专注已持续超过 4 小时，请注意休息并核对是否忘记结束。');
    } else {
      setIdleAlert('');
    }
    if (activeCheckpoint.targetMs > 0 && elapsed >= activeCheckpoint.targetMs) {
      if (activeCheckpoint.mode === 'pomodoro') {
        const phase = activeCheckpoint.pomodoroPhase ?? 'work';
        const round = activeCheckpoint.pomodoroRound ?? 1;
        if (phase === 'work') {
          const isLong = round % 4 === 0;
          const breakMin = isLong
            ? (activeCheckpoint.pomodoroLongBreakMin ?? 15)
            : (activeCheckpoint.pomodoroBreakMin ?? 5);
          notify(`第 ${round} 轮番茄专注完成！进入 ${breakMin} 分钟休息`);
          setActiveCheckpoint({
            ...activeCheckpoint,
            pomodoroPhase: isLong ? 'long_break' : 'short_break',
            targetMs: elapsed + breakMin * 60000,
          });
        } else {
          const workMin = activeCheckpoint.pomodoroWorkMin ?? 25;
          notify(`休息结束，开启第 ${round + 1} 轮番茄专注`);
          setActiveCheckpoint({
            ...activeCheckpoint,
            pomodoroPhase: 'work',
            pomodoroRound: round + 1,
            targetMs: elapsed + workMin * 60000,
          });
        }
      } else if (!countdownDonePrompt) {
        setCountdownDonePrompt(true);
      }
    }
  }, [activeCheckpoint, now, countdownDonePrompt, notify, setActiveCheckpoint]);

  function commitStartSession() {
    const startMs = Date.now();
    const sched = data.schedules.find((s) => s.id === selectedScheduleId);
    const task = sched?.task_id ? data.tasks.find((t) => t.id === sched.task_id) : undefined;
    let targetMs = 0;
    let plannedEndMs: number | null = null;
    if (mode === 'countdown') {
      targetMs = Math.max(1, durationMin) * 60000;
    } else if (mode === 'pomodoro') {
      targetMs = Math.max(5, pomoWork) * 60000;
    } else if (mode === 'schedule' && sched?.end_time) {
      plannedEndMs = parseLocalDateTime(sched.end_date ?? sched.date, sched.end_time);
      targetMs = Math.max(60000, plannedEndMs - startMs);
    }

    if (!wallpaperLocked && !customWall) {
      setWallpaper((prev) => pickRandomWallpaper(colorScheme, prev.id));
    }

    const cp: ActiveFocusCheckpoint = {
      id: crypto.randomUUID(),
      mode,
      clock: beginClock(startMs),
      targetMs,
      scheduleId: sched?.id ?? '',
      taskId: task?.id ?? null,
      projectId: task?.project_id ?? null,
      title: customTitle.trim() || sched?.title || '自由专注',
      scheduleTitle: sched?.title,
      plannedEndMs,
      pomodoroPhase: mode === 'pomodoro' ? 'work' : undefined,
      pomodoroRound: mode === 'pomodoro' ? 1 : undefined,
      pomodoroWorkMin: pomoWork,
      pomodoroBreakMin: pomoBreak,
      pomodoroLongBreakMin: pomoLongBreak,
    };
    setActiveCheckpoint(cp);
    setImmersive(true);
    setCountdownDonePrompt(false);
  }

  function handleEndAndSettle() {
    if (!activeCheckpoint) return;
    const result = finishClock(activeCheckpoint.clock, Date.now());
    const rec: FocusRecord = {
      id: activeCheckpoint.id,
      scheduleId: activeCheckpoint.scheduleId,
      taskId: activeCheckpoint.taskId,
      projectId: activeCheckpoint.projectId,
      title: activeCheckpoint.title,
      scheduleTitle: activeCheckpoint.scheduleTitle,
      source: 'timer',
      started: result.started,
      ended: result.ended,
      duration: result.duration,
      pausedMs: result.pausedMs,
      segments: result.segments,
      minutes: result.minutes,
      original: {
        started: result.started,
        ended: result.ended,
        duration: result.duration,
        pausedMs: result.pausedMs,
        segments: result.segments,
        minutes: result.minutes,
      } as FocusRecord['original'],
    };
    const plannedEnd = activeCheckpoint.plannedEndMs;
    setActiveCheckpoint(null);
    setImmersive(false);
    setCountdownDonePrompt(false);
    void invoke('v2_focus_widget_close').catch(() => {});

    if (result.duration < 60000) {
      notify('本次专注不足 1 分钟，未生成正式记录');
      return;
    }
    setSettlement({ record: rec, plannedEndMs: plannedEnd });
  }

  function handleAbandon() {
    setActiveCheckpoint(null);
    setImmersive(false);
    setConfirmAbandon(false);
    setCountdownDonePrompt(false);
    void invoke('v2_focus_widget_close').catch(() => {});
    notify('已放弃本次专注');
  }

  async function openFloatingClock() {
    let savedPos: { x?: number; y?: number } = {};
    try {
      savedPos = JSON.parse(localStorage.getItem('wb:focus-widget-pos') || '{}');
    } catch {
      /* ignore */
    }
    await invoke('v2_focus_widget_open', {
      alwaysOnTop: true,
      x: savedPos.x ?? null,
      y: savedPos.y ?? null,
    }).catch(() => {});
    setImmersive(false);
  }

  const elapsed = activeCheckpoint ? elapsedClockMs(activeCheckpoint.clock, now) : 0;
  const shownMs =
    activeCheckpoint && activeCheckpoint.targetMs > 0
      ? Math.max(0, activeCheckpoint.targetMs - elapsed)
      : elapsed;
  const paused = Boolean(activeCheckpoint?.clock.pausedAt != null);
  const linkedSched = activeCheckpoint?.scheduleId
    ? data.schedules.find((s) => s.id === activeCheckpoint.scheduleId)
    : undefined;

  const activeBgStyle = customWall
    ? { backgroundImage: `url(${customWall.dataUrl})` }
    : wallpaper.url
      ? { backgroundImage: `url(${wallpaper.url})` }
      : { backgroundImage: wallpaper.gradient };
  const activeInk = customWall ? customWall.ink : wallpaper.ink;

  const todayTotalMin = useMemo(
    () =>
      focusRecords.reduce(
        (sum, r) => sum + r.minutes.filter((m) => m.day === today).reduce((a, b) => a + b.minutes, 0),
        0,
      ),
    [focusRecords, today],
  );

  return (
    <div className="focus-page">
      <motion.div variants={entrance} className="page-heading">
        <div>
          <h1>专注模式</h1>
          <p className="item-meta">
            今日已累计有效专注 {formatMinutesLabel(todayTotalMin)} · 支持沉浸壁纸与桌面悬浮专注时钟
          </p>
        </div>
        <div className="button-group">
          {activeCheckpoint && (
            <>
              <button type="button" className="primary" onClick={() => setImmersive(true)}>
                <Play size={15} /> 返回沉浸专注 ({displayClockTime(shownMs)})
              </button>
              <button type="button" onClick={() => void openFloatingClock()}>
                <PictureInPicture2 size={15} /> 悬浮专注时钟
              </button>
            </>
          )}
          <button type="button" onClick={() => setEditingRecord('manual')}>
            <Plus size={15} /> 手动补录专注
          </button>
        </div>
      </motion.div>

      {/* Mode selection & setup (locked while a session is active) */}
      <motion.section variants={entrance} className="panel" style={{ padding: 18 }}>
        <div className="view-section-heading">
          <h2>{activeCheckpoint ? '当前专注进行中（正式开始后锁定模式）' : '选择专注模式'}</h2>
          <button type="button" className="text-button" onClick={() => setWallpaperPickerOpen(true)}>
            <ImageIcon size={14} /> 壁纸设置（{customWall ? '自定义图片' : wallpaper.name}）
          </button>
        </div>

        <div className="focus-mode-grid">
          {(
            [
              ['stopwatch', '正向计时', '不设上限，自由记录深度投入', Timer],
              ['countdown', '倒计时', '设定目标时长，到点可继续正向计时', Hourglass],
              ['schedule', '日程剩余时间', '绑定今日日程，倒数至计划结束', CalendarClock],
              ['pomodoro', '番茄钟', '专注与休息自动循环，保持节奏', Flame],
            ] as const
          ).map(([id, label, desc, Icon]) => (
            <button
              key={id}
              type="button"
              disabled={Boolean(activeCheckpoint)}
              className={`focus-mode-card ${mode === id ? 'selected' : ''}`}
              onClick={() => setMode(id)}
            >
              <Icon size={20} />
              <strong>{label}</strong>
              <span className="item-meta" style={{ fontSize: '0.8rem' }}>
                {desc}
              </span>
            </button>
          ))}
        </div>

        <div className="form-grid" style={{ marginTop: 16 }}>
          <label className="field">
            <span>专注主题 / 名称</span>
            <input
              aria-label="专注主题"
              disabled={Boolean(activeCheckpoint)}
              placeholder="如 论文撰写 / 计网复习"
              value={customTitle}
              onChange={(e) => setCustomTitle(e.target.value)}
            />
          </label>
          <label className="field">
            <span>关联今日日程（可选）</span>
            <Select
              label="关联今日日程"
              value={selectedScheduleId}
              onChange={(val) => {
                setSelectedScheduleId(val);
                const found = todaySchedules.find((s) => s.id === val);
                if (found && !customTitle) setCustomTitle(found.title);
              }}
              options={[
                { value: '', label: '自由专注（不绑定日程）' },
                ...todaySchedules.map((s) => ({
                  value: s.id,
                  label: `${scheduleTime(s)} · ${s.title}`,
                })),
              ]}
            />
          </label>
        </div>

        {mode === 'countdown' && (
          <div className="button-group" style={{ marginTop: 12 }}>
            {[15, 25, 45, 60, 90, 120].map((m) => (
              <button
                key={m}
                type="button"
                disabled={Boolean(activeCheckpoint)}
                className={durationMin === m ? 'selected primary' : ''}
                onClick={() => setDurationMin(m)}
              >
                {m} 分钟
              </button>
            ))}
            <input
              aria-label="自定义倒计时分钟"
              type="number"
              min={1}
              max={480}
              disabled={Boolean(activeCheckpoint)}
              style={{ width: 82 }}
              value={durationMin}
              onChange={(e) => setDurationMin(Math.max(1, Number(e.target.value) || 25))}
            />
          </div>
        )}

        {mode === 'pomodoro' && (
          <div className="form-grid" style={{ marginTop: 12 }}>
            <label className="field">
              <span>专注（分钟）</span>
              <input
                type="number"
                min={5}
                max={90}
                disabled={Boolean(activeCheckpoint)}
                value={pomoWork}
                onChange={(e) => setPomoWork(Math.max(5, Number(e.target.value) || 25))}
              />
            </label>
            <label className="field">
              <span>短休息 / 长休息（分钟）</span>
              <div className="button-group">
                <input
                  type="number"
                  min={1}
                  max={30}
                  style={{ width: 76 }}
                  disabled={Boolean(activeCheckpoint)}
                  value={pomoBreak}
                  onChange={(e) => setPomoBreak(Math.max(1, Number(e.target.value) || 5))}
                />
                <span>/</span>
                <input
                  type="number"
                  min={5}
                  max={60}
                  style={{ width: 76 }}
                  disabled={Boolean(activeCheckpoint)}
                  value={pomoLongBreak}
                  onChange={(e) => setPomoLongBreak(Math.max(5, Number(e.target.value) || 15))}
                />
              </div>
            </label>
          </div>
        )}

        <div className="button-group" style={{ marginTop: 16 }}>
          {!activeCheckpoint ? (
            <button
              type="button"
              className="primary"
              onClick={() => setLaunchCount(3)}
            >
              <Play size={16} /> 开始专注
            </button>
          ) : (
            <button type="button" className="primary" onClick={() => setImmersive(true)}>
              进入全屏沉浸界面
            </button>
          )}
        </div>
      </motion.section>

      {/* Focus History List */}
      <motion.section variants={entrance} className="panel task-group">
        <div className="section-heading">
          <h2>
            专注记录 <span className="count">{focusRecords.length}</span>
          </h2>
          <button
            type="button"
            className="text-button"
            onClick={() =>
              openAiWithContext({
                kind: 'focus',
                title: '专注记录分析',
                summary: `共 ${focusRecords.length} 条专注记录，今日有效专注 ${formatMinutesLabel(todayTotalMin)}`,
                prompt: '帮我分析最近的专注记录，看看我的有效投入和节奏有什么可以优化的地方。',
              })
            }
          >
            <Sparkles size={14} /> 让 AI 分析专注投入
          </button>
        </div>

        <div className="dash-mini-list">
          {[...focusRecords].sort((a, b) => b.started - a.started).slice(0, 40).map((rec) => {
            const effMin = Math.round(rec.duration / 60000);
            const spanMin = Math.round((rec.ended - rec.started) / 60000);
            const pauseMin = Math.max(0, spanMin - effMin);
            const startDay = localDate(new Date(rec.started));
            const endDay = localDate(new Date(rec.ended));
            return (
              <div key={rec.id} className="dash-mini-item">
                <button
                  type="button"
                  className="item-main"
                  style={{ border: 0, background: 'transparent', padding: 0 }}
                  onClick={() => setEditingRecord(rec)}
                >
                  <span className="item-title">
                    {rec.title || rec.scheduleTitle || '自由专注'}
                    {rec.source === 'manual' && <span className="badge" style={{ marginLeft: 6 }}>补录</span>}
                  </span>
                  <span className="item-meta tabular-nums">
                    <span>
                      {formatDate(startDay)} {formatHHmm(rec.started)} –{' '}
                      {endDay !== startDay ? `${formatDate(endDay)} ` : ''}
                      {formatHHmm(rec.ended)}
                    </span>
                    <strong style={{ color: 'var(--primary)' }}>
                      有效专注 {formatMinutesLabel(effMin)}
                    </strong>
                    {pauseMin > 0 && <span>（跨度 {formatMinutesLabel(spanMin)}，暂停 {formatMinutesLabel(pauseMin)}）</span>}
                  </span>
                </button>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => setEditingRecord(rec)}
                >
                  调整
                </button>
              </div>
            );
          })}
          {!focusRecords.length && (
            <p className="field-hint">还没有专注记录，点击「开始专注」或「手动补录专注」。</p>
          )}
        </div>
      </motion.section>

      {/* 3-2-1 Launch Countdown Overlay (allows minimizing!) */}
      <AnimatePresence>
        {launchCount !== null && (
          <motion.div
            className={`focus-stage-overlay ink-${activeInk}`}
            style={activeBgStyle}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduced ? 0 : 0.28, ease: appleEase }}
          >
            <div className="focus-stage-scrim" />
            <div className="focus-stage-content">
              <p style={{ fontSize: '1rem', opacity: 0.85 }}>{customTitle || '准备开始专注'}</p>
              <motion.div
                key={launchCount}
                className="focus-clock-digits"
                initial={reduced ? { opacity: 1 } : { opacity: 0, scale: 0.82 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 1.12 }}
                transition={{ duration: reduced ? 0 : 0.34, ease: appleEase }}
              >
                {launchCount === 0 ? '开始' : launchCount}
              </motion.div>
              <div className="focus-stage-controls">
                <button
                  type="button"
                  className="focus-glass-btn"
                  onClick={() => {
                    setLaunchCount(null);
                    commitStartSession();
                    setImmersive(false);
                  }}
                >
                  <Minimize2 size={15} /> 最小化并开始
                </button>
                <button
                  type="button"
                  className="focus-glass-btn"
                  onClick={() => setLaunchCount(null)}
                >
                  取消
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Fullscreen Immersive Focus Stage */}
      <AnimatePresence>
        {immersive && activeCheckpoint && (
          <motion.div
            className={`focus-stage-overlay ink-${activeInk}`}
            style={activeBgStyle}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduced ? 0 : 0.3, ease: appleEase }}
          >
            <div className="focus-stage-scrim" />
            <div className="focus-stage-content">
              <button
                type="button"
                className="focus-glass-btn"
                onClick={() => setScheduleDetailOpen(true)}
              >
                {activeCheckpoint.title}
                {activeCheckpoint.mode === 'pomodoro' && (
                  <span>
                    {' '}
                    · 第 {activeCheckpoint.pomodoroRound ?? 1} 轮 (
                    {activeCheckpoint.pomodoroPhase === 'work' ? '专注' : '休息'})
                  </span>
                )}
              </button>

              <div className="focus-clock-digits">{displayClockTime(shownMs)}</div>

              <div className="item-meta" style={{ color: 'inherit', opacity: 0.82 }}>
                <span>{paused ? '已暂停' : '专注进行中'}</span>
                <span>· 已有效专注 {formatMinutesLabel(Math.floor(elapsed / 60000))}</span>
                {activeCheckpoint.clock.pausedMs > 60000 && (
                  <span>· 累计暂停 {formatMinutesLabel(Math.floor(activeCheckpoint.clock.pausedMs / 60000))}</span>
                )}
              </div>

              {idleAlert && (
                <div className="focus-glass-btn" style={{ borderRadius: 10 }}>
                  <AlertTriangle size={15} /> {idleAlert}
                </div>
              )}

              <div className={`focus-stage-controls ${controlsDimmed ? 'is-dimmed' : ''}`}>
                <button
                  type="button"
                  className="focus-glass-btn"
                  onClick={() =>
                    setActiveCheckpoint({
                      ...activeCheckpoint,
                      clock: paused
                        ? resumeClock(activeCheckpoint.clock, Date.now())
                        : pauseClock(activeCheckpoint.clock, Date.now()),
                    })
                  }
                >
                  {paused ? <Play size={16} /> : <Pause size={16} />}
                  {paused ? '继续' : '暂停'}
                </button>
                <button
                  type="button"
                  className="focus-glass-btn"
                  onClick={() => void openFloatingClock()}
                >
                  <PictureInPicture2 size={16} /> 悬浮时钟
                </button>
                <button
                  type="button"
                  className="focus-glass-btn"
                  onClick={() => setImmersive(false)}
                >
                  <Minimize2 size={16} /> 最小化
                </button>
                <button
                  type="button"
                  className="focus-glass-btn"
                  onClick={() => setWakeLockOn((v) => !v)}
                  title="屏幕常亮"
                >
                  <Sun size={16} /> {wakeLockOn ? '常亮开' : '常亮关'}
                </button>
                <button
                  type="button"
                  className="focus-glass-btn"
                  onClick={() => setWallpaperPickerOpen(true)}
                >
                  <ImageIcon size={16} /> 壁纸
                </button>
                <button
                  type="button"
                  className="focus-glass-btn"
                  onClick={handleEndAndSettle}
                >
                  <CheckCircle2 size={16} /> 结束并结算
                </button>
                <button
                  type="button"
                  className="focus-glass-btn"
                  onClick={() => setConfirmAbandon(true)}
                >
                  <Trash2 size={16} /> 放弃
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Countdown Complete Choice Modal */}
      <AnimatePresence>
        {countdownDonePrompt && activeCheckpoint && (
          <Modal title="倒计时已结束" close={() => setCountdownDonePrompt(false)}>
            <div className="confirm-content">
              <CheckCircle2 size={28} className="accent-text" />
              <p>
                目标时长已达成！你可以无缝转为正向计时继续深入，或者现在进入结算保存。
              </p>
            </div>
            <footer className="modal-footer">
              <button
                type="button"
                onClick={() => {
                  setActiveCheckpoint({
                    ...activeCheckpoint,
                    mode: 'stopwatch',
                    targetMs: 0,
                  });
                  setCountdownDonePrompt(false);
                }}
              >
                <Play size={14} /> 继续正向计时
              </button>
              <button type="button" className="primary" onClick={handleEndAndSettle}>
                <Square size={14} /> 进入结算保存
              </button>
            </footer>
          </Modal>
        )}
      </AnimatePresence>

      {/* Schedule Detail Inspection inside Focus */}
      <AnimatePresence>
        {scheduleDetailOpen && activeCheckpoint && (
          <Modal title="专注对象详情" close={() => setScheduleDetailOpen(false)}>
            <div className="editor-body">
              <h3>{activeCheckpoint.title}</h3>
              {linkedSched ? (
                <div className="item-meta" style={{ flexDirection: 'column', alignItems: 'flex-start', marginTop: 8 }}>
                  <span>日程时间：{formatDate(linkedSched.date)} {scheduleTime(linkedSched)}</span>
                  {linkedSched.place && <span>地点：{linkedSched.place}</span>}
                  {linkedSched.notes && <p className="preserve-lines">{linkedSched.notes}</p>}
                </div>
              ) : (
                <p className="field-hint" style={{ marginTop: 8 }}>当前为自由专注，未关联特定日程。</p>
              )}
            </div>
            <footer className="modal-footer">
              <button type="button" className="primary" onClick={() => setScheduleDetailOpen(false)}>
                关闭
              </button>
            </footer>
          </Modal>
        )}
      </AnimatePresence>

      {/* Wallpaper Picker Modal */}
      <AnimatePresence>
        {wallpaperPickerOpen && (
          <Modal title="专注壁纸与氛围" close={() => setWallpaperPickerOpen(false)}>
            <div className="editor-body modal-scroll">
              <div className="button-group" style={{ marginBottom: 12 }}>
                <button
                  type="button"
                  onClick={() => {
                    setCustomWall(null);
                    setWallpaper((prev) => pickRandomWallpaper(colorScheme, prev.id));
                  }}
                >
                  <Shuffle size={14} /> 随机壁纸
                </button>
                <button
                  type="button"
                  className={wallpaperLocked ? 'selected primary' : ''}
                  onClick={() => setWallpaperLocked((v) => !v)}
                >
                  {wallpaperLocked ? <Lock size={14} /> : <Unlock size={14} />}
                  {wallpaperLocked ? '已锁定当前壁纸' : '锁定壁纸'}
                </button>
                <button type="button" onClick={() => fileInputRef.current?.click()}>
                  <Upload size={14} /> 自定义本地图片
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  hidden
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    void loadCustomWallpaperFile(file)
                      .then((res) => {
                        setCustomWall(res);
                        setWallpaperLocked(true);
                        notify('已应用自定义专注壁纸并自动适配文字对比度');
                      })
                      .catch(() => notify('无法读取该图片'));
                  }}
                />
              </div>

              <div className="focus-wall-grid">
                {focusWallpapers.map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    className={`focus-wall-thumb ${!customWall && wallpaper.id === w.id ? 'selected' : ''}`}
                    style={!w.preview ? { backgroundImage: w.gradient } : undefined}
                    onClick={() => {
                      setCustomWall(null);
                      setWallpaper(w);
                    }}
                  >
                    {w.preview && <img src={w.preview} alt={w.name} loading="lazy" />}
                    <span>{w.name}</span>
                  </button>
                ))}
              </div>
            </div>
            <footer className="modal-footer">
              <button type="button" className="primary" onClick={() => setWallpaperPickerOpen(false)}>
                完成
              </button>
            </footer>
          </Modal>
        )}
      </AnimatePresence>

      {/* Abandon Confirmation */}
      <AnimatePresence>
        {confirmAbandon && (
          <Confirm
            title="放弃本次专注"
            label="确认放弃"
            message="放弃后不会保存本次专注记录。确定放弃吗？"
            close={() => setConfirmAbandon(false)}
            action={async () => handleAbandon()}
          />
        )}
      </AnimatePresence>

      {/* Settlement & Record Editor */}
      <AnimatePresence>
        {settlement && (
          <FocusEditorModal
            record={settlement.record}
            plannedEndMs={settlement.plannedEndMs}
            isSettlement
            close={() => setSettlement(null)}
          />
        )}
        {editingRecord && (
          <FocusEditorModal
            record={editingRecord === 'manual' ? null : editingRecord}
            defaultDay={today}
            close={() => setEditingRecord(null)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
