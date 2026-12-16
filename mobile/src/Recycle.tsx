import { useState } from 'react';
import { MobileSheet } from './MobileSheet';
import { AssistantDeleteDialog } from './AssistantDeleteDialog';
import { requireClient } from './cloud-auth';
type Entry = { ticket: string; bucket: string; title: string | null; expires: string };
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
  const content = (
    <div className="recycle-panel">
      <p>仅保留已同步的删除记录 30 天。恢复时请一并选择已删除的关联项目和阶段。</p>
      <div style={{ maxHeight: '40vh', overflowY: 'auto' }}>
        {rows?.map((r) => (
          <label
            key={r.ticket}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              padding: '12px 0',
              overflowWrap: 'anywhere',
            }}
          >
            <input
              type="checkbox"
              disabled={busy}
              checked={ids.includes(r.ticket)}
              onChange={(e) =>
                select(e.target.checked ? [...ids, r.ticket] : ids.filter((id) => id !== r.ticket))
              }
            />
            <span>
              {r.title || labels[r.bucket]}
              <br />
              <small>
                {labels[r.bucket]} · {new Date(r.expires).toLocaleDateString()} 到期
              </small>
            </span>
          </label>
        ))}
      </div>
      {rows?.length === 0 && !busy && <p>回收站为空</p>}
      <p role="status">{busy ? '同步中…' : note}</p>
      <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
        <button disabled={busy} onClick={() => void run('list')}>
          刷新
        </button>
        <button
          disabled={busy || !ids.length || ids.length > 250}
          onClick={() => void run('restore')}
        >
          恢复所选（{ids.length}）
        </button>
        <button
          style={{ color: '#ed514b' }}
          disabled={busy || !ids.length || ids.length > 250}
          onClick={() => ask(true)}
        >
          彻底删除
        </button>
      </div>
      {ids.length > 250 && <p>一次最多选择 250 条</p>}
    </div>
  );

  return (
    <>
      <button
        className="workbench-detail-button"
        onClick={() => {
          set([]);
          void run('list');
        }}
      >
        回收站
      </button>
      {rows && (
        <MobileSheet
          title="回收站"
          subtitle={null}
          onDismiss={() => {
            set(undefined);
            select([]);
          }}
          dismissDisabled={busy}
          sizeKey={String(rows.length)}
          swipeToClose={!busy}
        >
          {content}
        </MobileSheet>
      )}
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
    </>
  );
}
