import { calendarDate, localDate } from '../../src/domain/dates';

export const tabs = ['today', 'schedule', 'assistant', 'me'] as const;
export type Tab = (typeof tabs)[number];
export type MeSubscreen =
  | 'me-profile'
  | 'me-appearance'
  | 'me-ai'
  | 'me-data'
  | 'me-device'
  | 'me-about';
export type Screen = Tab | MeSubscreen | 'install' | 'month' | 'schedule-editor';

export const tabLinks: Record<Tab, string> = {
  today: '#/',
  schedule: '#/schedule',
  assistant: '#/assistant',
  me: '#/me',
};

export const meLinks: Record<MeSubscreen, string> = {
  'me-profile': '#/me/profile',
  'me-appearance': '#/me/appearance',
  'me-ai': '#/me/ai',
  'me-data': '#/me/data',
  'me-device': '#/me/device',
  'me-about': '#/me/about',
};
export const assistantSettingsLink = `${meLinks['me-ai']}?from=assistant`;

export const scheduleLink = (date: string) => `#/schedule?date=${date}`;
export const monthLink = (date: string) => `#/schedule/month?date=${date}`;

export type ScreenTransition = 'fade' | 'tab' | 'push' | 'pop';
export type InstallOrigin = 'today' | 'device' | 'settings';

export function isMeSubscreen(screen: Screen): screen is MeSubscreen {
  return screen.startsWith('me-');
}

export function isSubpage(screen: Screen): boolean {
  return (
    isMeSubscreen(screen) ||
    screen === 'install' ||
    screen === 'month' ||
    screen === 'schedule-editor'
  );
}

export function activeTabForScreen(
  screen: Screen,
  installFrom: InstallOrigin,
  fromAssistant = false,
): Tab {
  if (screen === 'month' || screen === 'schedule-editor') return 'schedule';
  if (screen === 'me-ai' && fromAssistant) return 'assistant';
  if (isMeSubscreen(screen) || (screen === 'install' && installFrom !== 'today')) return 'me';
  if (screen === 'install') return 'today';
  return screen;
}

function screenDepth(screen: Screen, installFrom: InstallOrigin): number {
  if (isMeSubscreen(screen) || screen === 'month' || screen === 'schedule-editor') return 1;
  if (screen === 'install') return installFrom === 'today' ? 1 : 2;
  return 0;
}

type TransitionRoute = { screen: Screen; installFrom: InstallOrigin; fromAssistant?: boolean };

export function getScreenTransition(prev: TransitionRoute | null, next: TransitionRoute): ScreenTransition {
  if (!prev || prev.screen === next.screen) return 'fade';
  if (
    activeTabForScreen(prev.screen, prev.installFrom, prev.fromAssistant) !==
    activeTabForScreen(next.screen, next.installFrom, next.fromAssistant)
  )
    return 'tab';
  const prevDepth = screenDepth(prev.screen, prev.installFrom);
  const nextDepth = screenDepth(next.screen, next.installFrom);
  if (nextDepth > prevDepth) return 'push';
  if (nextDepth < prevDepth) return 'pop';
  return 'fade';
}

export function readLocation(hash: string, today: string) {
  const [path, query] = hash.replace(/^#/, '').split('?', 2);
  const screens: Record<string, Screen> = {
    '/schedule': 'schedule',
    '/schedule/month': 'month',
    '/schedule/edit': 'schedule-editor',
    '/assistant': 'assistant',
    '/me': 'me',
    '/me/profile': 'me-profile',
    '/me/appearance': 'me-appearance',
    '/me/settings': 'me-appearance',
    '/me/ai': 'me-ai',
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
  const installFrom: InstallOrigin =
    fromParam === 'device' ? 'device' : fromParam === 'settings' ? 'settings' : 'today';
  return {
    screen: Object.hasOwn(screens, path) ? screens[path] : 'today',
    date: valid ? requested : today,
    installFrom,
    fromAssistant: path === '/me/ai' && fromParam === 'assistant',
  };
}
