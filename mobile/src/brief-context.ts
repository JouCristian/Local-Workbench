import type { Task, Schedule } from '../../src/domain/model';

// Titles stay on the device. Only references and planning constraints reach the model.
export function briefContext(
  day: string,
  now: Date,
  tasks: Task[],
  events: Schedule[],
  upcoming?: Schedule,
  live = false,
) {
  const titles: Record<string, string> = {};
  const queue = tasks
    .filter((t) => t.status !== 'done')
    .sort(
      (a, b) =>
        Number(!!b.urgency) - Number(!!a.urgency) ||
        ['high', 'medium', 'low'].indexOf(a.priority) -
          ['high', 'medium', 'low'].indexOf(b.priority) ||
        (a.due_date || '9999').localeCompare(b.due_date || '9999') ||
        (a.due_time || '23:59').localeCompare(b.due_time || '23:59'),
    )
    .slice(0, 8);
  const context = JSON.stringify({
    日期: day,
    当前小时: now.getHours(),
    待办: queue.map((t, i) => {
      const ref = '[T' + i + ']';
      titles[ref] = t.title;
      return [ref, t.urgency || t.priority, t.due_date, t.due_time, t.estimated_minutes];
    }),
    安排: events.slice(0, 32).map((e, i) => {
      const ref = '[S' + i + ']';
      if (!e.completed_at) titles[ref] = e.title;
      return [
        ref,
        e.start_time || e.period,
        e.end_time,
        !!e.completed_at,
        upcoming?.id === e.id ? (live ? '进行中' : '下一项') : '',
      ];
    }),
    总数: [tasks.length, events.length,tasks.filter(t=>t.status==="done").length,events.filter(e=>e.completed_at).length],
  });
  return { context, titles, first: queue[0] };
}
export function resolveBrief(text: string, titles: Record<string, string>) {
  const refs = text.match(/\[[TS]\d+\]/g);
  if (!refs?.length || refs.some((ref) => !titles[ref])) return '';
  return text.replace(/\[[TS]\d+\]/g, (ref) => '「' + titles[ref] + '」');
}
