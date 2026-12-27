// General title variants for reply link matching (no domain-specific course dictionaries).
const activitySuffix = /(复习|学习|练习|作业|实验|课程|考试|训练|会议|评审)$/;
const stopWords = /^(今天|明天|后天|任务|日程|工作|学习|计划|安排|复习|\d{1,2}:\d{2})$/;

export function names(title: string) {
  const original = title.trim();
  const base = original.split(/[—–（(·]|[-：:]\s*第/)[0].trim();
  const variants = new Set([original]);
  if (base.length >= 3) variants.add(base);
  for (const s of [...variants]) {
    if (s.endsWith('复习') && s.length >= 4) variants.add(s.slice(0, -2) + '的复习');
    if (
      s.endsWith('学习') &&
      s.length >= 5 &&
      !/^(自主|继续|线上|线下|集中|个人|自习)学习$/.test(s)
    )
      variants.add(s.slice(0, -2));
    const m = activitySuffix.exec(s);
    if (m) {
      const prefix = s.slice(0, m.index);
      // Only accept established abbreviations, never arbitrary character pairs.
      const aliases: Record<string, string[]> = {
        高等数学: ['高数'],
        计算机网络: ['计网', '计算机网'],
        线性代数: ['线代'],
        大学英语: ['大英'],
      };
      for (const a of aliases[prefix] ?? []) {
        variants.add(a + m[1]);
        variants.add(a + '的' + m[1]);
      }
    }
  }
  return [...variants].filter((s) => s.length >= 2 && !stopWords.test(s));
}
