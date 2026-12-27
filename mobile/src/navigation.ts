import { calendarDate, localDate } from '../../src/domain/dates';

export const tabs = ['today', 'schedule', 'assistant', 'growth', 'me'] as const;
export type Tab = (typeof tabs)[number];
export type StatsDetailKind = 'schedules' | 'tasks' | 'focus';
export type MeSubscreen =
  | 'me-stats'
  | 'me-stats-detail'
  | 'me-layout'
  | 'me-profile'
  | 'me-appearance'
  | 'me-ai'
  | 'me-data'
  | 'me-recycle'
  | 'me-device'
  | 'me-about';
export type WorkbenchSubscreen = 'schedule-editor' | 'project-stages' | 'task-schedules';
export type WorkbenchOrigin = 'assistant' | 'today' | 'schedule';
export type Screen =
  | Tab
  | 'assistant-memory'
  | MeSubscreen
  | 'install'
  | 'month'
  | WorkbenchSubscreen;

export const tabLinks: Record<Tab, string> = {
  today: '#/',
  schedule: '#/schedule',
  assistant: '#/assistant',
  growth:'#/growth',
  me: '#/me',
};

export const meLinks: Record<MeSubscreen, string> = {
  'me-stats': '#/me/stats',
  'me-stats-detail': '#/me/stats/detail',
  'me-layout': '#/me/layout',
  'me-profile': '#/me/profile',
  'me-appearance': '#/me/appearance',
  'me-ai': '#/me/ai',
  'me-recycle':'#/me/data/recycle',
  'me-data': '#/me/data',
  'me-device': '#/me/device',
  'me-about': '#/me/about',
};
export const assistantSettingsLink = `${meLinks['me-ai']}?from=assistant`;
export const workbenchProfileLink = `${meLinks['me-profile']}?from=today`;

export function statsDetailLink(
  kind: StatsDetailKind,
  date: string,
  from?: 'today' | 'growth' | 'search',
) {
  const params = new URLSearchParams({ kind, date });
  if (from) params.set('from', from);
  return `#/me/stats/detail?${params}`;
}

export const scheduleLink = (date: string) => `#/schedule?date=${date}`;
export const monthLink = (date: string) => `#/schedule/month?date=${date}`;
const workbenchPaths = {
  'schedule-editor': '/schedule/edit',
  'project-stages': '/projects/stages',
  'task-schedules': '/tasks/schedules',
} as const;

export function workbenchLink(
  screen: WorkbenchSubscreen,
  date: string,
  origin: WorkbenchOrigin,
  projectId?: string,
  taskId?: string,
) {
  const params = new URLSearchParams({ date });
  if (origin !== 'schedule') params.set('from', origin);
  if (projectId) params.set('project', projectId);
  if (taskId) params.set('task', taskId);
  return `#${workbenchPaths[screen]}?${params}`;
}

export type ScreenTransition = 'fade' | 'tab' | 'push' | 'pop';
export type InstallOrigin = 'today' | 'device' | 'settings';

export function isMeSubscreen(screen: Screen): screen is MeSubscreen {
  return screen.startsWith('me-');
}

export function isWorkbenchSubscreen(screen: Screen): screen is WorkbenchSubscreen {
  return Object.hasOwn(workbenchPaths, screen);
}

export function isSubpage(screen: Screen): boolean {
  return (
    screen === 'assistant-memory' ||
    isMeSubscreen(screen) ||
    screen === 'install' ||
    screen === 'month' ||
    isWorkbenchSubscreen(screen)
  );
}

type TransitionRoute = {
  screen: Screen;
  installFrom: InstallOrigin;
  fromGrowth?: boolean;
  fromAssistant?: boolean;
  fromWorkbench?: boolean;
  projectId?: string;
  taskId?: string;
};

export function activeTabForScreen({
  screen,
  installFrom,
  fromAssistant,
  fromGrowth,
  fromWorkbench,
}: TransitionRoute): Tab {
  if (fromGrowth) return 'growth';
  if (screen === 'assistant-memory') return 'assistant';
  if (screen === 'month') return 'schedule';
  if (isWorkbenchSubscreen(screen)) return fromAssistant?'assistant':fromWorkbench ? 'today' : 'schedule';
  if (['me-profile', 'me-stats', 'me-stats-detail', 'me-layout'].includes(screen) && fromWorkbench) return 'today';
  if (screen === 'me-ai' && fromAssistant) return 'assistant';
  if (isMeSubscreen(screen) || (screen === 'install' && installFrom !== 'today')) return 'me';
  if (screen === 'install') return 'today';
  return screen;
}

