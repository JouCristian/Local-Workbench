import { CalendarDays, CircleUserRound, House, Sparkles } from 'lucide-react';
import type { CSSProperties } from 'react';
import { scheduleTasksTransition } from '../../src/presentation/routeTransitions';

const tabs = [
  { page: 'dashboard', title: '工作台', icon: House },
  { page: 'schedule', title: '日程', icon: CalendarDays },
  { page: 'assistant', title: 'AI 助手', icon: Sparkles },
  { page: 'profile', title: '我的', icon: CircleUserRound },
] as const;
export type MobileTab = (typeof tabs)[number]['page'];
export const mobileTabs = tabs.map(({ page }) => page);

export function MobileNavigation({ page, go }: { page: MobileTab; go: (page: MobileTab) => void }) {
  const selected = mobileTabs.indexOf(page);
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
          aria-current={page === id ? 'page' : undefined}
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
  const root = document.documentElement;
  let frame = 0;
  const sync = () => {
    const standalone =
      mode.matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    root.dataset.mobileMode = standalone ? 'standalone' : 'browser';
    // A zoomed visual viewport is for reading. Leave the document layout at its normal scale.
    if (!viewport || Math.abs(viewport.scale - 1) > 0.01) {
      root.style.removeProperty('--mobile-visible-height');
      root.style.removeProperty('--mobile-viewport-top');
      root.removeAttribute('data-mobile-keyboard');
      return;
    }
    root.style.setProperty('--mobile-visible-height', `${Math.round(viewport.height)}px`);
    root.style.setProperty('--mobile-viewport-top', `${Math.round(viewport.offsetTop)}px`);
    const fieldFocused = document.activeElement?.matches(
      'textarea, input:not([type=checkbox]):not([type=file]):not([readonly]), [contenteditable=true]',
    );
    root.toggleAttribute(
      'data-mobile-keyboard',
      Boolean(fieldFocused && window.innerHeight - viewport.height > 100),
    );
  };
  const requestSync = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(sync);
  };
  sync();
  mode.addEventListener('change', requestSync);
  viewport?.addEventListener('resize', requestSync);
  viewport?.addEventListener('scroll', requestSync);
  window.addEventListener('resize', requestSync);
  window.addEventListener('pageshow', requestSync);
  document.addEventListener('focusin', requestSync);
  document.addEventListener('focusout', requestSync);
}
