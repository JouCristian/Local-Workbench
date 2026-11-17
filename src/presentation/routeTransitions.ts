export type RouteTransitionPreset = {
  enterMs: number;
  exitMs: number;
  enterOffsetPx: number;
  exitOffsetPx: number;
  enterScale: number;
  exitScale: number;
  ease: readonly [number, number, number, number];
};

// 日程 ↔ 任务与项目：修改这里并保存，然后切页即可热更新验收。
// 时长单位 ms，位移单位 px；位移填正数，方向由导航自动决定。
// 缩放 1 表示原始大小；ease 为 SWUST 曲线的四个控制点。
export const scheduleTasksTransition: RouteTransitionPreset = {
  enterMs: 540,
  exitMs: 360,
  enterOffsetPx: 60,
  exitOffsetPx: 40,
  enterScale: 1,
  exitScale: 0.985,
  ease: [0.22, 1, 0.36, 1],
};

// 日程 ↔ 工作台助手：保留上一轮已实现的参数，独立于上面的试点。
export const scheduleAssistantTransition: RouteTransitionPreset = {
  enterMs: 320,
  exitMs: 180,
  enterOffsetPx: 90,
  exitOffsetPx: 60,
  enterScale: 1,
  exitScale: 0.985,
  ease: [0.22, 1, 0.36, 1],
};

export function routeTransitionFor(from?: string, to?: string): RouteTransitionPreset | undefined {
  if ((from === 'tasks' && to === 'schedule') || (from === 'schedule' && to === 'tasks'))
    return scheduleTasksTransition;
  if ((from === 'assistant' && to === 'schedule') || (from === 'schedule' && to === 'assistant'))
    return scheduleAssistantTransition;
}
