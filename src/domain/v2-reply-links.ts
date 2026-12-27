import type { Data, Project, Schedule, Task } from './model';
import type { FocusRecord } from '../data/v2';
import { addDays, localDate } from './dates';

export type EntityLinkMatch = {
  kind: 'task' | 'schedule' | 'project' | 'focus';
  id: string;
  title: string;
  task?: Task;
  schedule?: Schedule;
  project?: Project;
  focusRecord?: FocusRecord;
};

// Strictly block ordinary natural-language words from ever becoming clickable entity links!
const BLOCKED_WORDS = new Set([
  '今天',
  '明天',
  '后天',
  '昨天',
  '前天',
  '今日',
  '明日',
  '本周',
  '下周',
  '本月',
  '上午',
  '下午',
  '晚上',
  '中午',
  '凌晨',
  '全天',
  '日程',
  '任务',
  '项目',
  '提醒',
  '专注',
  '计划',
  '完成',
  '已完成',
  '未完成',
  '取消',
  '跳过',
  '休息',
  '工作',
  '学习',
]);

const FOCUS_CONTEXT_RE =
  /(?:专注记录|有效专注|专注时长|专注投入|这段记录|那段记录|段专注|次专注|补录专注|计时记录|番茄钟记录)/;

function extractDateHint(text: string, today: string): string | null {
  const iso = text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (iso) return iso[1];
  const cn = text.match(/(?:(\d{4})年)?(\d{1,2})月(\d{1,2})日/);
  if (cn) {
    const year = cn[1] || today.slice(0, 4);
    return `${year}-${cn[2].padStart(2, '0')}-${cn[3].padStart(2, '0')}`;
  }
  if (/今天|今日|这下午|今早|今晚/.test(text)) return today;
  if (/昨天|昨日/.test(text)) return addDays(today, -1);
  if (/前天/.test(text)) return addDays(today, -2);
  if (/明天|明日/.test(text)) return addDays(today, 1);
  if (/后天/.test(text)) return addDays(today, 2);
  return null;
}

function extractDurationMinutesHint(text: string): number | null {
  const mins = text.match(/(?:有效专注|专注(?:了|时长)?|共|持续)[：:\s]*(\d{1,4})\s*分钟/);
  if (mins) return Number(mins[1]);
  const hm = text.match(/(\d{1,2})\s*小时(?:\s*(\d{1,2})\s*分钟)?/);
  if (hm) return Number(hm[1]) * 60 + Number(hm[2] || 0);
  return null;
}

function detectContextIntent(
  beforeText: string,
  clauseText: string,
): 'focus' | 'reminder' | 'schedule' | 'project' | 'task' | null {
  const tail = beforeText.slice(-28);
  if (/(?:任务)[：:\s]*$/.test(tail)) return 'task';
  if (/(?:提醒事项|提醒)[：:\s]*$/.test(tail)) return 'reminder';
  if (/(?:日程|安排)[：:\s]*$/.test(tail)) return 'schedule';
  if (/(?:项目)[：:\s]*$/.test(tail)) return 'project';
  if (FOCUS_CONTEXT_RE.test(tail)) return 'focus';
  if (FOCUS_CONTEXT_RE.test(clauseText)) return 'focus';
  if (/提醒事项/.test(beforeText.slice(-48))) return 'reminder';
  return null;
}

function matchFocusRecord(
  norm: string,
  data: Data,
  focusRecords: FocusRecord[],
  context: string,
  today: string,
): FocusRecord | null {
  if (!focusRecords.length) return null;
  let candidates = focusRecords.filter(
    (f) =>
      (f.title ?? '').trim().toLowerCase() === norm ||
      (f.scheduleTitle ?? '').trim().toLowerCase() === norm,
  );
  if (!candidates.length) {
    const taskIds = new Set(
      data.tasks.filter((t) => t.title.trim().toLowerCase() === norm).map((t) => t.id),
    );
    const schedIds = new Set(
      data.schedules.filter((s) => s.title.trim().toLowerCase() === norm).map((s) => s.id),
    );
    candidates = focusRecords.filter(
      (f) =>
        (f.taskId && taskIds.has(f.taskId)) ||
        (f.scheduleId && schedIds.has(f.scheduleId)),
    );
  }
  if (!candidates.length) return null;
  if (candidates.length > 1) {
    const dayHint = extractDateHint(context, today);
    if (dayHint) {
      const dated = candidates.filter(
        (f) =>
          f.minutes.some((m) => m.day === dayHint) ||
          localDate(new Date(f.started)) === dayHint,
      );
      if (dated.length) candidates = dated;
    }
  }
  if (candidates.length > 1) {
    const durHint = extractDurationMinutesHint(context);
    if (durHint != null) {
      const sized = candidates.filter((f) => Math.abs(Math.round(f.duration / 60000) - durHint) <= 1);
      if (sized.length) candidates = sized;
    }
  }
  return [...candidates].sort((a, b) => b.ended - a.ended)[0] ?? null;
}

