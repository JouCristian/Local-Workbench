import { ArrowUpRight, CalendarDays, ListChecks, Milestone } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from './preferences';

const suggestions = [
  [
    ['整理今天的待办', '请先问我今天有哪些待办和截止时间，再帮我排出优先级与可执行的顺序。'],
    ['一键规划今天', '请读取今天已有的日程和未完成任务，优先紧急、高优先级和临近截止事项，按预计耗时和日程缓冲安排剩余空档，避免重复。生成关联原任务的批量日程预览，等我确认再保存。'],
    ['把一个项目拆成里程碑', '请先问我项目目标、截止日期和当前进展，再帮我拆出里程碑和下一步任务。'],
  ],
  [
    ['梳理临近截止的任务', '请让我列出即将截止的任务，再帮我区分必须今天做、可以延后和需要协调的事项。'],
    ['为明天安排时间块', '请先问我明天的固定日程和重点任务，再帮我按时间块安排一天。'],
    ['准备一次项目周报', '请先问我本周的进展、阻碍和下周计划，再帮我整理一份简短的项目周报。'],
  ],
  [
    ['把零散笔记整理成待办', '请让我贴出零散笔记，再帮我整理成可以放进 Workbench 的待办清单。'],
    ['重新安排被打乱的日程', '请先问我原来的日程、临时变动和不可调整的事项，再帮我重排当天。'],
    ['复盘一个卡住的项目', '请问我项目目标、已有进展和卡点，再帮我找出一个能立刻开始的下一步。'],
  ],
] as const;

const icons = [ListChecks, CalendarDays, Milestone] as const;
const sizingLabels = icons.map((_, index) => suggestions.reduce<string>((longest, batch) =>
  batch[index][0].length > longest.length ? batch[index][0] : longest, ''));
const resting = { opacity: 1, filter: 'blur(0)' };
const exitFrames = [
  resting,
  { opacity: 0.7, filter: 'blur(2.5px)', offset: 0.55 },
  { opacity: 0, filter: 'blur(7px)' },
];
const enterFrames = [{ opacity: 0, filter: 'blur(3px)' }, resting];

export function AssistantSuggestions({ onChoose }: { onChoose: (text: string) => void }) {
  const group = useRef<HTMLDivElement>(null);
  const [batch, setBatch] = useState(0);
  const [phase, setPhase] = useState<'idle' | 'out' | 'in'>('idle');

  useLayoutEffect(() => {
    const list = group.current;
    if (phase === 'idle' || !list) return;
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    const out = phase === 'out';
    let current = true;
    const complete = () => {
      if (!current) return;
      if (out && !list.inert) {
        setBatch((index) => (index + 1) % suggestions.length);
        setPhase('in');
      } else {
        setPhase('idle');
      }
    };
    if (prefersReducedMotion() || document.documentElement.dataset.pageTransition === 'off') {
      complete();
      return;
    }
    const easing = getComputedStyle(list).getPropertyValue('--ease-ios-in-out').trim();
    const animations = Array.from(list.querySelectorAll(':scope > button'), (button, index) => {
      const timing = {
        duration: out ? 650 : 460,
        delay: out ? 0 : index * 65,
        easing,
        fill: 'both' as const,
      };
      const id = `assistant-suggestion-refresh-${phase}`;
      const fade = button.animate(out ? exitFrames : enterFrames, { ...timing, id });
      const surface = button.querySelector('.assistant-suggestion-surface');
      const frames = [{ transform: 'scale(1)' }, { transform: 'scale(.95)' }];
      const scale = surface?.animate(out ? frames : frames.reverse(), { ...timing, id: `${id}-surface` });
      return scale ? [fade, scale] : [fade];
    }).flat();
    void Promise.all(animations.map(({ finished }) => finished)).then(complete, () => {
      if (current) setPhase('idle');
    });
    const reduce = () => {
      if (media.matches) complete();
    };
    media.addEventListener('change', reduce);
    return () => {
      current = false;
      media.removeEventListener('change', reduce);
      animations.forEach((animation) => animation.cancel());
    };
  }, [phase]);

  return (
    <div className="assistant-suggestions" aria-label="快捷提问" ref={group}>
      {suggestions[batch].map(([label, prompt], index) => {
        const Icon = icons[index];
        return (
          <button type="button" key={index} disabled={phase !== 'idle'} onClick={() => onChoose(prompt)}>
            <span className="assistant-suggestion-surface" aria-hidden="true" />
            <Icon aria-hidden="true" />
            <span className="assistant-suggestion-label">
              <span aria-hidden="true">{sizingLabels[index]}</span>
              <span>{label}</span>
            </span>
            <ArrowUpRight aria-hidden="true" />
          </button>
        );
      })}
      <div className="assistant-suggestions-footer">
        <button
          className="assistant-suggestions-refresh"
          type="button"
          aria-disabled={phase !== 'idle' || undefined}
          onClick={() => {
            if (phase !== 'idle') return;
            if (prefersReducedMotion() || document.documentElement.dataset.pageTransition === 'off')
              setBatch((index) => (index + 1) % suggestions.length);
            else setPhase('out');
          }}
        >
          换一批？
        </button>
      </div>
    </div>
  );
}
