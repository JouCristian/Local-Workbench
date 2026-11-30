import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  ArrowDownToLine,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  CircleUserRound,
  CloudOff,
  House,
  Settings2,
  Share,
  Sparkles,
} from 'lucide-react';
import { addDays, calendarDate, formatDate } from '../../src/domain/dates';
import logo from '../../src-tauri/icons/source.svg';
import {
  activeTabForScreen,
  getScreenTransition,
  readLocation,
  scheduleLink,
  tabLinks,
  type Screen,
  type ScreenTransition,
  type Tab,
} from './navigation';
import {
  openInstallPrompt,
  useHash,
  useInstallPrompt,
  useOfflineReady,
  useOnline,
  useStandalone,
  useToday,
} from './platform';
import { Workbench, WorkbenchHeader } from './Workbench';
import { animateScreens } from './screen-motion';

const navigation = [
  { id: 'today', label: '工作台', Icon: House },
  { id: 'schedule', label: '日程', Icon: CalendarDays },
  { id: 'assistant', label: 'AI 助手', Icon: Sparkles },
  { id: 'me', label: '我的', Icon: CircleUserRound },
] as const;

const dateLabel = (date: string) =>
  `${formatDate(date)} · ${calendarDate(date).toLocaleDateString('zh-CN', { weekday: 'long' })}`;
const screenTitle: Record<Screen, string> = {
  today: '工作台',
  schedule: '日程',
  assistant: 'AI 助手',
  me: '我的',
  settings: '设置',
  install: '安装到主屏幕',
};
const appearances = [
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
] as const;
type Appearance = (typeof appearances)[number]['value'];
type Route = ReturnType<typeof readLocation>;

function Week({ date, today }: { date: string; today: string }) {
  const offset = (calendarDate(date).getDay() + 6) % 7;
  const dates = Array.from({ length: 7 }, (_, i) => addDays(date, i - offset));
  return (
    <div className="week-grid" role="group" aria-label="按日期查看日程">
      {dates.map((day, index) => (
        <a
          key={day}
          href={scheduleLink(day)}
          className="week-day"
          data-today={day === today || undefined}
          aria-current={day === date ? 'date' : undefined}
          aria-label={`${dateLabel(day)}${day === today ? '，今天' : ''}`}
        >
          <span aria-hidden="true">{'一二三四五六日'[index]}</span>
          <strong aria-hidden="true">{Number(day.slice(-2))}</strong>
          <i aria-hidden="true" />
        </a>
      ))}
    </div>
  );
}

function Header({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <header className="page-heading">
      {subtitle && <p className="page-eyebrow">{subtitle}</p>}
      <h1>{title}</h1>
    </header>
  );
}

function Empty({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="empty-state">
      <div className="empty-icon" aria-hidden="true">
        {icon}
      </div>
      <div>
        <h3>{title}</h3>
        <p>{children}</p>
      </div>
    </div>
  );
}

function Schedule({ date, today }: { date: string; today: string }) {
  return (
    <>
      <Header title="日程" subtitle={dateLabel(date)} />
      <section className="week-panel" aria-label="周日历">
        <div className="section-heading">
          <h2>
            {calendarDate(date).toLocaleDateString('zh-CN', { year: 'numeric', month: 'long' })}
          </h2>
          <div className="week-controls">
            <a className="icon-link" href={scheduleLink(addDays(date, -7))} aria-label="上一周">
              <ChevronLeft />
            </a>
            <a className="quiet-link" href={scheduleLink(today)}>
              今天
            </a>
            <a className="icon-link" href={scheduleLink(addDays(date, 7))} aria-label="下一周">
              <ChevronRight />
            </a>
          </div>
        </div>
        <Week date={date} today={today} />
      </section>
      <section className="agenda" aria-labelledby="selected-heading">
        <div className="section-heading">
          <h2 id="selected-heading">{formatDate(date)}的安排</h2>
        </div>
        <Empty icon={<CalendarDays />} title="日程暂未接入">
          移动端暂不读取工作台的日程数据。
        </Empty>
      </section>
    </>
  );
}

function MyPage() {
  return (
    <>
      <Header title="我的" />
      <div className="grouped-card">
        <div className="profile">
          <CircleUserRound aria-hidden="true" />
          <div>
            <h2>本机使用</h2>
            <p>移动工作台</p>
          </div>
        </div>
      </div>
      <div className="grouped-card">
        <a href="#/me/settings" className="action-row">
          <Settings2 aria-hidden="true" />
          <span>设置</span>
          <ChevronRight aria-hidden="true" />
        </a>
      </div>
    </>
  );
}

