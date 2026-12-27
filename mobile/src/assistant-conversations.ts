import {focusDraftSchema} from './assistant-focus'
import { z } from 'zod';
import { stripDsml, type DeepSeekMessage } from './assistant-deepseek';
import { assistantMemorySchema } from './assistant-agent';
import { operationSchema } from './assistant-operations';
import { describe, readProfile, type Profile } from './assistant-profile';

export {deepSeekHistoryKey} from './demo-storage';

export const memoryProposalSchema = z.object({
  id: z.string(),
  text: z.string().trim().min(2).max(140),
  category: z.enum(['个人信息', '学习习惯', '工作偏好', '作息规律', '项目背景', '特殊要求']),
  status: z.enum(['pending', 'accepted', 'dismissed']),
});
export type MemoryProposal = z.infer<typeof memoryProposalSchema>;

export const attachmentMetaSchema = z.object({
  name: z.string(),
  kind: z.enum(['image', 'file']),
  mediaKey: z.string().optional(),
});
export type AttachmentMeta = z.infer<typeof attachmentMetaSchema>;

const messageSchema = z.discriminatedUnion('role', [
  z.object({
    id: z.string(),
    at: z.iso.datetime(),
    role: z.literal('user'),
    text: z.string(),
    attachments: z.array(z.string()).max(4).optional(),
    attachmentMeta: z.array(attachmentMetaSchema).max(4).optional(),
  }),
  z.object({
    id: z.string(),
    at: z.iso.datetime(),
    role: z.literal('assistant'),
    text: z.string(),
    reasoning: z.string().optional(),
    citations:z.array(z.string().max(140)).max(24).optional(),
    focusDrafts:z.array(focusDraftSchema).max(10).optional(),
    memoryProposals: z.array(memoryProposalSchema).max(3).optional(),
    incomplete: z.optional(z.enum(['stopped', 'failed', 'interrupted'])),
    failure: z.optional(z.string()),
    workspaceContext: z.boolean().optional(),
    operationIds: z.array(z.uuid()).optional(),
  }),
]);
const threadSchema = z.object({
  id: z.string(),
  title: z.string().max(80).optional(),
  pinnedAt: z.optional(z.iso.datetime()),
  temporary:z.boolean().optional(),
  messages: z.array(messageSchema).min(1),
  memory: assistantMemorySchema.optional(),
  operations: z.array(operationSchema).optional(),
});
export const storeSchema = z.object({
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
  attachmentMeta?: AttachmentMeta[],
): { store: AssistantStore; reply: AssistantReply; userId: string } {
  const thread = store.threads.find(({ id }) => id === threadId);
  const at = new Date().toISOString();
  const reply: AssistantReply = { id: requestId, at, role: 'assistant', text: '' };
  const userId = crypto.randomUUID();
  const messages: AssistantMessage[] = [
    ...(thread?.messages ?? []),
    { id: userId, at, role: 'user', text, attachments, attachmentMeta },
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
    const replyText = stripDsml(reply.text);
    if (!replyText) continue;
    const input = user.attachments?.length ? `${user.text}\n[附件：${user.attachments.join('、')}]` : user.text;
    remaining -= replyText.length + input.length;
    if (remaining < 0) break;
    context.unshift(
      { role: 'user', content: input },
      { role: 'assistant', content: replyText },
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

export function writeAssistantStore(storageKey:string,store:AssistantStore):boolean{
 try{
  localStorage.setItem(storageKey,JSON.stringify(store))
  if(typeof window!=='undefined')window.dispatchEvent(new CustomEvent('wb-ai-change',{detail:'history'}))
  return true
 }catch{return false}
}

const backupSchema = z.object({
  format: z.literal('workbench-ai-backup'),
  version: z.literal(1),
  exportedAt: z.string(),
  profile: z
    .object({
      auto: z.boolean(),
      items: z.array(z.string().trim().min(2).max(140)).max(24),
      meta: z
        .array(
          z.object({
            text: z.string().trim().min(2).max(140),
            category: z.enum([
              '个人信息',
              '学习习惯',
              '工作偏好',
              '作息规律',
              '项目背景',
              '特殊要求',
            ]),
            source: z.enum(['手动', '自动', '旧版']),
            created: z.string().optional(),
            used: z.string().optional(),
            locked: z.boolean(),
          }),
        )
        .max(24)
        .optional(),
    })
    .optional(),
  threads: z.array(threadSchema).optional(),
});

export function buildAssistantBackup(storageKey: string, profileKey: string, pending?:AssistantStore) {
  const store = pending??readAssistantStore(storageKey);
  const profile = readProfile(profileKey);
  return JSON.stringify(
    {
      format: 'workbench-ai-backup',
      version: 1,
      exportedAt: new Date().toISOString(),
      profile,
      threads: store?.threads ?? [],
    },
    null,
    2,
  );
}

export function mergeAssistantBackup(
  storageKey: string,
  profileKey: string,
  rawJson: string,
): { memoriesAdded: number; threadsAdded: number; profile: Profile } {
  const parsed = backupSchema.parse(JSON.parse(rawJson));
  const currentProfile = readProfile(profileKey);
  let memoriesAdded = 0;
  const nextItems = [...currentProfile.items];
  const nextMeta = [...(currentProfile.meta ?? [])];
  if (parsed.profile) {
    for (const text of parsed.profile.items) {
      if (nextItems.includes(text) || nextItems.length >= 24) continue;
      nextItems.push(text);
      const importedMeta = parsed.profile.meta?.find((m) => m.text === text);
      nextMeta.push(importedMeta ?? describe(parsed.profile, text));
      memoriesAdded++;
    }
  }
  const mergedProfile: Profile = {
    auto: currentProfile.auto,
    items: nextItems,
    meta: nextMeta,
  };
  localStorage.setItem(profileKey, JSON.stringify(mergedProfile));

  const currentStore = readAssistantStore(storageKey) ?? { activeId: null, threads: [] };
  const byId = new Map(currentStore.threads.map((t) => [t.id, t]));
  let threadsAdded = 0;
  for (const thread of parsed.threads ?? []) {
    const existing = byId.get(thread.id);
    if (!existing) {
      byId.set(thread.id, thread);
      threadsAdded++;
    } else if (thread.messages.length > existing.messages.length) {
      byId.set(thread.id, thread);
    }
  }
  const mergedThreads = [...byId.values()].sort((a, b) =>
    (b.messages.at(-1)?.at ?? '').localeCompare(a.messages.at(-1)?.at ?? ''),
  );
  if (!writeAssistantStore(storageKey, { activeId: currentStore.activeId, threads: mergedThreads })) {
    throw new Error('本机存储空间不足，未能写入全部历史对话。');
  }
  return { memoriesAdded, threadsAdded, profile: mergedProfile };
}
