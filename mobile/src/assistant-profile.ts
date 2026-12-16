import { z } from 'zod';
export const fact = z.string().trim().min(2).max(140);
export const categories = [
  '个人信息',
  '学习习惯',
  '工作偏好',
  '作息规律',
  '项目背景',
  '特殊要求',
] as const;
const meta = z.object({
  text: fact,
  category: z.enum(categories),
  source: z.enum(['手动', '自动', '旧版']),
  created: z.string().optional(),
  used: z.string().optional(),
  locked: z.boolean(),
});
export type MemoryMeta = z.infer<typeof meta>;
export function describe(p: Profile, text: string): MemoryMeta {
  return (
    p.meta?.find((m) => m.text === text) ?? {
      text,
      category: '个人信息',
      source: '旧版',
      locked: false,
    }
  );
}
export function addFact(p: Profile, text: string): Profile {
  if (p.items.includes(text)) return p;
  // Only replace explicit, single-valued preferences with the same subject.
  const subject =
    /^(?:请记住[，,：:]?\s*)?((?:我的|我每天的)(?:起床时间|睡觉时间|工作时间|称呼|默认语言|学习时间))(?:是|为|改为|改成)/;
  const key = text.match(subject)?.[1];
  const prev = key && p.items.find((t) => t.match(subject)?.[1] === key);
  if (prev) {
    const meta = describe(p, prev);
    if (meta.locked) return p;
    return {
      ...p,
      items: p.items.map((t) => (t === prev ? text : t)),
      meta: [
        ...(p.meta?.filter((m) => m.text !== prev) ?? []),
        { ...meta, source: '自动', text, used: undefined },
      ],
    };
  }
  if (p.items.length >= 24) return p;
  return {
    ...p,
    items: [text, ...p.items],
    meta: [
      {
        text,
        source: '自动',
        created: new Date().toISOString(),
        locked: false,
        category: /学习|阅读|复习/.test(text)
          ? '学习习惯'
          : /起床|睡|作息/.test(text)
            ? '作息规律'
            : /项目/.test(text)
              ? '项目背景'
              : /工作|会议/.test(text)
                ? '工作偏好'
                : /要求|默认|请记住/.test(text)
                  ? '特殊要求'
                  : '个人信息',
      },
      ...(p.meta ?? []),
    ],
  };
}
const profile = z.object({
  auto: z.boolean(),
  meta: z.array(meta).max(24).optional().catch(undefined),
  items: z.array(fact).max(24),
});
export type Profile = z.infer<typeof profile>;
export function readProfile(key: string): Profile {
  try {
    return profile.parse(JSON.parse(localStorage.getItem(key) || ''));
  } catch {
    return { auto: true, items: [] };
  }
}
export function canRemember(text: string, prompt: string) {
  return (
    fact.safeParse(text).success &&
    prompt.includes(text) &&
    !/(不希望|不要记|不能记|别记|忘掉|不记录|不要保存|假如|举例|例如|密码|密钥|验证码|身份证|账号|电话|病历|诊断|银行卡|住址|@|\d{7}|sk-|https?:|token|secret)/i.test(
      prompt,
    ) &&
    /我的(?:起床时间|睡觉时间|工作时间|称呼|默认语言|学习时间)|我(喜欢|习惯|偏好|希望以后|的目标|通常|每天|一般|正在学习|长期|不喜欢|更喜欢)|请记住|以后都|默认用|I (prefer|usually|like|always)/i.test(
      text,
    )
  );
}
