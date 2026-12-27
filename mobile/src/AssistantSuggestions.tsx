import { ArrowUpRight, CalendarDays, ListChecks, Milestone, RotateCw } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from './preferences';

const workspaceSuggestions = [
  [
    ['整理今日待办', '请结合我今天的待办、截止时间和已有日程，按轻重缓急帮我排一个清晰的执行顺序。'],
    ['一键规划今天', '请根据我今天已有的日程和未完成任务，优先紧急、高优先级和临近截止事项，按预计耗时和缓冲时间安排空档，生成关联原任务的预览卡等我确认。'],
    ['拆解项目里程碑', '请先看看我现有的项目，再问我打算拆解哪个目标或新项目，帮我拆出阶段里程碑和下一步任务。'],
  ],
  [
    ['重排被打乱的日程', '我今天的计划有点被打乱了，请看看我今天剩下的待执行日程，结合当前时间帮我顺延或重新安排一下。'],
    ['规划明天的日程', '请查看我明天的固定日程和未完成任务，在空闲时段帮我规划合理的时间块，生成预览卡供我确认。'],
    ['复盘本周专注与完成率', '请查一下我本周的统计数据和真实专注记录，简要复盘日程和任务完成率、实际专注时长与延期情况，并给我一条下周改进建议。'],
  ],
  [
    ['查临近截止的任务', '请帮我查一下最近几天即将截止或已逾期的未完成任务，告诉我哪些必须今天处理、哪些可以延后。'],
    ['新建重复日程', '我想安排一个每周固定的重复日程，请先问我事项名称、每周哪几天、起止时间和持续到哪天，确认后帮我一次生成预览。'],
    ['把零散想法记成待办', '我接下来会发一段零散的想法或清单，请帮我整理成带优先级和截止日期的任务预览卡。'],
  ],
] as const;

const offlineSuggestions = [
  [
    ['整理今日待办', '我发你今天的待办和截止时间，请帮我排出优先级与执行顺序。'],
    ['一键规划今天', '我告诉你今天的固定日程和重点任务，请帮我按时间块合理排期。'],
    ['拆解项目里程碑', '请先问我项目目标、截止日期和当前进展，再帮我拆出阶段里程碑和下一步任务。'],
  ],
  [
    ['新建一组重复日程', '我想准备一组每周重复的日程预览，请先问我事项、星期几、时间和起止日期。'],
    ['把零散笔记转成待办', '我发你一段零散笔记，请帮我整理成可以保存的待办任务预览。'],
    ['复盘卡住的计划', '请先问我目标、进展和卡点，帮我找出一个能立刻开始的下一步。'],
  ],
] as const;

const icons = [ListChecks, CalendarDays, Milestone] as const;
const resting = { opacity: 1, filter: 'blur(0)' };
const exitFrames = [
  resting,
  { opacity: 0.7, filter: 'blur(2.5px)', offset: 0.55 },
  { opacity: 0, filter: 'blur(7px)' },
];
const enterFrames = [{ opacity: 0, filter: 'blur(3px)' }, resting];

export function AssistantSuggestions({
  onChoose,
  canReadWorkspace = true,
}: {
  onChoose: (text: string) => void;
  canReadWorkspace?: boolean;
}) {
  const suggestions = canReadWorkspace ? workspaceSuggestions : offlineSuggestions;
  const group = useRef<HTMLDivElement>(null);
  const refreshIcon = useRef<SVGSVGElement>(null);
  const [batch, setBatch] = useState(0);
  const [phase, setPhase] = useState<'idle' | 'out' | 'in'>('idle');
  const activeBatch = batch % suggestions.length;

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
    const animations = Array.from(
      list.querySelectorAll(':scope > button.assistant-suggestion-item'),
      (button, index) => {
        const timing = {
          duration: out ? 560 : 440,
          delay: out ? 0 : index * 60,
          easing,
          fill: 'both' as const,
        };
        const id = `assistant-suggestion-refresh-${phase}`;
        const fade = button.animate(out ? exitFrames : enterFrames, { ...timing, id });
        return [fade];
      },
    ).flat();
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
  }, [phase, suggestions.length]);

  return (
    <div className="assistant-suggestions" aria-label="快捷提问" ref={group}>
      {suggestions[activeBatch].map(([label, prompt], index) => {
        const Icon = icons[index];
        return (
          <button
            type="button"
            className="assistant-suggestion-item"
            data-row={index}
            key={index}
            disabled={phase !== 'idle'}
            onClick={() => onChoose(prompt)}
          >
            <Icon className="assistant-suggestion-icon" strokeWidth={1.5} aria-hidden="true" />
            <span className="assistant-suggestion-inline">
              <span className="assistant-suggestion-label">{label}</span>
              <ArrowUpRight className="assistant-suggestion-arrow" strokeWidth={1.5} aria-hidden="true" />
            </span>
          </button>
        );
      })}
      <button
        className="assistant-suggestions-refresh"
        type="button"
        aria-label="换一批"
        title="换一批"
        aria-disabled={phase !== 'idle' || undefined}
        onClick={() => {
          if (phase !== 'idle') return;
          if (
            refreshIcon.current &&
            !prefersReducedMotion() &&
            document.documentElement.dataset.pageTransition !== 'off'
          ) {
            refreshIcon.current.animate(
              [{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }],
              { duration: 640, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
            );
          }
          if (prefersReducedMotion() || document.documentElement.dataset.pageTransition === 'off')
            setBatch((index) => (index + 1) % suggestions.length);
          else setPhase('out');
        }}
      >
        <RotateCw ref={refreshIcon} strokeWidth={1.5} aria-hidden="true" />
      </button>
    </div>
  );
}
