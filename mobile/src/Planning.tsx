import { useState } from 'react';
import type { Task } from '../../src/domain/model';
import { duration } from './day-metrics';
import { level, bufferMinutes } from './planning-rules';
import { requireClient } from './cloud-auth';
import './planning.css';
export function Priority({ task }: { task: Task }) {
  const l = level(task);
  return (
    <span className="plan-priority" data-priority={l}>
      {{ urgent: '紧急', high: '高', medium: '普通', low: '低' }[l]}
      {task.estimated_minutes ? ' · ' + duration(Number(task.estimated_minutes)) : ''}
    </span>
  );
}
const rules = [
  [1440, '提前一天'],
  [60, '提前一小时'],
  [30, '提前半小时'],
  [15, '提前 15 分钟'],
  [5, '提前 5 分钟'],
  [0, '开始时'],
  [-1, '结束未完成'],
] as const;
export function AlertChoices({
  value,
  set,
  exact = true,
}: {
  value: string;
  set: (s: string) => void;
  exact?: boolean;
}) {
  const chosen = value ? value.split(',') : [];
  return (
    <div className="plan-choices">
      {rules.map(([n, label]) => {
        const id = String(n),
          yes = chosen.includes(id);
        return (
          <button
            type="button"
            key={n}
            disabled={!exact && n !== -1}
            aria-pressed={yes}
            onClick={() => set((yes ? chosen.filter((t) => t !== id) : [...chosen, id]).join(','))}
          >
            {label}
          </button>
        );
      })}
      {!exact && <small>没有明确开始时间，仅按时段结束提醒。</small>}
    </div>
  );
}
export function Defaults({
  uid,
  value,
  onSaved,
}: {
  uid: string;
  value: string;
  set?: (s: string) => void;
  onSaved: (s: string) => void;
}) {
  const [draft, change] = useState<string>(),
    [saving, lock] = useState(false),
    [err, error] = useState(''),
    [gap, space] = useState(bufferMinutes);
  return (
    <details className="plan-default">
      <summary>提醒规则与 AI 缓冲时间</summary>
      <p>日程默认提醒 · 可多选</p>
      <fieldset disabled={saving}>
        <AlertChoices value={draft ?? value} set={change} />
      </fieldset>
      <p>任务截止前提醒　紧急 48 小时 · 高 36 小时 · 普通 24 小时 · 低 6 小时</p>
      <label>
        本机 AI 日程间隔
        <select
          value={gap}
          onChange={(e) => {
            space(+e.target.value);
            try {
              localStorage.setItem('wb:plan-buffer', e.target.value);
            } catch {
              error('未能保存间隔');
            }
          }}
        >
          {[0, 5, 10, 15, 20, 30, 45, 60].map((n) => (
            <option key={n} value={n}>
              {n} 分钟
            </option>
          ))}
        </select>
      </label>
      {draft !== undefined && draft !== value && (
        <button
          className="workbench-detail-button"
          disabled={saving}
          onClick={async () => {
            lock(true);
            error('');
            try {
              await requireClient()
                .from('workbench_planner_settings')
                .upsert({ owner_id: uid, alerts: draft })
                .throwOnError();
              onSaved(draft);
              change(undefined);
            } catch {
              error('未能保存，请重试');
            } finally {
              lock(false);
            }
          }}
        >
          {saving ? '保存中…' : '保存提醒规则'}
        </button>
      )}
      {err && <p role="alert">{err}</p>}
    </details>
  );
}
