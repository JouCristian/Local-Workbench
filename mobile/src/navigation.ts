import { calendarDate, localDate } from '../../src/domain/dates';

export const tabs = ['today', 'schedule', 'assistant', 'me'] as const;
export type Tab = (typeof tabs)[number];
export type Screen = Tab | 'settings' | 'install';

export const tabLinks: Record<Tab, string> = {
  today: '#/',
  schedule: '#/schedule',
  assistant: '#/assistant',
  me: '#/me',
};

export const scheduleLink = (date: string) => `#/schedule?date=${date}`;

export type ScreenTransition = 'fade' | 'tab-forward' | 'tab-backward' | 'push' | 'pop';

export function activeTabForScreen(screen: Screen, installFromSettings: boolean): Tab {
  if (screen === 'settings' || (screen === 'install' && installFromSettings)) return 'me';
  if (screen === 'install') return 'today';
  return screen;
}

function screenDepth(screen: Screen, installFromSettings: boolean): number {
  if (screen === 'settings') return 1;
  if (screen === 'install') return installFromSettings ? 2 : 1;
  return 0;
}

export function getScreenTransition(
  prev: { screen: Screen; installFromSettings: boolean } | null,
  next: { screen: Screen; installFromSettings: boolean },
): ScreenTransition {
  if (!prev || prev.screen === next.screen) return 'fade';
  const prevDepth = screenDepth(prev.screen, prev.installFromSettings);
  const nextDepth = screenDepth(next.screen, next.installFromSettings);
  if (nextDepth > prevDepth) return 'push';
  if (nextDepth < prevDepth) return 'pop';
  if (prevDepth === 0 && nextDepth === 0) {
    const prevIdx = tabs.indexOf(activeTabForScreen(prev.screen, prev.installFromSettings));
    const nextIdx = tabs.indexOf(activeTabForScreen(next.screen, next.installFromSettings));
    if (nextIdx > prevIdx) return 'tab-forward';
    if (nextIdx < prevIdx) return 'tab-backward';
  }
  return 'fade';
}

export function readLocation(hash: string, today: string) {
  const [path, query] = hash.replace(/^#/, '').split('?', 2);
  const screens: Record<string, Screen> = {
    '/schedule': 'schedule',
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
