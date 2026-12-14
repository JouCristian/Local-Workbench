// Older desktop clients require one ordinary schedule per calendar day.
// UUIDv8 continuation IDs reserve the low 24 bits for day count and position.
// Never merge incomplete chains or diverged desktop edits.
type Part = {
  id: string;
  date: string;
  period: string;
  start_time: string | null;
  end_time: string | null;
  end_date?: string;
  task_id?: string | null;
  title?: string;
  notes?: string;
  created_at?: string;
  updated_at?: string;
  completed_at?: string | null;
};
function partId(id: string, count: number, index: number) {
  return (
    id.slice(0, 14) +
    '8' +
    id.slice(15, 30) +
    count.toString(16).padStart(3, '0') +
    index.toString(16).padStart(3, '0')
  );
}
const day = (date: string, n: number) =>
  new Date(Date.parse(date + 'T00:00:00Z') + 86400000 * n).toISOString().slice(0, 10);
export function splitSpans<T extends Part>(rows: T[]): T[] {
  const ids = new Set(rows.map((s) => s.id));
  return rows.flatMap((s) => {
    if (!s.end_date) return [s];
    if (s.id[14] === '8') throw Error('此分段已单独修改，请新建跨天日程');
    const { end_date, ...base } = s;
    const count = (Date.parse(end_date) - Date.parse(s.date)) / 86400000;
    if (!Number.isInteger(count) || count < 1 || count > 366)
      throw Error('单条跨天日程最长支持 366 天');
    return Array.from({ length: count + 1 }, (_, index) => {
      const id = index ? partId(s.id, count, index) : s.id;
      if (index && ids.has(id)) throw Error('跨天日程已发生变更，请重新核对');
      ids.add(id);
      return {
        ...base,
        id,
        date: day(s.date, index),
        start_time: index ? '00:00' : s.start_time,
        end_time: index === count && s.end_time !== '00:00' ? s.end_time : null,
      } as T;
    });
  });
}
export function joinSpans<T extends Part>(rows: T[]): T[] {
  const byId = new Map(rows.map((s) => [s.id, s]));
  const starts = new Map<string, number>();
  for (const s of rows)
    if (s.id[14] === '8' && s.id.endsWith('001'))
      starts.set(s.id.slice(0, 30), parseInt(s.id.slice(-6, -3), 16));
  if (!starts.size) return rows;
  const used = new Set<string>();
  const joined = new Map<string, T>();
  for (const s of rows) {
    if (s.period !== 'exact' || s.end_time || s.id[14] === '8') continue;
    const count = starts.get(partId(s.id, 0, 0).slice(0, 30));
    if (!count || count > 366) continue;
    const parts: T[] = [];
    for (let i = 1; i <= count; i++) {
      const p = byId.get(partId(s.id, count, i));
      if (
        !p ||
        used.has(p.id) ||
        p.date !== day(s.date, i) ||
        p.start_time !== '00:00' ||
        p.period !== 'exact' ||
        (i < count && p.end_time) ||
        p.title !== s.title ||
        p.notes !== s.notes ||
        p.created_at !== s.created_at ||
        p.updated_at !== s.updated_at ||
        p.task_id !== s.task_id ||
        p.completed_at !== s.completed_at
      )
        break;
      parts.push(p);
    }
    if (parts.length !== count) continue;
    const last = parts[count - 1];
    parts.forEach((p) => used.add(p.id));
    joined.set(s.id, { ...s, end_date: last.date, end_time: last.end_time ?? '00:00' });
  }
  return rows.filter((s) => !used.has(s.id)).map((s) => joined.get(s.id) ?? s);
}
