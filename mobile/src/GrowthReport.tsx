import { growthRequest } from './growth-sync';
import { OneStrokeCheck } from './AuthFlow';
import { useEffect, useState } from 'react';
import { Sparkles, Copy, RotateCcw } from 'lucide-react';
import { FogSwap } from './FogSwap';
import { periods, type analyze } from './growth-data';
import { streamDeepSeek, type DeepSeekSession } from './assistant-deepseek';
import { addDays } from '../../src/domain/dates';

type Saved = { pending?: boolean; text: string; stamp: string; signature: string };
type Job = { ctrl: AbortController; phase: string; partial: string };
const jobs = new Map<string, Job>();
export function cancelReports(uid: string) {
  for (const [k, v] of jobs) if (k.startsWith('wb:report:' + uid + ':')) v.ctrl.abort();
}
const updates = new EventTarget();
function read(key: string): Saved | undefined {
  try {
    const report = JSON.parse(localStorage.getItem(key) || 'null');
    if (typeof report?.text === 'string') return report;
  } catch {}
}
type ReportProps = {
  uid: string;
  r: ReturnType<typeof analyze>;
  period: number;
  session?: DeepSeekSession | null;
};
export function Report(props: ReportProps) {
  const label = periods[props.period] + '报';
  return (
    <section className="report">
      <h3>
        <Sparkles />
        AI{' '}
        <FogSwap view={label} compact inline>
          {label}
        </FogSwap>
      </h3>
      <FogSwap compact view={props.period + ':' + props.r.start}>
        <ReportContent {...props} />
      </FogSwap>
    </section>
  );
}
function ReportContent({ uid, r, period, session }: ReportProps) {
  const key = 'wb:report:' + uid + ':' + period + ':' + r.start;
  const title = periods[period] + '报';
  const [saved, save] = useState(() => read(key)),
    [notice, warn] = useState(''),
    [copied, copy] = useState(false),
    [, tick] = useState(0);
  const reportId = period + ':' + r.start;
  useEffect(() => {
    let active = true;
    const cached = read(key);
    void growthRequest(uid, 'report', reportId)
      .then(async (remote) => {
        if (!active || jobs.has(key)) return;
        if (!remote && cached)
          remote = await growthRequest(
            uid,
            'report',
            reportId,
            { ...cached, pending: false },
            true,
          );
        if (cached?.pending && remote && cached.text !== remote.text) {
          warn('本机报告未同步，云端已有其他版本。请复制留存或重新生成。');
          return;
        }
        if (!active || jobs.has(key) || read(key)?.stamp !== cached?.stamp) return;
        if (remote?.text) {
          save(remote);
          localStorage.setItem(key, JSON.stringify(remote));
        } else if (cached) {
          save(undefined);
          localStorage.removeItem(key);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [key]);
  const job = jobs.get(key);
  const metrics = JSON.stringify({
    起始: r.start,
    截至: addDays(r.end, -1),
    日程数: r.summary.events,
    已完成日程: r.summary.finished,
    任务数: r.summary.tasks,
    完成任务: r.summary.checked,
    计划分钟: r.summary.planned,
    实测分钟: r.logged ? r.actual : null,
    已记录天数: r.logged,
    完成计划分钟: r.summary.used,
    延期: r.delays,
    最长连续天数: r.best,
    分类计划分钟: r.categories,
  });
  useEffect(() => {
    const render = (e: Event) => {
      const result = (e as CustomEvent).detail;
      if (result?.saved) save(result.saved);
      if (!result?.settled) warn(result?.error || '');
      tick((n) => n + 1);
    };
    updates.addEventListener(key, render);
    return () => updates.removeEventListener(key, render);
  }, [key]);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => copy(false), 1700);
    return () => clearTimeout(timer);
  }, [copied]);
  async function generate() {
    if (!session || jobs.has(key)) return;
    const ctrl = new AbortController(),
      task = { ctrl, phase: '正在汇总工作台数据', partial: '' };
    jobs.set(key, task);
    const notify = (detail?: { saved?: Saved; error?: string }) =>
      updates.dispatchEvent(new CustomEvent(key, { detail }));
    notify();
    const timer = setTimeout(() => ctrl.abort('timeout'), 90000);
    let frame = 0;
    try {
      const pending = streamDeepSeek(
        session,
        [
          {
            role: 'user',
            content:
              '请根据工作台汇总生成中文' +
              title +
              '。用三个短段落给出成果、时间分配和下一步具体行动。使用纯文本，控制在220字内。未结束的周期只评价已有数据，不把已完成计划时长当作实测工时。不猜测原因。' +
              metrics,
          },
        ],
        ctrl.signal,
        (delta) => {
          task.phase = '正在撰写' + title;
          task.partial += delta;
          if (!frame)
            frame = requestAnimationFrame(() => {
              frame = 0;
              notify();
            });
        },
        { maxTokens: 900 },
      );
      task.phase = '正在分析完成情况';
      const result = await pending;
      ctrl.signal.throwIfAborted();
      const text = result.content?.trim();
      if (!text) throw Error();
      const item = { text, stamp: new Date().toLocaleString('zh-CN'), signature: metrics };

      try {
        localStorage.setItem(key, JSON.stringify({ ...item, pending: true }));
        notify({ saved: item });
      } catch {
        notify({ saved: item, error: '本机存储已满，请复制报告留存' });
      }
      try {
        const saved = await growthRequest(uid, 'report', reportId, item);
        if (!saved?.text) throw Error();
        if (!ctrl.signal.aborted) localStorage.setItem(key, JSON.stringify(item));
      } catch {
        notify({ error: '报告尚未同步到云端' });
      }
    } catch {
      notify({
        error:
          ctrl.signal.aborted && ctrl.signal.reason !== 'timeout'
            ? '已停止生成'
            : '生成未完成，请检查网络或模型设置后重试',
      });
    } finally {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      jobs.delete(key);
      updates.dispatchEvent(new CustomEvent(key, { detail: { settled: true } }));
    }
  }
  return (
    <>
      <small>
        {saved
          ? '生成于 ' +
            saved.stamp +
            (saved.signature !== metrics ? ' · 数据有更新，可重新生成' : '')
          : '生成成果回顾、时间分析与下一步建议。仅发送汇总数字，不含事项名称或备注。'}
      </small>
      <FogSwap view={job?.phase ?? saved?.stamp ?? 'idle'} compact>
        {job && (
          <div role="status">
            <span className="auth-spinner" />
            {job.phase}
          </div>
        )}
        {(job?.partial || saved?.text) && <p>{job?.partial || saved?.text}</p>}
      </FogSwap>
      {notice && <small role="status">{notice}</small>}
      <div className="report-bar" data-copied={copied || undefined}>
        {job ? (
          <button onClick={() => job.ctrl.abort()}>停止生成</button>
        ) : session ? (
          <button onClick={generate}>
            {saved ? (
              <>
                <RotateCcw />
                重新生成
              </>
            ) : (
              '生成' + title
            )}
          </button>
        ) : (
          <a href="#/me/ai">配置 AI 模型</a>
        )}
        {saved && !job && (
          <button
            className="report-copy"
            aria-label={copied ? '已复制' : '复制'}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(saved.text);
                copy(true);
              } catch {
                warn('复制失败，请允许访问剪贴板');
              }
            }}
          >
            <FogSwap inline compact view={String(copied)}>
              {copied ? <OneStrokeCheck /> : <Copy />}
            </FogSwap>
            <FogSwap inline compact view={String(copied)}>
              {copied ? '已复制' : '复制'}
            </FogSwap>
          </button>
        )}
      </div>
    </>
  );
}