function Settings({
  standalone,
  appearance,
  onAppearanceChange,
}: {
  standalone: boolean;
  appearance: Appearance;
  onAppearanceChange: (appearance: Appearance) => void;
}) {
  const offline = useOfflineReady();
  const segmentIndex = appearances.findIndex((item) => item.value === appearance);
  const release = document.querySelector<HTMLMetaElement>(
    'meta[name="workbench-release"]',
  )?.content;
  return (
    <>
      <Header title="设置" />
      <dl className="settings-list grouped-card">
        <div>
          <dt>外观</dt>
          <dd>
            <div
              className="appearance-picker"
              role="group"
              aria-label="外观"
              style={{ '--segment-index': Math.max(0, segmentIndex) } as CSSProperties}
            >
              <span className="appearance-thumb" aria-hidden="true" />
              {appearances.map(({ value, label }) => (
                <button
                  type="button"
                  key={value}
                  aria-pressed={appearance === value}
                  onClick={() => onAppearanceChange(value)}
                >
                  {label}
                </button>
              ))}
            </div>
          </dd>
        </div>
        <div>
          <dt>离线缓存</dt>
          <dd>{offline ? '已就绪' : '尚未就绪'}</dd>
        </div>
        <div>
          <dt>启动方式</dt>
          <dd>{standalone ? '独立 WebApp' : '浏览器'}</dd>
        </div>
        <div>
          <dt>版本</dt>
          <dd>{import.meta.env.PROD && release ? release.slice(0, 8) : '开发版'}</dd>
        </div>
      </dl>
      {!standalone && (
        <div className="grouped-card">
          <a href="#/install?from=settings" className="action-row">
            <ArrowDownToLine aria-hidden="true" />
            <span>安装到主屏幕</span>
            <ChevronRight aria-hidden="true" />
          </a>
        </div>
      )}
    </>
  );
}

function Install({ standalone }: { standalone: boolean }) {
  const install = useInstallPrompt();
  const [installError, setInstallError] = useState(false);
  return (
    <>
      <Header title="安装到主屏幕" />
      {standalone ? (
        <p className="install-copy">当前已在独立 WebApp 中打开。</p>
      ) : (
        <>
          <div className="install-steps grouped-card">
            <h2>iPhone Safari</h2>
            <ol>
              <li>
                打开 Safari 的分享菜单 <Share aria-label="分享" />。
              </li>
              <li>选择「添加到主屏幕」。如果有「作为 Web App 打开」，保持开启。</li>
              <li>点「添加」，再从主屏幕打开 Workbench。</li>
            </ol>
            <h2>Android 浏览器</h2>
            <p>在浏览器菜单中选择「安装应用」或「添加到主屏幕」。</p>
          </div>
          {install && (
            <button
              type="button"
              className="install-button"
              onClick={() => void openInstallPrompt().catch(() => setInstallError(true))}
            >
              安装 Workbench
            </button>
          )}
          {installError && <p role="status">请通过浏览器菜单安装。</p>}
        </>
      )}
    </>
  );
}

