import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { Play, Pause, Maximize2, Pin, PinOff, Minimize2, X } from 'lucide-react';
import {
  displayClockTime,
  elapsedClockMs,
  readActiveCheckpoint,
  type ActiveFocusCheckpoint,
} from '../domain/v2-focus';

/**
 * Lightweight standalone Tauri floating focus clock window (`/?window=focus-widget`).
 * Stays in real-time sync with the main window via Tauri events + localStorage checkpoint.
 */
export function FocusWidget() {
  const [cp, setCp] = useState<ActiveFocusCheckpoint | null>(() => readActiveCheckpoint());
  const [now, setNow] = useState(() => Date.now());
  const [pinned, setPinned] = useState(true);
  const [compact, setCompact] = useState(false);

  useEffect(() => {
    const syncStorage = () => setCp(readActiveCheckpoint());
    window.addEventListener('storage', syncStorage);
    let unlisten: (() => void) | undefined;
    void listen<ActiveFocusCheckpoint | null>('v2:focus-state', (ev) => {
      setCp(ev.payload);
    }).then((fn) => {
      unlisten = fn;
    });
    const timer = window.setInterval(() => {
      setNow(Date.now());
      setCp(readActiveCheckpoint());
    }, 250);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('storage', syncStorage);
      unlisten?.();
    };
  }, []);

  // Persist window position when dragged
  useEffect(() => {
    const win = getCurrentWebviewWindow();
    let unlisten: (() => void) | undefined;
    void win.onMoved(({ payload }) => {
      try {
        localStorage.setItem('wb:focus-widget-pos', JSON.stringify({ x: payload.x, y: payload.y }));
      } catch {
        /* ignore */
      }
    }).then((fn) => {
      unlisten = fn;
    });
    return () => unlisten?.();
  }, []);

  const paused = Boolean(cp?.clock.pausedAt != null);
  const elapsed = cp ? elapsedClockMs(cp.clock, now) : 0;
  const shownMs =
    cp && cp.targetMs > 0 ? Math.max(0, cp.targetMs - elapsed) : elapsed;

  async function togglePause() {
    await invoke('v2_focus_broadcast', {
      event: 'v2:focus-command',
      payload: { command: paused ? 'resume' : 'pause' },
    }).catch(() => {});
  }

  async function togglePin() {
    const next = !pinned;
    setPinned(next);
    await invoke('v2_focus_widget_set_top', { alwaysOnTop: next }).catch(() => {});
  }

  async function toggleCompact() {
    const next = !compact;
    setCompact(next);
    await invoke('v2_focus_widget_resize', { compact: next }).catch(() => {});
  }

  async function restoreMain() {
    await invoke('v2_focus_widget_focus_main').catch(() => {});
  }

  async function closeWidget() {
    await invoke('v2_focus_widget_close').catch(() => {});
  }

  return (
    <div
      data-tauri-drag-region
      style={{
        width: '100%',
        height: '100%',
        background: 'var(--surface)',
        color: 'var(--text)',
        border: '1px solid var(--border)',
        borderRadius: 10,
        padding: compact ? '8px 10px' : '10px 14px',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        userSelect: 'none',
        cursor: 'grab',
      }}
    >
      <div
        data-tauri-drag-region
        style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}
      >
        <strong
          className="tabular-nums"
          data-tauri-drag-region
          style={{ fontSize: compact ? '1.25rem' : '1.6rem', lineHeight: 1 }}
        >
          {displayClockTime(shownMs)}
        </strong>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <button
            type="button"
            className="icon-button"
            title={paused ? '继续专注' : '暂停专注'}
            onClick={() => void togglePause()}
          >
            {paused ? <Play size={14} /> : <Pause size={14} />}
          </button>
          <button
            type="button"
            className="icon-button"
            title={pinned ? '取消置顶' : '始终置顶'}
            onClick={() => void togglePin()}
          >
            {pinned ? <Pin size={14} /> : <PinOff size={14} />}
          </button>
          <button
            type="button"
            className="icon-button"
            title={compact ? '展开悬浮窗' : '收缩悬浮窗'}
            onClick={() => void toggleCompact()}
          >
            {compact ? <Maximize2 size={13} /> : <Minimize2 size={13} />}
          </button>
          <button
            type="button"
            className="icon-button"
            title="关闭悬浮时钟"
            onClick={() => void closeWidget()}
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {!compact && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            fontSize: '0.8rem',
            color: 'var(--text-2)',
          }}
        >
          <span
            data-tauri-drag-region
            style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
          >
            {cp ? `${cp.title || '自由专注'}${paused ? ' · 已暂停' : ''}` : '当前未在专注'}
          </span>
          <button
            type="button"
            className="text-button"
            style={{ padding: '2px 6px', fontSize: '0.76rem', minHeight: 24 }}
            onClick={() => void restoreMain()}
          >
            返回专注
          </button>
        </div>
      )}
    </div>
  );
}
