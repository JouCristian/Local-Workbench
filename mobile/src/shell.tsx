import { CalendarDays, CircleUserRound, House, Sparkles } from 'lucide-react';
import type { CSSProperties } from 'react';
import { scheduleTasksTransition } from '../../src/presentation/routeTransitions';

const tabs = [
  { page: 'dashboard', title: '工作台', icon: House },
  { page: 'schedule', title: '日程', icon: CalendarDays },
  { page: 'assistant', title: 'AI 助手', icon: Sparkles },
  { page: 'profile', title: '我的', icon: CircleUserRound },
] as const;

export function MobileNavigation({
  page,
  go,
  calendarParent,
}: {
  page: string;
  go: (page: string) => void;
  calendarParent: string;
}) {
  const parent =
    page === 'settings'
      ? 'profile'
      : page === 'tasks'
        ? 'dashboard'
        : page === 'calendar'
          ? calendarParent
          : page;
  const selected = tabs.findIndex((tab) => tab.page === parent);
  return (
    <nav
      className="mobile-tab-bar"
      aria-label="主要导航"
      style={
        {
          '--active-tab': selected,
          '--tab-motion': `${scheduleTasksTransition.enterMs}ms cubic-bezier(${scheduleTasksTransition.ease.join(',')})`,
        } as CSSProperties
      }
    >
      <span className="mobile-tab-indicator" aria-hidden="true" />
      {tabs.map(({ page: id, title, icon: Icon }) => (
        <button
          type="button"
          key={id}
          aria-current={parent === id ? 'page' : undefined}
          onClick={() => go(id)}
        >
          <Icon size={21} aria-hidden="true" />
          <span>{title}</span>
        </button>
      ))}
    </nav>
  );
}

export function observeViewport() {
  const mode = matchMedia('(display-mode: standalone)');
  const viewport = window.visualViewport;
  const sync = () => {
    const standalone =
      mode.matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    document.documentElement.dataset.mobileMode = standalone ? 'standalone' : 'browser';
    // Safari's toolbars change the visual viewport. The bottom bar occupies a row inside it.
    if (!viewport || Math.abs(viewport.scale - 1) > 0.01) {
      document.documentElement.style.removeProperty('--mobile-visible-height');
      return;
    }
    document.documentElement.style.setProperty(
      '--mobile-visible-height',
      `${Math.round(viewport.height)}px`,
    );
  };
  sync();
  mode.addEventListener('change', sync);
  viewport?.addEventListener('resize', sync);
  window.addEventListener('resize', sync);
  window.addEventListener('pageshow', sync);
}
