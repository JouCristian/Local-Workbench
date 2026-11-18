export type RouteTransitionPreset = {
  enterMs: number;
  exitMs: number;
  enterOffsetPx: number;
  exitOffsetPx: number;
  enterScale: number;
  exitScale: number;
  ease: readonly [number, number, number, number];
};

// 全局页面/内容切换：修改这里并保存，再次切换即可热更新验收。
// 保留你正在编辑的名称；现在所有 ViewSwitch 都使用这一组配置。
// 时长单位 ms，位移单位 px；位移填正数，方向由导航自动决定。
// 缩放 1 表示原始大小；ease 为 SWUST 曲线的四个控制点。
export const scheduleTasksTransition: RouteTransitionPreset = {
  enterMs: 400,
  exitMs: 360,
  enterOffsetPx: 90,
  exitOffsetPx: 50,
  enterScale: 1,
  exitScale: 0.985,
  ease: [0.25, 1, 0.999, 1],
};
