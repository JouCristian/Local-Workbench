import { names } from './assistant-names';
import { createContext } from 'react';
import type { Task, Schedule } from '../../src/domain/model';
import type { FocusRecord } from './focus-records';
import { addDays, localDate } from '../../src/domain/dates';

export const ReplyLinks = createContext<{
  tasks: Task[];
  schedules?: Schedule[];
  focusRecords?: FocusRecord[];
  existing?: (item: Schedule) => void;
  focus?: (record: FocusRecord) => void;
  task: (task: Task) => void;
  schedule: (day?: string, time?: string) => void;
} | null>(null);

type Item = Task | Schedule;
type Candidate = { item: Item; name: string };
type FocusCandidate = { item: FocusRecord; name: string };
const indices = new WeakMap<Item[], Map<string, Candidate[]>>();
const focusIndices = new WeakMap<FocusRecord[], Map<string, FocusCandidate[]>>();

export function taskIndex(rows: Item[]) {
  const cached = indices.get(rows);
  if (cached) return cached;
  const index = new Map<string, Candidate[]>();
  for (const item of rows)
    for (const name of names(item.title)) {
      if (name.length < 3 && name !== item.title) continue;
      const group = index.get(name[0]) ?? [];
      group.push({ item, name });
      index.set(name[0], group);
    }
  indices.set(rows, index);
  return index;
}

export function focusIndex(rows: FocusRecord[]) {
  const cached = focusIndices.get(rows);
  if (cached) return cached;
  const index = new Map<string, FocusCandidate[]>();
  for (const item of rows) {
    const titles = [item.title, item.scheduleTitle].filter((s): s is string => Boolean(s?.trim()));
    const seen = new Set<string>();
    for (const title of titles) {
      for (const name of names(title)) {
        if (name.length < 3 && name !== title) continue;
        if (seen.has(name)) continue;
        seen.add(name);
        const group = index.get(name[0]) ?? [];
        group.push({ item, name });
        index.set(name[0], group);
      }
    }
  }
  focusIndices.set(rows, index);
  return index;
}

const FOCUS_CONTEXT_RE =
  /(?:专注记录|有效专注|专注时长|专注投入|这段记录|那段记录|段专注|次专注|补录专注|计时记录|番茄钟记录)/;

export function hasFocusLinkContext(before: string, surrounding: string): boolean {
  const tail = before.slice(-28);
  if (/(?:任务|日程|安排|提醒事项|提醒|项目)[：:\s]*$/.test(tail)) return false;
  return FOCUS_CONTEXT_RE.test(tail) || FOCUS_CONTEXT_RE.test(surrounding);
}

export function pickFocusRecord(
  candidates: FocusRecord[],
  context: string,
  today = localDate(new Date()),
): FocusRecord | undefined {
  if (!candidates.length) return undefined;
  let pool = candidates;
  if (pool.length > 1) {
    const iso = context.match(/\b(\d{4}-\d{2}-\d{2})\b/)?.[1];
    const cn = context.match(/(?:(\d{4})年)?(\d{1,2})月(\d{1,2})日/);
    const dayHint =
      iso ??
      (cn ? `${cn[1] || today.slice(0, 4)}-${cn[2].padStart(2, '0')}-${cn[3].padStart(2, '0')}` : null) ??
      (/今天|今日|这下午|今早|今晚/.test(context)
        ? today
        : /昨天|昨日/.test(context)
          ? addDays(today, -1)
          : /前天/.test(context)
            ? addDays(today, -2)
            : null);
    if (dayHint) {
      const dated = pool.filter(
        (f) => f.minutes.some((m) => m.day === dayHint) || localDate(new Date(f.started)) === dayHint,
      );
      if (dated.length) pool = dated;
    }
  }
  if (pool.length > 1) {
    const minsMatch = context.match(/(?:有效专注|专注(?:了|时长)?|共|持续)[：:\s]*(\d{1,4})\s*分钟/);
    const hmMatch = context.match(/(\d{1,2})\s*小时(?:\s*(\d{1,2})\s*分钟)?/);
    const durHint = minsMatch
      ? Number(minsMatch[1])
      : hmMatch
        ? Number(hmMatch[1]) * 60 + Number(hmMatch[2] || 0)
        : null;
    if (durHint != null) {
      const sized = pool.filter((f) => Math.abs(Math.round(f.duration / 60000) - durHint) <= 1);
      if (sized.length) pool = sized;
    }
  }
  return [...pool].sort((a, b) => b.ended - a.ended)[0];
}
