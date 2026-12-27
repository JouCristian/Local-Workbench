import { useState } from 'react';
import { ChevronRight, RefreshCw, RotateCcw, Trash2 } from 'lucide-react';
import { Confirm } from '../components/Modal';
import { sessionInvoke } from '../data/session';

type Entry = { ticket: string; bucket: string; title: string | null; expires: string };
const labels: Record<string, string> = {
  projects: '项目',
  tasks: '任务',
  stages: '阶段',
  schedules: '日程',
  events: '特殊日期',
};

export function Recycle({
  refresh,
  suppressError,
}: {
  refresh?: () => void;
  suppressError?: string | null;
}) {
  const [rows, set] = useState<Entry[]>(),
    [ids, select] = useState<string[]>([]),
    [busy, lock] = useState(false),
    [note, say] = useState(''),
    [isError, setIsError] = useState(false),
    [confirm, ask] = useState(false);

  async function run(command: 'restore' | 'purge' | 'list') {
    if (busy) return;
    lock(true);
    say('');
    setIsError(false);
    try {
      set(
        await sessionInvoke<Entry[]>('cloud_recycle', {
          command,
          tickets: command === 'list' ? [] : ids,
        }),
      );
      select([]);
      if (command === 'restore') {
        refresh?.();
        say('已恢复并触发同步');
      } else if (command === 'purge') {
        say('已彻底删除');
      }
    } catch (e) {
      setIsError(true);
      say(typeof e === 'string' ? e : '无法完成操作，请检查网络后刷新');
    } finally {
      lock(false);
    }
  }

  const visibleNote =
    note && suppressError && note.trim() === suppressError.trim() ? '' : note;

  return (
    <details
      className="recycle-card"
      onToggle={(e) => {
        if (e.currentTarget.open && !rows) void run('list');
      }}
    >
      <summary className="recycle-summary">
        <span className="recycle-summary-title">
          <Trash2 size={15} />
          回收站 · 保留 30 天
          {rows && rows.length > 0 && <span className="badge">{rows.length}</span>}
        </span>
        <ChevronRight size={16} className="recycle-chevron" />
      </summary>
      <div className="recycle-panel">
        <p className="recycle-hint">
          仅保留已同步的删除记录 30 天。恢复时请一并选择已删除的关联项目和阶段。
        </p>
        {rows && rows.length > 0 && (
          <div className="recycle-list">
            {rows.map((r) => (
              <label key={r.ticket} className="recycle-row">
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={ids.includes(r.ticket)}
                  onChange={(e) =>
                    select(
                      e.target.checked
                        ? [...ids, r.ticket]
                        : ids.filter((id) => id !== r.ticket),
                    )
                  }
                />
                <span className="recycle-row-body">
                  <strong>{r.title || labels[r.bucket] || r.bucket}</strong>
                  <small>
                    {labels[r.bucket] ?? r.bucket} · {new Date(r.expires).toLocaleDateString('zh-CN')} 到期
                  </small>
                </span>
              </label>
            ))}
          </div>
        )}
        {rows?.length === 0 && !busy && <p className="recycle-hint">回收站为空</p>}
        {(busy || visibleNote) && (
          <p role="status" className={`recycle-status ${isError && !busy ? 'is-error' : ''}`}>
            {busy ? '正在同步回收站…' : visibleNote}
          </p>
        )}
        <div className="recycle-actions">
          <button type="button" disabled={busy} onClick={() => void run('list')}>
            <RefreshCw size={14} className={busy ? 'v2-spin' : ''} />
            刷新
          </button>
          <button
            type="button"
            disabled={busy || !ids.length || ids.length > 250}
            onClick={() => void run('restore')}
          >
            <RotateCcw size={14} />
            恢复所选（{ids.length}）
          </button>
          <button
            type="button"
            className="recycle-danger"
            disabled={busy || !ids.length || ids.length > 250}
            onClick={() => ask(true)}
          >
            <Trash2 size={14} />
            彻底删除
          </button>
        </div>
        {ids.length > 250 && <p className="recycle-status is-error">一次最多选择 250 条</p>}
      </div>
      {confirm && (
        <Confirm
          title="彻底删除？"
          message="所有设备均无法从回收站恢复。"
          label="彻底删除"
          close={() => ask(false)}
          action={() => run('purge')}
        />
      )}
    </details>
  );
}
