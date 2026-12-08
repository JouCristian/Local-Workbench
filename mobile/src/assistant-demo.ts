import { z } from 'zod/mini';
import { addDays, dayDistance, formatDate, scheduleTime } from '../../src/domain/dates';
import type { Task } from '../../src/domain/model';
import { demoDate, scheduleDemo } from './schedule-demo';
import type { DeepSeekMessage } from './assistant-deepseek';

export const assistantKey = 'workbench:mobile-assistant-demo:v1';
export const deepSeekHistoryKey = 'workbench:mobile-assistant-deepseek:v1';
export const sampleRequest = '把宣讲会 PPT 和数据库实验报告的截止时间都推迟两天。';
export const suggestions = [
  '看看今天有哪些安排',
  '最近有哪些任务即将截止？',
  '帮我规划明天下午的时间',
] as const;

const date = z.iso.date();
const changeSchema = z.object({
  taskId: z.string(),
  title: z.string(),
  before: date,
  after: date,
  time: z.string().check(z.regex(/^([01]\d|2[0-3]):[0-5]\d$/)),
});
const actionSchema = z.object({
  status: z.enum(['pending', 'applied', 'cancelled', 'superseded', 'stale']),
  changes: z.array(changeSchema).check(z.length(2)),
});
const resultSchema = z.object({
  title: z.string(),
  rows: z.array(z.object({ title: z.string(), detail: z.string() })),
  note: z.optional(z.string()),
});
const messageSchema = z.discriminatedUnion('role', [
  z.object({ id: z.string(), at: z.iso.datetime(), role: z.literal('user'), text: z.string() }),
  z.object({
    id: z.string(),
    at: z.iso.datetime(),
    role: z.literal('assistant'),
    text: z.string(),
    incomplete: z.optional(z.enum(['stopped', 'failed', 'interrupted'])),
    failure: z.optional(z.string()),
    action: z.optional(actionSchema),
    result: z.optional(resultSchema),
  }),
]);
const threadSchema = z.object({
  id: z.string(),
  pinnedAt: z.optional(z.iso.datetime()),
  messages: z.array(messageSchema).check(z.minLength(1)),
});
const storeSchema = z.object({
  exampleDate: date,
  activeId: z.nullable(z.string()),
  threads: z.array(threadSchema),
  deadlines: z.record(z.string(), date),
});

export type DemoAction = z.infer<typeof actionSchema>;
export type DemoMessage = z.infer<typeof messageSchema>;
export type DemoThread = z.infer<typeof threadSchema>;
export type DemoStore = z.infer<typeof storeSchema>;
type Reply = Pick<Extract<DemoMessage, { role: 'assistant' }>, 'text' | 'action' | 'result'>;
export type DemoReply = Extract<DemoMessage, { role: 'assistant' }>;

