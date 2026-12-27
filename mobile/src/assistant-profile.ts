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
  expires:z.iso.date().optional(),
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
export function memoryKey(t:string){return t.normalize('NFKC').toLowerCase().replace(/[\s，。！？,!?；;]+/g,'').replace(/^请记住/,'')}
export function memoryConflict(items:string[],text:string){
 const subject=(s:string)=>memoryKey(s).match(/^(?:我的|我每天的|我)?(起床时间|睡觉时间|工作时间|称呼|默认语言|学习时间|姓名|学校|专业|生日|名字|偏好语言)(?:是|为|改为|改成|:)/)?.[1]
 const k=subject(text)
 return items.find(t=>memoryKey(t)!==memoryKey(text)&&((k&&subject(t)===k)||(/喜欢|习惯|需要|允许/.test(t)&&memoryKey(t).replace(/不(?=喜欢|习惯|需要|允许)/,'')===memoryKey(text).replace(/不(?=喜欢|习惯|需要|允许)/,''))))
}
export function addFact(
  p: Profile,
  text: string,
  explicitCategory?: MemoryMeta['category'],
): Profile {
  if (p.items.some(t=>memoryKey(t)===memoryKey(text))) return p;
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
        {
          ...meta,
          source: '自动',
          category: explicitCategory ?? meta.category,
          text,
          used: undefined,
        },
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
        category:
          explicitCategory ??
          (/学习|阅读|复习/.test(text)
            ? '学习习惯'
            : /起床|睡|作息/.test(text)
              ? '作息规律'
              : /项目/.test(text)
                ? '项目背景'
                : /工作|会议/.test(text)
                  ? '工作偏好'
                  : /要求|默认|请记住/.test(text)
                    ? '特殊要求'
                    : '个人信息'),
      },
      ...(p.meta ?? []),
    ],
  };
}
export const profile = z.object({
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
export function isSafeMemoryProposal(text: string) {
  return (
    fact.safeParse(text).success &&
    !/(密码|密钥|验证码|身份证|银行卡|病历|诊断|sk-|https?:\/\/|token|secret|@|\b\d{11}\b)/i.test(
      text,
    )
  );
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

// Memory is bounded by the profile schema (24 entries, 140 characters each).
// Rank lexical hits first without discarding names or paraphrased questions.
export function relevantProfile(items: string[], prompt: string) {
  const query = prompt.normalize('NFKC').toLowerCase();
  const grams = new Set(query.match(/[a-z0-9]+/g) ?? []);
  for (let i = 0; i + 1 < query.length; i++) {
    const pair = query.slice(i, i + 2);
    if (/^[\p{Script=Han}]{2}$/u.test(pair)) grams.add(pair);
  }
  return items
    .map((text) => {
      const normalized = text.normalize('NFKC').toLowerCase();
      const score = Array.from(grams).filter((term) => normalized.includes(term)).length;
      return { text, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 24)
    .map((row) => row.text);
}