function pickSchedule(
  schedules: Schedule[],
  norm: string,
  context: string,
  today: string,
  onlyReminder?: boolean,
): Schedule | null {
  let candidates = schedules.filter(
    (s) =>
      s.title.trim().toLowerCase() === norm &&
      (onlyReminder === undefined ? true : onlyReminder ? Boolean(s.reminder) : !s.reminder),
  );
  if (!candidates.length) return null;
  if (candidates.length > 1) {
    const dayHint = extractDateHint(context, today);
    if (dayHint) {
      const dated = candidates.filter((s) => s.date === dayHint);
      if (dated.length) candidates = dated;
    }
  }
  if (candidates.length > 1) {
    const timeHint = context.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
    if (timeHint) {
      const hhmm = `${timeHint[1].padStart(2, '0')}:${timeHint[2]}`;
      const timed = candidates.filter((s) => s.start_time === hhmm);
      if (timed.length) candidates = timed;
    }
  }
  return [...candidates].sort((a, b) => b.date.localeCompare(a.date))[0] ?? null;
}

export function resolveQuotedEntity(
  label: string,
  data: Data,
  options?: {
    focusRecords?: FocusRecord[];
    beforeText?: string;
    context?: string;
    today?: string;
  },
): EntityLinkMatch | null {
  const clean = label.trim();
  if (clean.length < 2 || BLOCKED_WORDS.has(clean)) return null;
  const norm = clean.toLowerCase();
  const today = options?.today ?? localDate();
  const beforeText = options?.beforeText ?? '';
  const context = options?.context ?? beforeText;
  const focusRecords = options?.focusRecords ?? [];

  const intent = detectContextIntent(beforeText, context);

  if (intent === 'focus') {
    const f = matchFocusRecord(norm, data, focusRecords, context, today);
    // When AI explicitly says "专注记录", never mislink to an unrelated Task if no focus record exists!
    return f
      ? { kind: 'focus', id: f.id, title: f.title || f.scheduleTitle || clean, focusRecord: f }
      : null;
  }

  if (intent === 'reminder') {
    const rem = pickSchedule(data.schedules, norm, context, today, true);
    if (rem) return { kind: 'schedule', id: rem.id, title: rem.title, schedule: rem };
  }

  if (intent === 'schedule') {
    const sched = pickSchedule(data.schedules, norm, context, today, false);
    if (sched) return { kind: 'schedule', id: sched.id, title: sched.title, schedule: sched };
  }

  if (intent === 'project') {
    const proj = data.projects.find((p) => p.title.trim().toLowerCase() === norm);
    if (proj) return { kind: 'project', id: proj.id, title: proj.title, project: proj };
  }

  if (intent === 'task') {
    const task = data.tasks.find((t) => t.title.trim().toLowerCase() === norm);
    if (task) return { kind: 'task', id: task.id, title: task.title, task };
  }

  // Default priority: exact task -> exact schedule -> exact project -> exact focus record
  const task = data.tasks.find((t) => t.title.trim().toLowerCase() === norm);
  if (task) return { kind: 'task', id: task.id, title: task.title, task };

  const sched = pickSchedule(data.schedules, norm, context, today);
  if (sched) return { kind: 'schedule', id: sched.id, title: sched.title, schedule: sched };

  const proj = data.projects.find((p) => p.title.trim().toLowerCase() === norm);
  if (proj) return { kind: 'project', id: proj.id, title: proj.title, project: proj };

  const focus = matchFocusRecord(norm, data, focusRecords, context, today);
  if (focus) {
    return {
      kind: 'focus',
      id: focus.id,
      title: focus.title || focus.scheduleTitle || clean,
      focusRecord: focus,
    };
  }

  return null;
}
