import { z } from 'zod';
import type { DeepSeekMessage } from './assistant-deepseek';
import { assistantMemorySchema } from './assistant-agent';
import { operationSchema } from './assistant-operations';

export const deepSeekHistoryKey = 'workbench:mobile-assistant-deepseek:v1';

const messageSchema = z.discriminatedUnion('role', [
  z.object({ id: z.string(), at: z.iso.datetime(), role: z.literal('user'), text: z.string(), attachments: z.array(z.string()).max(4).optional() }),
  z.object({
    id: z.string(),
    at: z.iso.datetime(),
    role: z.literal('assistant'),
    text: z.string(),
    incomplete: z.optional(z.enum(['stopped', 'failed', 'interrupted'])),
    failure: z.optional(z.string()),
    workspaceContext: z.boolean().optional(),
    operationIds: z.array(z.uuid()).optional(),
  }),
]);
const threadSchema = z.object({
  id: z.string(),
  pinnedAt: z.optional(z.iso.datetime()),
  messages: z.array(messageSchema).min(1),
  memory: assistantMemorySchema.optional(),
  operations: z.array(operationSchema).optional(),
});
const storeSchema = z.object({
  activeId: z.nullable(z.string()),
  threads: z.array(threadSchema),
});

export type AssistantMessage = z.infer<typeof messageSchema>;
export type AssistantThread = z.infer<typeof threadSchema>;
export type AssistantStore = z.infer<typeof storeSchema>;
export type AssistantReply = Extract<AssistantMessage, { role: 'assistant' }>;

export function readAssistantStore(storageKey: string): AssistantStore | undefined {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return;
    const parsed = storeSchema.safeParse(JSON.parse(raw));
    if (parsed.success) return parsed.data;
  } catch {
    return undefined;
  }
}

export function beginAssistantReply(
  store: AssistantStore,
  threadId: string,
  requestId: string,
  text: string,
  attachments?: string[],
): { store: AssistantStore; reply: AssistantReply; userId: string } {
  const thread = store.threads.find(({ id }) => id === threadId);
  const at = new Date().toISOString();
  const reply: AssistantReply = { id: requestId, at, role: 'assistant', text: '' };
  const userId = crypto.randomUUID();
  const messages: AssistantMessage[] = [
    ...(thread?.messages ?? []),
    { id: userId, at, role: 'user', text, attachments },
    { ...reply, incomplete: 'interrupted' },
  ];
  return {
    store: {
      activeId: threadId,
      threads: [
        { ...thread, id: threadId, messages },
        ...store.threads.filter(({ id }) => id !== threadId),
      ],
    },
    reply,
    userId,
  };
}

export function deepSeekContext(
  thread: AssistantThread | undefined,
  prompt: string,
  allowWorkspace = false,
): DeepSeekMessage[] {
  const messages = thread?.messages ?? [];
  const context: DeepSeekMessage[] = [{ role: 'user', content: prompt }];
  let remaining = 24_000 - prompt.length;
  for (let i = messages.length - 1; i > 0 && context.length < 25; i--) {
    const reply = messages[i];
    const user = messages[i - 1];
    if (reply.role !== 'assistant' || reply.incomplete || !reply.text || user.role !== 'user' || (!allowWorkspace && reply.workspaceContext))
      continue;
    const input = user.attachments?.length ? `${user.text}\n[附件：${user.attachments.join('、')}]` : user.text;
    remaining -= reply.text.length + input.length;
    if (remaining < 0) break;
    context.unshift(
      { role: 'user', content: input },
      { role: 'assistant', content: reply.text },
    );
    i--;
  }
  return context;
}

export function finishAssistantReply(
  store: AssistantStore,
  threadId: string,
  reply: AssistantReply,
): AssistantStore {
  const thread = store.threads.find(({ id }) => id === threadId);
  if (!thread?.messages.some(({ id }) => id === reply.id)) return store;
  return {
    ...store,
    threads: store.threads.map((candidate) =>
      candidate === thread
        ? {
            ...thread,
            messages: thread.messages.map((message) => (message.id === reply.id ? reply : message)),
          }
        : candidate,
    ),
  };
}
