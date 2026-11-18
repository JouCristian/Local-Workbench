// Motion Prompt #005 · MIT License (c) 2026 Shohei Ohtaki · https://showheyohtaki.github.io/motion-prompt/#005
// Motion Prompt #001-024 · MIT License (c) 2026 Shohei Ohtaki · https://showheyohtaki.github.io/motion-prompt/#001
import { cubicBezier } from 'motion';

export const showcaseLength = 22.6;
export const showcasePoster = 5.9;
export const dissolve = 0.76;
export const chapters = [
  {
    id: 'overview',
    start: 3.05,
    label: '总览',
    title: '今天，一目了然。',
    detail: '从眼前的安排，到接下来的截止。',
  },
  {
    id: 'projects',
    start: 6.65,
    label: '任务与项目',
    title: '把目标拆成下一步。',
    detail: '用阶段整理项目，用进度看见推进。',
  },
  {
    id: 'schedule',
    start: 10.85,
    label: '日程',
    title: '给重要的事留时间。',
    detail: '执行安排和截止时间，各有位置。',
  },
  {
    id: 'assistant',
    start: 15.05,
    label: '工作台助手',
    title: '从想法，到安排。',
    detail: '助手准备日程，你核对后再保存。',
  },
] as const;
export const brandReturn = 19.5;
export const clamp = (value: number) => Math.min(1, Math.max(0, value));
export const between = (time: number, from: number, to: number) =>
  clamp((time - from) / (to - from));
const eIO = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const eOut5 = (x: number) => 1 - Math.pow(1 - x, 5);
const gliding = cubicBezier(0.45, 0, 0.18, 1);
const settle = cubicBezier(0.22, 1, 0.36, 1);

export function typeReveal(time: number) {
  const hold = Math.min(time + 0.25, 1.45);
  return {
    line: eIO(between(hold, 0.1, 0.5)),
    title: (1 - eOut5(between(hold, 0.35, 1))) * 120,
    detail: (1 - eOut5(between(hold, 0.55, 1.15))) * -60,
  };
}

export function slidePose(time: number, start: number, end: number) {
  const entry = settle(between(time, start, start + dissolve));
  const exit = gliding(between(time, end, end + dissolve));
  const first = start === chapters[0].start;
  const last = end === brandReturn;
  const reveal = gliding(between(time, start + (first ? 0.24 : 0.15), start + 0.65));
  const conceal = gliding(between(time, end, end + (last ? 0.35 : 0.48)));
  const rail = 42 * (1 - gliding(between(time, start + 0.2, end - 1.24)));
  return {
    opacity: reveal * (1 - conceal),
    copyOpacity: between(time, start + 0.21, start + 0.35) * (1 - between(time, end, end + 0.21)),
    slide: (1 - entry) * 30 - exit * 25,
    far: -rail * 0.35,
    mid: rail * 0.7,
    near: rail * 1.4,
    lift: settle(between(time, end - 1.95, end - 1.02)),
  };
}
