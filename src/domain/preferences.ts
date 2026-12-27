import { z } from 'zod';

export type ColorScheme = 'light' | 'dark';
export type ThemePreference = ColorScheme | 'system';
export type FontWeight = 'light' | 'medium' | 'bold';

export const accents = [
  { id: 'blue', label: '雾蓝', light: '#2f5d8a', dark: '#6fa3d8' },
  { id: 'sky', label: '晴空', light: '#0977ac', dark: '#55b9ff' },
  { id: 'teal', label: '青绿', light: '#246c64', dark: '#72beb0' },
  { id: 'mint', label: '薄荷', light: '#1f7a4c', dark: '#4ae08c' },
  { id: 'green', label: '森林', light: '#416b3c', dark: '#9bbf83' },
  { id: 'indigo', label: '靛青', light: '#4e46b5', dark: '#8d87f5' },
  { id: 'violet', label: '紫罗兰', light: '#72509a', dark: '#b398d7' },
  { id: 'rose', label: '玫瑰', light: '#954267', dark: '#d995b5' },
  { id: 'coral', label: '珊瑚', light: '#b83c32', dark: '#f27c72' },
  { id: 'amber', label: '琥珀', light: '#805910', dark: '#d6b467' },
  { id: 'gold', label: '金盏', light: '#92670a', dark: '#eab84a' },
  { id: 'graphite', label: '石墨', light: '#526171', dark: '#a4b2c3' },
] as const;

export const presetAccentIds = accents.map((a) => a.id);
export type PresetAccent = (typeof accents)[number]['id'];
export type Accent = PresetAccent | `#${string}`;

export const hexColorSchema = z
  .string()
  .refine((v): v is `#${string}` => /^#[0-9a-f]{6}$/i.test(v), '请输入有效的六位十六进制颜色');

export const accentSchema = z.union([
  z.enum([
    'blue',
    'sky',
    'teal',
    'mint',
    'green',
    'indigo',
    'violet',
    'rose',
    'coral',
    'amber',
    'gold',
    'graphite',
  ]),
  hexColorSchema,
]);

export const fontWeightSchema = z.enum(['light', 'medium', 'bold']);

export const itemTintSwatches = [
  { hex: '#2f5d8a', label: '深海蓝' },
  { hex: '#0977ac', label: '晴空蓝' },
  { hex: '#246c64', label: '青瓷绿' },
  { hex: '#2e8b57', label: '松叶绿' },
  { hex: '#72509a', label: '紫藤' },
  { hex: '#a8456b', label: '梅红' },
  { hex: '#c8372d', label: '朱红' },
  { hex: '#d9731a', label: '焦糖橙' },
  { hex: '#b8921c', label: '麦穗黄' },
  { hex: '#526171', label: '岩灰' },
] as const;

/** Compute high-contrast foreground text color (#ffffff or #10141a) for a hex background. */
export function contrastOnHex(hex: string): '#ffffff' | '#10141a' {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return '#ffffff';
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.22 ? '#10141a' : '#ffffff';
}

export const layoutSchema = z.object({
  columns: z.number().min(0.32).max(0.72),
  rows: z.number().min(0.4).max(0.82),
});
export type DashboardLayout = z.infer<typeof layoutSchema>;
export const defaultLayout: DashboardLayout = { columns: 0.6, rows: 0.72 };
export function readLayout(value: string | undefined): DashboardLayout {
  try {
    return layoutSchema.parse(JSON.parse(value ?? ''));
  } catch {
    return { ...defaultLayout };
  }
}
export const clampSplit = (value: number, axis: 'columns' | 'rows') =>
  Math.max(axis === 'columns' ? 0.32 : 0.4, Math.min(axis === 'columns' ? 0.72 : 0.82, value));

export type DashboardModuleId =
  | 'progress'
  | 'brief'
  | 'next'
  | 'freeSlot'
  | 'reminders'
  | 'todayTasks'
  | 'deadlines'
  | 'tomorrow'
  | 'projects';

export type DashboardModulePref = { id: DashboardModuleId; visible: boolean };

export const defaultDashboardModules: DashboardModulePref[] = [
  { id: 'progress', visible: true },
  { id: 'brief', visible: true },
  { id: 'next', visible: true },
  { id: 'freeSlot', visible: true },
  { id: 'reminders', visible: true },
  { id: 'todayTasks', visible: true },
  { id: 'deadlines', visible: true },
  { id: 'tomorrow', visible: true },
  { id: 'projects', visible: true },
];

export const dashboardModuleLabels: Record<DashboardModuleId, string> = {
  progress: '今日进度与简报',
  brief: 'AI 个性化建议',
  next: '接下来',
  freeSlot: '下一段空闲时间',
  reminders: '待处理提醒',
  todayTasks: '今日待办',
  deadlines: '即将截止',
  tomorrow: '明日安排预览',
  projects: '项目进展',
};