export function App() {
  const today = useToday();
  const route = readLocation(useHash(), today);
  const { screen, installFromSettings } = route;
  const standalone = useStandalone();
  const online = useOnline();
  const currentScreenRef = useRef<HTMLDivElement>(null);
  const previousScreenRef = useRef<HTMLDivElement>(null);
  const screenAnimations = useRef<Animation[]>([]);
  const [scrolled, setScrolled] = useState(false);
  const [appearance, setAppearance] = useState<Appearance>(() =>
    document.documentElement.dataset.theme === 'light' ? 'light' : 'dark',
  );
  const [routeTransition, setRouteTransition] = useState<{
    current: Route;
    previous: Route | null;
    previousScrolled: boolean;
    kind: ScreenTransition;
    foreground: Screen;
    animateTab: boolean;
  }>({
    current: route,
    previous: null,
    previousScrolled: false,
    kind: 'fade',
    foreground: screen,
    animateTab: false,
  });

  const { current, previous, kind } = routeTransition;
  const tab: Tab = activeTabForScreen(screen, installFromSettings);
  if (current.screen !== screen) {
    const nextKind = getScreenTransition(current, route);
    setRouteTransition({
      current: route,
      previous: current,
      previousScrolled: scrolled,
      kind: nextKind,
      foreground:
        nextKind === 'pop'
          ? current.screen
          : nextKind === 'tab' && kind === 'tab' && previous?.screen === screen
            ? routeTransition.foreground
            : screen,
      animateTab:
        routeTransition.animateTab ||
        activeTabForScreen(current.screen, current.installFromSettings) !== tab,
    });
  } else if (current.date !== route.date || current.installFromSettings !== installFromSettings) {
    setRouteTransition({ ...routeTransition, current: route });
  }

  const backHref =
    screen === 'settings'
      ? tabLinks.me
      : screen === 'install'
        ? installFromSettings
          ? '#/me/settings'
          : tabLinks.today
        : undefined;

  useLayoutEffect(() => {
    document.title = `${screenTitle[screen]} · Local Workbench`;
    setScrolled((currentScreenRef.current?.scrollTop ?? 0) > 14);
  }, [screen]);

  useLayoutEffect(() => {
    const incoming = currentScreenRef.current;
    const outgoing = previousScreenRef.current;
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    let latest = true;
    function complete() {
      if (latest) setRouteTransition((state) => ({ ...state, previous: null }));
    }

    if (!incoming || !outgoing || !previous || reducedMotion.matches) {
      screenAnimations.current.forEach((animation) => animation.cancel());
      screenAnimations.current = [];
      if (previous) complete();
      return;
    }

    const animations = animateScreens(incoming, outgoing, kind, screenAnimations.current);
    screenAnimations.current = animations;
    void Promise.all(animations.map((animation) => animation.finished)).then(complete, () => {});
    function onMotionPreference() {
      if (reducedMotion.matches) complete();
    }
    reducedMotion.addEventListener('change', onMotionPreference);
    return () => {
      latest = false;
      reducedMotion.removeEventListener('change', onMotionPreference);
    };
  }, [previous, kind]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = appearance;
    const colorScheme = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    if (colorScheme) colorScheme.content = appearance;
    const themeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (themeColor)
      themeColor.content = getComputedStyle(root).getPropertyValue('--mobile-background').trim();
    try {
      localStorage.setItem('workbench:mobile-theme', appearance);
    } catch {
      // The active theme still works when the browser does not allow persistence.
    }
  }, [appearance]);

  function renderScreen(route: Route, active: boolean) {
    switch (route.screen) {
      case 'today':
        return <Workbench key={today} today={today} active={active} />;
      case 'schedule':
        return <Schedule date={route.date} today={today} />;
      case 'assistant':
        return (
          <>
            <Header title="AI 助手" />
            <section className="agenda">
              <Empty icon={<Sparkles />} title="助手暂未接入">
                移动端将在后续开放对话功能。
              </Empty>
            </section>
          </>
        );
      case 'me':
        return <MyPage />;
      case 'settings':
        return (
          <Settings
            standalone={standalone}
            appearance={appearance}
            onAppearanceChange={setAppearance}
          />
        );
      case 'install':
        return <Install standalone={standalone} />;
    }
  }

  return (
    <div className="app-frame">
      {screen === 'today' ? (
        <WorkbenchHeader dateLabel={dateLabel(today)} online={online} standalone={standalone} />
      ) : (
        <header className="top-nav" data-scrolled={scrolled || undefined}>
          <div className="top-nav-left">
            {backHref ? (
              <a href={backHref} className="nav-back">
                <ChevronLeft aria-hidden="true" />
                <span>返回</span>
              </a>
            ) : (
              <a href={tabLinks.today} className="nav-brand" aria-label="Local Workbench 工作台">
                <img src={logo} alt="" width="20" height="20" />
                <span>Workbench</span>
              </a>
            )}
          </div>
          <span className="top-nav-title" aria-hidden="true">
            {screenTitle[screen]}
          </span>
          <div className="top-nav-right">
            {!online && (
              <span className="offline-pill" role="status">
                <CloudOff aria-hidden="true" />
                离线
              </span>
            )}
          </div>
        </header>
      )}
      <main className="screen-stack" id="main" data-transition={previous ? kind : undefined}>
        {(previous ? [previous, current] : [current]).map((page) => {
          const active = page === current;
          return (
            <div
              key={page.screen}
              ref={active ? currentScreenRef : previousScreenRef}
              className="screen"
              data-current={active || undefined}
              data-foreground={page.screen === routeTransition.foreground || undefined}
              data-scrolled={(active ? scrolled : routeTransition.previousScrolled) || undefined}
              aria-hidden={active ? undefined : true}
              inert={!active}
              onScroll={
                active
                  ? (event) => {
                      const next = event.currentTarget.scrollTop > 14;
                      if (next !== scrolled) setScrolled(next);
                    }
                  : undefined
              }
            >
              {renderScreen(page, active)}
            </div>
          );
        })}
      </main>
      <nav
        className="tab-bar"
        aria-label="主要导航"
        data-animate-tab={routeTransition.animateTab || undefined}
      >
        <div
          className="tab-inner"
          style={
            { '--selected-tab': navigation.findIndex(({ id }) => id === tab) } as CSSProperties
          }
        >
          <span className="tab-indicator" aria-hidden="true" />
          {navigation.map(({ id, label, Icon }) => {
            const active = tab === id;
            return (
              <a
                key={id}
                href={tabLinks[id]}
                className="tab-link"
                data-tab={id}
                aria-current={active ? 'page' : undefined}
              >
                <span className="tab-icon" aria-hidden="true">
                  <Icon strokeWidth={active ? 2.15 : 1.7} />
                </span>
                <span className="tab-label">{label}</span>
              </a>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
