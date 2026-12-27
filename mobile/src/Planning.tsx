import { FogSelect } from './EditorControls';
import { MobileSheet } from './MobileSheet';
import { SaveFeedbackContent, useSaveFeedback } from './SaveFeedback';
import { useRef, useLayoutEffect, useState, type ReactNode } from 'react';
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
export function RuleReveal({ open, children }: { open: boolean; children: ReactNode }) {
  // Keep the departing subtree until the grid track closes, without measuring layout.
  const last = useRef<ReactNode>(null);
  const [rendered, setRendered] = useState(open);
  useLayoutEffect(() => {
    if (open) {
      last.current = children;
      if (!rendered) setRendered(true);
    } else if (
      rendered &&
      (matchMedia('(prefers-reduced-motion: reduce)').matches ||
        document.documentElement.hasAttribute('data-reduced-motion') ||
        document.documentElement.dataset.pageTransition === 'off')
    )
      setRendered(false);
  }, [open, children, rendered]);
  return (
    <div
      className="rule-reveal"
      data-open={open}
      inert={!open}
      onTransitionEnd={(e) => {
        if (e.target === e.currentTarget && e.propertyName === 'grid-template-rows' && !open) {
          last.current = null;
          setRendered(false);
        }
      }}
    >
      <div className="rule-content">{open ? children : rendered ? last.current : null}</div>
    </div>
  );
}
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
            <span aria-hidden="true">{label}</span>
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
  onSaved: (value: string) => void;
}) {
  const [open, show] = useState(false);
  return (
    <>
      <button type="button" className="rule-heading" onClick={() => show(true)}>
        提醒规则与 AI 缓冲时间
      </button>
      {open && <RuleSheet uid={uid} value={value} onSaved={onSaved} dismiss={() => show(false)} />}
    </>
  );
}
function RuleSheet({
  uid,
  value,
  onSaved,
  dismiss,
}: {
  uid: string;
  value: string;
  onSaved: (value: string) => void;
  dismiss: () => void;
}) {
  const [draft, change] = useState<string>();
  const [gap, space] = useState(bufferMinutes);
  const [err, error] = useState('');
  const feedback = useSaveFeedback();
  const locked = feedback.phase !== null;
  return (
    <MobileSheet
      kind="reminder-settings"
      title="提醒规则与 AI 缓冲时间"
      subtitle={null}
      onDismiss={dismiss}
      dismissDisabled={locked}
      swipeToClose
    >
      {(close) => (
        <div className="plan-default">
          <fieldset disabled={locked}>
            <legend>日程默认提醒 · 可多选</legend>
            <AlertChoices value={draft ?? value} set={change} />
            <p>任务截止前提醒　紧急 48 小时 · 高 36 小时 · 普通 24 小时 · 低 6 小时</p>
            <div className="plan-default-row">
              <span>本机 AI 日程间隔</span>
              <FogSelect
                className="plan-default-select"
                aria-label="本机 AI 日程间隔"
                value={gap}
                onChange={(e) => space(Number(e.target.value))}
              >
                {[0, 5, 10, 15, 20, 30, 45, 60].map((n) => (
                  <option key={n} value={n}>
                    {n} 分钟
                  </option>
                ))}
              </FogSelect>
            </div>
          </fieldset>
          {err && <p role="alert">{err}</p>}
          <button
            type="button"
            className="workbench-detail-button me-avatar-action"
            data-feedback={feedback.phase ?? undefined}
            disabled={locked}
            onClick={async () => {
              error('');
              try {
                await feedback.run(async () => {
                  if (draft !== undefined && draft !== value) {
                    await requireClient()
                      .from('workbench_planner_settings')
                      .upsert({ owner_id: uid, alerts: draft })
                      .throwOnError();
                    onSaved(draft);
                  }
                  if (gap !== bufferMinutes()) localStorage.setItem('wb:plan-buffer', String(gap));
                });
              } catch {
                error('未能完成保存，请重试');
              }
            }}
          >
            <SaveFeedbackContent feedback={feedback} onFinished={() => close()}>
              保存
            </SaveFeedbackContent>
          </button>
        </div>
      )}
    </MobileSheet>
  );
}
