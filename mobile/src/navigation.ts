import { calendarDate, localDate } from '../../src/domain/dates';

export const tabs = ['today', 'schedule', 'assistant', 'me'] as const;
export type Tab = (typeof tabs)[number];
export type Screen = Tab | 'settings' | 'install' | 'month';

export const tabLinks: Record<Tab, string> = {
  today: '#/',
  schedule: '#/schedule',
  assistant: '#/assistant',
  me: '#/me',
};

export const scheduleLink = (date: string) => `#/schedule?date=${date}`;
export const monthLink = (date: string) => `#/schedule/month?date=${date}`;

export type ScreenTransition = 'fade' | 'tab' | 'push' | 'pop';

export function activeTabForScreen(screen: Screen, installFromSettings: boolean): Tab {
  if (screen === 'month') return 'schedule';
  if (screen === 'settings' || (screen === 'install' && installFromSettings)) return 'me';
  if (screen === 'install') return 'today';
  return screen;
}

function screenDepth(screen: Screen, installFromSettings: boolean): number {
  if (screen === 'settings' || screen === 'month') return 1;
  if (screen === 'install') return installFromSettings ? 2 : 1;
  return 0;
}

export function getScreenTransition(
  prev: { screen: Screen; installFromSettings: boolean } | null,
  next: { screen: Screen; installFromSettings: boolean },
): ScreenTransition {
  if (!prev || prev.screen === next.screen) return 'fade';
  if (
    activeTabForScreen(prev.screen, prev.installFromSettings) !==
    activeTabForScreen(next.screen, next.installFromSettings)
  )
    return 'tab';
  const prevDepth = screenDepth(prev.screen, prev.installFromSettings);
  const nextDepth = screenDepth(next.screen, next.installFromSettings);
  if (nextDepth > prevDepth) return 'push';
  if (nextDepth < prevDepth) return 'pop';
  return 'fade';
}

export function readLocation(hash: string, today: string) {
  const [path, query] = hash.replace(/^#/, '').split('?', 2);
  const screens: Record<string, Screen> = {
    '/schedule': 'schedule',
    '/schedule/month': 'month',
    '/assistant': 'assistant',
    '/me': 'me',
    '/me/settings': 'settings',
    '/install': 'install',
  };
  const params = new URLSearchParams(query);
  const requested = params.get('date') ?? '';
  const valid =
    /^\d{4}-\d{2}-\d{2}$/.test(requested) &&
    requested >= '1900-01-01' &&
    localDate(calendarDate(requested)) === requested;
  return {
    screen: Object.hasOwn(screens, path) ? screens[path] : 'today',
    date: valid ? requested : today,
    installFromSettings: params.get('from') === 'settings',
  };
}
