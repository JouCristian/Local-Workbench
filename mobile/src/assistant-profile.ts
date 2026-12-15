import { z } from 'zod';
export const fact = z.string().trim().min(2).max(140);
const profile = z.object({ auto: z.boolean(), items: z.array(fact).max(24) });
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
    /我(喜欢|习惯|偏好|希望以后|的目标|通常|每天|一般|正在学习|长期|不喜欢|更喜欢)|请记住|以后都|默认用|I (prefer|usually|like|always)/i.test(
      text,
    )
  );
}