function screenDepth({ screen, installFrom, projectId,taskId }: TransitionRoute): number {
  if(screen==="schedule-editor"&&taskId)return projectId?3:2;
  if(screen==='me-recycle'||screen==='me-stats-detail')return 2;
  if (isWorkbenchSubscreen(screen)) return screen !== 'project-stages' && projectId ? 2 : 1;
  if (screen === 'assistant-memory' || isMeSubscreen(screen) || screen === 'month') return 1;
  if (screen === 'install') return installFrom === 'today' ? 1 : 2;
  return 0;
}

export function getScreenTransition(
  prev: TransitionRoute | null,
  next: TransitionRoute,
): ScreenTransition {
  if (!prev || prev.screen === next.screen) return 'fade';
  if (activeTabForScreen(prev) !== activeTabForScreen(next)) return 'tab';
  const prevDepth = screenDepth(prev);
  const nextDepth = screenDepth(next);
  if (nextDepth > prevDepth) return 'push';
  if (nextDepth < prevDepth) return 'pop';
  return 'fade';
}

export function readLocation(hash: string, today: string) {
  const [path, query] = hash.replace(/^#/, '').split('?', 2);
  const screens: Record<string, Screen> = {
    '/schedule': 'schedule',
    '/schedule/month': 'month',
    [workbenchPaths['schedule-editor']]: 'schedule-editor',
    [workbenchPaths['project-stages']]: 'project-stages',
    [workbenchPaths['task-schedules']]: 'task-schedules',
    '/assistant': 'assistant',
    '/assistant/memory': 'assistant-memory',
    '/growth':'growth',
    '/me': 'me',
    '/me/profile': 'me-profile',
    '/me/stats': 'me-stats',
    '/me/stats/detail': 'me-stats-detail',
    '/me/layout': 'me-layout',
    '/me/appearance': 'me-appearance',
    '/me/settings': 'me-appearance',
    '/me/ai': 'me-ai',
    '/me/data/recycle':'me-recycle',
    '/me/data': 'me-data',
    '/me/device': 'me-device',
    '/me/about': 'me-about',
    '/install': 'install',
  };
  const params = new URLSearchParams(query);
  const requested = params.get('date') ?? '';
  const valid =
    /^\d{4}-\d{2}-\d{2}$/.test(requested) &&
    requested >= '1900-01-01' &&
    localDate(calendarDate(requested)) === requested;
  const fromParam = params.get('from');
  const screen = Object.hasOwn(screens, path) ? screens[path] : 'today';
  const installFrom: InstallOrigin =
    fromParam === 'device' ? 'device' : fromParam === 'settings' ? 'settings' : 'today';
  const rawKind = params.get('kind');
  const statsKind: StatsDetailKind | undefined =
    screen === 'me-stats-detail'
      ? rawKind === 'tasks' || rawKind === 'focus'
        ? rawKind
        : 'schedules'
      : undefined;
  return {
    screen,
    date: valid ? requested : today,
    installFrom,
    statsKind,
    fromSearch: screen==='me-stats-detail' && statsKind==='focus' && fromParam==='search',
    fromGrowth: (screen === 'me-stats' || screen === 'me-stats-detail') && fromParam === 'growth',
    fromAssistant:
      screen === 'assistant-memory' || ((path === '/me/ai'||isWorkbenchSubscreen(screen)) && fromParam === 'assistant'),
    fromWorkbench:
      (fromParam === 'today' || (screen==='me-stats-detail'&&fromParam==='search')) &&
      (['me-profile', 'me-stats', 'me-stats-detail', 'me-layout'].includes(screen) || isWorkbenchSubscreen(screen)),
    projectId: isWorkbenchSubscreen(screen) ? (params.get('project') ?? undefined) : undefined,
    taskId: screen==='schedule-editor'||screen === 'task-schedules' ? (params.get('task') ?? undefined) : undefined,
  };
}