export function readAssistantStore(storageKey = assistantKey): DemoStore | undefined {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return;
    const parsed = storeSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

export function newAssistantStore(today: string): DemoStore {
  return { exampleDate: today, activeId: null, threads: [], deadlines: {} };
}

function exampleTasks(store: DemoStore): Task[] {
  return ['宣讲会团队介绍 PPT', '数据库实验三报告'].map((title, index) => {
    const id = `00000000-0000-4000-8000-00000000020${index + 1}`;
    const at = `${store.exampleDate}T00:00:00.000Z`;
    return {
      id,
      title,
      due_date: store.deadlines[id] ?? addDays(store.exampleDate, 1),
      due_time: '23:59',
      status: 'todo',
      priority: 'medium',
      notes: '',
      project_id: null,
      stage_id: null,
      created_at: at,
      updated_at: at,
    };
  });
}

const normalize = (text: string) =>
  text
    .normalize('NFKC')
    .trim()
    .replace(/[\s。!！?？]+$/u, '');
const dayCounts: Record<string, number> = {
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
};
const deadlinePrompt =
  /^把宣讲会\s*ppt\s*(?:和|、|与)\s*数据库实验(?:三)?报告的截止时间都?(?:推迟|延后)([一二两三四五六七1-7])天$/iu;
const revisePrompt = /^改(?:成|为)(?:都)?(?:推迟|延后)([一二两三四五六七1-7])天$/u;

function replyTo(
  text: string,
  store: DemoStore,
  thread: DemoThread | undefined,
  today: string,
): Reply {
  const prompt = normalize(text);
  const hasPending = thread?.messages.some(
    (message) => message.role === 'assistant' && message.action?.status === 'pending',
  );
  const shift = deadlinePrompt.exec(prompt) ?? (hasPending ? revisePrompt.exec(prompt) : null);
  if (shift) {
    const days = dayCounts[shift[1]] ?? Number(shift[1]);
    return {
      text: '已整理 2 项演示任务的截止时间调整。请核对原截止和修改后日期。',
      action: {
        status: 'pending',
        changes: exampleTasks(store).map((task) => ({
          taskId: task.id,
          title: task.title,
          before: task.due_date!,
          after: addDays(task.due_date!, days),
          time: task.due_time!,
        })),
      },
    };
  }

  const suggestion = suggestions.findIndex((candidate) => normalize(candidate) === prompt);
  if (suggestion === -1)
    return {
      text: hasPending
        ? '模型未连接。可以在预览卡片中确认或取消，也可以输入「改成推迟三天」调整演示预览。'
        : '模型未连接，目前只能运行内置演示。新建对话后，可使用快捷提问或输入栏左侧的操作示例。',
    };

  const data = scheduleDemo(demoDate(today));
  if (suggestion === 1) {
    const tasks = [...data.tasks, ...exampleTasks(store)]
      .filter(
        (task) =>
          task.due_date &&
          task.status !== 'done' &&
          !task.archived_at &&
          dayDistance(task.due_date, today) >= 0 &&
          dayDistance(task.due_date, today) <= 7,
      )
      .sort((a, b) =>
        `${a.due_date} ${a.due_time ?? '24:00'}`.localeCompare(
          `${b.due_date} ${b.due_time ?? '24:00'}`,
        ),
      );
    return {
      text: '这是本机演示数据中未来 7 天内到期的任务。',
      result: {
        title: '即将截止',
        rows: tasks.map((task) => ({
          title: task.title,
          detail: `${formatDate(task.due_date!)}${task.due_time ? ` · ${task.due_time}` : ''}`,
        })),
      },
    };
  }

  const planned = suggestion === 2;
  const day = planned ? addDays(today, 1) : today;
  const rows = [
    ...data.events
      .filter((event) => event.date === day)
      .map((event) => ({
        title: event.title,
        detail: event.kind === 'rest' ? '全天 · 休息日' : '全天 · 具体时间未定',
      })),
    ...data.schedules
      .filter(
        (schedule) =>
          schedule.date === day &&
          (!planned ||
            schedule.period === 'afternoon' ||
            schedule.period === 'anytime' ||
            (schedule.period === 'exact' &&
              (schedule.end_time ?? schedule.start_time ?? '') >= '12:00' &&
              (schedule.start_time ?? '') < '18:00')),
      )
      .map((schedule) => ({ title: schedule.title, detail: scheduleTime(schedule) })),
  ];
  if (planned) {
    const hasRestDay = data.events.some((event) => event.date === day && event.kind === 'rest');
    return {
      text: hasRestDay
        ? '演示日历把明天标为休息日。'
        : '先核对下面的演示安排，再为明天下午留出专注时间。',
      result: {
        title: '明天下午 · 安排参考',
        rows,
        note: hasRestDay
          ? '建议保留休息时间。'
          : '可以预留一段 45 分钟专注时间。具体时段请在确认固定事件后决定。',
      },
    };
  }
  return { text: '这是演示日历中今天的安排。', result: { title: '今天的安排', rows } };
}

export function beginDemoReply(
  store: DemoStore,
  threadId: string,
  requestId: string,
  text: string,
  today: string,
): { store: DemoStore; reply: DemoReply } {
  const thread = store.threads.find(({ id }) => id === threadId);
  const reply = replyTo(text, store, thread, today);
  const started = beginAssistantReply(store, threadId, requestId, text);
  return { store: started.store, reply: { ...started.reply, ...reply } };
}

export function beginAssistantReply(
  store: DemoStore,
  threadId: string,
  requestId: string,
  text: string,
): { store: DemoStore; reply: DemoReply } {
  const thread = store.threads.find(({ id }) => id === threadId);
  const at = new Date().toISOString();
  const reply = { id: requestId, at, role: 'assistant', text: '' } as const;
  const messages: DemoMessage[] = [
    ...(thread?.messages ?? []),
    { id: crypto.randomUUID(), at, role: 'user', text },
    { ...reply, incomplete: 'interrupted' },
  ];
  return {
    store: {
      ...store,
      activeId: threadId,
      threads: [
        { ...thread, id: threadId, messages },
        ...store.threads.filter(({ id }) => id !== threadId),
      ],
    },
    reply,
  };
}

export function deepSeekContext(thread: DemoThread | undefined, prompt: string): DeepSeekMessage[] {
  const messages = thread?.messages ?? [];
  const context: DeepSeekMessage[] = [{ role: 'user', content: prompt }];
  let remaining = 24_000 - prompt.length;
  for (let i = messages.length - 1; i > 0 && context.length < 25; i--) {
    const reply = messages[i];
    const user = messages[i - 1];
    if (reply.role !== 'assistant' || reply.incomplete || !reply.text || user.role !== 'user')
      continue;
    remaining -= reply.text.length + user.text.length;
    if (remaining < 0) break;
    context.unshift(
      { role: 'user', content: user.text },
      { role: 'assistant', content: reply.text },
    );
    i--;
  }
  return context;
}

export function finishDemoReply(store: DemoStore, threadId: string, reply: DemoReply): DemoStore {
  const thread = store.threads.find(({ id }) => id === threadId);
  if (!thread?.messages.some(({ id }) => id === reply.id)) return store;
  return {
    ...store,
    threads: store.threads.map((candidate) => {
      if (candidate !== thread) return candidate;
      return {
        ...candidate,
        messages: candidate.messages.map((message): DemoMessage => {
          if (message.id === reply.id) return reply;
          if (
            reply.action &&
            message.role === 'assistant' &&
            message.action?.status === 'pending'
          ) {
            return { ...message, action: { ...message.action, status: 'superseded' } };
          }
          return message;
        }),
      };
    }),
  };
}

export function resolveDemoAction(
  store: DemoStore,
  threadId: string,
  messageId: string,
  confirm: boolean,
): DemoStore {
  const thread = store.threads.find(({ id }) => id === threadId);
  const message = thread?.messages.find(({ id }) => id === messageId);
  if (!thread || message?.role !== 'assistant' || message.action?.status !== 'pending')
    return store;

  const { changes } = message.action;
  const tasks = exampleTasks(store);
  const valid =
    changes.length === tasks.length &&
    tasks.every((task) => {
      const change = changes.find(({ taskId }) => taskId === task.id);
      if (!change || change.before !== task.due_date || change.time !== task.due_time) return false;
      const days = dayDistance(change.after, change.before);
      return days >= 1 && days <= 7;
    });
  const status = !confirm ? 'cancelled' : valid ? 'applied' : 'stale';
  return {
    ...store,
    deadlines:
      status === 'applied'
        ? {
            ...store.deadlines,
            ...Object.fromEntries(changes.map(({ taskId, after }) => [taskId, after])),
          }
        : store.deadlines,
    threads: store.threads.map((candidate) =>
      candidate.id !== threadId
        ? candidate
        : {
            ...candidate,
            messages: candidate.messages.map((item) =>
              item.id === messageId && item.role === 'assistant'
                ? { ...item, action: { status, changes } }
                : item,
            ),
          },
    ),
  };
}
