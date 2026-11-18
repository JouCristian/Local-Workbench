export type MotionIntent = { axis: 'x' | 'y' | 'depth'; direction: 1 | -1 };
export const calendarLevelIntent = (direction: 1 | -1): MotionIntent => ({
  axis: 'depth',
  direction,
});
export const orderDirection = (from: number | string, to: number | string): 1 | -1 =>
  to >= from ? 1 : -1;
export const menuIntent = (from: number, to: number): MotionIntent => ({
  axis: 'y',
  direction: orderDirection(from, to),
});
export const dateIntent = (from: string, to: string): MotionIntent => ({
  axis: 'x',
  direction: orderDirection(from, to),
});
