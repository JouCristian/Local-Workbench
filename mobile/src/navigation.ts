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
