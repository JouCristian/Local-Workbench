import { MotionRows } from './MotionRows';
import { FogSwap } from './FogSwap';
import { FlowSwap } from './FlowSwap';
import { useState, useEffect } from 'react';
import {
  Trash2,
  RefreshCw,
  LoaderCircle,
  RotateCcw,
  Check,
  CalendarDays,BellRing,
  Folder,
  Layers,
  SquareCheck,
  Star,
} from 'lucide-react';
import { AssistantDeleteDialog } from './AssistantDeleteDialog';
import { requireClient } from './cloud-auth';
type Entry = { reminder?:string|null;ticket: string; bucket: string; title: string | null; expires: string };
const labels: Record<string, string> = {
  projects: '项目',
  tasks: '任务',
  stages: '阶段',
  schedules: '日程',
  events: '特殊日期',
};
export function Recycle({ refresh }: { refresh?: () => void }) {
  const [rows, set] = useState<Entry[]>(),
    [ids, select] = useState<string[]>([]),
    [busy, lock] = useState(false),
    [note, say] = useState(''),
    [confirm, ask] = useState(false);
  async function run(command: 'restore' | 'purge' | 'list') {
    if (busy) return;
    lock(true);
    say('');
    try {
      const { data, error } = await requireClient().rpc('workbench_bin', {
        command,
        tickets: command === 'list' ? [] : ids,
      });
      if (error)
        throw /^[\u4e00-\u9fff]/.test(error.message)
          ? error.message
          : '操作失败，请检查同步状态后重试';
      set(data as Entry[]);
      select([]);
      if (command === 'restore') {
        refresh?.();
        say('已恢复，正在同步');
      } else if (command === 'purge') say('已彻底删除');
    } catch (e) {
      say(typeof e === 'string' ? e : '无法完成操作，请检查网络后刷新');
    } finally {
      lock(false);
    }
  }

  useEffect(() => {
    void run('list');
  }, []);
  const icons: Record<string, typeof Trash2> = {
    tasks: SquareCheck,
    schedules: CalendarDays,
    projects: Folder,
    stages: Layers,
    events: Star,
  };
  return (
    <div className="me-page me-subpage bin-page" aria-busy={busy}>
      <div className="me-status-banner">
        <span className="me-banner-icon">
          <Trash2 />
        </span>
        <div className="me-banner-copy">
          <strong>
            <FogSwap inline compact view={String(rows?.length)}>
              {rows ? rows.length + ' 条记录' : '云端回收站'}
            </FogSwap>
          </strong>
          <p>删除后保留 30 天，到期自动清除</p>
        </div>
        <button aria-label="刷新回收站" disabled={busy} onClick={() => void run('list')}>
          <FogSwap inline compact view={String(busy)}>
            {busy ? <LoaderCircle /> : <RefreshCw />}
          </FogSwap>
        </button>
      </div>
      <FlowSwap identity={!rows ? 'loading' : rows.length ? 'list' : 'empty'}>
        {rows?.length === 0 && (
          <div className="bin-empty">
            <Trash2 />
            <strong>回收站为空</strong>
            <p>已同步的删除记录会出现在这里</p>
          </div>
        )}
        {!!rows?.length && (
          <>
            <section className="me-section">
              <h2 className="me-section-title">
                最近删除
                <button
                  disabled={busy}
                  onClick={() => select(ids.length ? [] : rows.slice(0, 250).map((r) => r.ticket))}
                >
                  <FogSwap inline compact view={String(!!ids.length) + String(rows.length > 250)}>
                    {ids.length ? '取消选择' : rows.length > 250 ? '选择前 250 条' : '全选'}
                  </FogSwap>
                </button>
              </h2>
              <div className="me-card">
                <MotionRows items={rows} identify={(r) => r.ticket}>
                  {(r) => {
                    const Icon = r.reminder?BellRing:icons[r.bucket] ?? Trash2,
                      yes = ids.includes(r.ticket),
                      days = Math.max(
                        1,
                        Math.ceil((Date.parse(r.expires) - Date.now()) / 86400000),
                      );
                    return (
                      <button
                        className="me-row me-row-interactive bin-row"
                        key={r.ticket}
                        aria-pressed={yes}
                        disabled={busy}
                        onClick={() =>
                          select(yes ? ids.filter((id) => id !== r.ticket) : [...ids, r.ticket])
                        }
                      >
                        <Icon />
                        <span>
                          <strong>{r.title || labels[r.bucket]}</strong>
                          <small>
                            {r.reminder?'提醒事项':labels[r.bucket]} · {days} 天后清除
                          </small>
                        </span>
                        <i>
                          <Check />
                        </i>
                      </button>
                    );
                  }}
                </MotionRows>
              </div>
              <p className="me-section-footer">
                <FogSwap inline compact view={String(ids.length > 250)}>
                  {ids.length > 250
                    ? '一次最多选择 250 条'
                    : '恢复时请一并选择已删除的关联项目和阶段。'}
                </FogSwap>
              </p>
            </section>
            <div className="bin-actions">
              <button
                disabled={busy || !ids.length || ids.length > 250}
                onClick={() => void run('restore')}
              >
                <RotateCcw />
                <FogSwap inline compact view={String(ids.length)}>
                  恢复{ids.length ? '（' + ids.length + '）' : ''}
                </FogSwap>
              </button>
              <button disabled={busy || !ids.length || ids.length > 250} onClick={() => ask(true)}>
                <Trash2 />
                彻底删除
              </button>
            </div>
          </>
        )}
      </FlowSwap>
      <FlowSwap identity={note}>
        {note && (
          <p role="status" className="me-section-footer">
            {note}
          </p>
        )}
      </FlowSwap>
      {confirm && (
        <AssistantDeleteDialog
          headingText="彻底删除所选记录？"
          title={ids.length + ' 条记录'}
          description="删除后所有设备均无法从回收站恢复。"
          onSettled={(ok) => {
            ask(false);
            if (ok) void run('purge');
          }}
        />
      )}
    </div>
  );
}
