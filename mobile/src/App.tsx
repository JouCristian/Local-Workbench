import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import {
  CalendarDays,
  ChevronLeft,
  CircleUserRound,
  CloudOff,
  House,
  Share,
  Sparkles,
} from 'lucide-react';
import { calendarDate, formatDate } from '../../src/domain/dates';
import type { Schedule } from '../../src/domain/model';
import logo from '../../src-tauri/icons/source.svg';
import {
  activeTabForScreen,
  getScreenTransition,
  isMeSubscreen,
  meLinks,
  readLocation,
  scheduleLink,
  tabLinks,
  type Screen,
  type ScreenTransition,
} from './navigation';
import {
  openInstallPrompt,
  refreshViewport,
  useHash,
  useInstallPrompt,
  useOnline,
  useStandalone,
  useToday,
} from './platform';
import { useMobilePreferences, type MobilePreferences, type ResolvedTheme } from './preferences';
import { AuthEntry } from './AuthWelcome';
import { Workbench, WorkbenchHeader } from './Workbench';
import { useScreenMotion } from './screen-motion';
import { ScheduleHeader, ScheduleMonth } from './SchedulePage';
import { SchedulePage } from './DaySchedule';
import { ScheduleEditor, scheduleEditorTitle, type EditorTarget } from './ScheduleEditor';
import { AgendaMonthDrawer } from './AgendaMonthDrawer';
import { AssistantPage } from './AssistantPage';
import { type DeepSeekModel } from './assistant-deepseek';
import { readDeepSeekCredential, readDeepSeekModel, rememberDeepSeekModel, writeDeepSeekCredential } from './assistant-credential';
import { cloudAvatar, hasPendingCloudEmailLink, useCloudAccount } from './cloud-auth';
import { emptyWorkspace, useCloudWorkspace, type WorkspaceView } from './cloud-workspace';
import {
  AboutPage,
  AiSettingsPage,
  AppearancePage,
  DataSyncPage,
  DeviceInstallPage,
  MeHomeHeader,
  MeHomePage,
  ProfilePage,
} from './MeModule';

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
  month: '月历',
  'schedule-editor': '日程编辑',
  assistant: 'AI 助手',
  me: '我的',
  'me-profile': '个人资料',
  'me-appearance': '外观与动效',
  'me-ai': 'AI 模型与 API',
  'me-data': '数据与同步',
  'me-device': '安装与设备',
  'me-about': '关于',
  install: '安装到主屏幕',
};

type Route = ReturnType<typeof readLocation>;
type HomeDestination = { screen: 'me'; href: string } | { screen: 'schedule'; href: string; item: Schedule };

function Header({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <header className="page-heading">
      {subtitle && <p className="page-eyebrow">{subtitle}</p>}
      <h1>{title}</h1>
    </header>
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
  const { state: cloud, notice } = useCloudAccount();
  const showingAuth = cloud.status !== 'ready' && cloud.status !== 'disabled';
  const [offerStartupWelcome, setOfferStartupWelcome] = useState(true);
  const workspaceWelcome =
    cloud.status === 'ready' && offerStartupWelcome && !hasPendingCloudEmailLink();
  const { preferences, resolvedTheme, updatePreferences } = useMobilePreferences(
    showingAuth,
    workspaceWelcome,
  );
  const finishStartupWelcome = useCallback(() => setOfferStartupWelcome(false), []);

  useLayoutEffect(() => {
    if (showingAuth && cloud.status !== 'loading') finishStartupWelcome();
  }, [showingAuth, cloud.status, finishStartupWelcome]);

  if (cloud.status === 'loading') {
    return <div className="app-frame auth-boot" aria-busy="true" aria-label="正在加载会话" />;
  }

  if (cloud.status !== 'disabled' && cloud.status !== 'ready') {
    return (
      <AuthEntry
        key="auth"
        allowWelcome={cloud.status === 'signed-out' && !notice && !hasPendingCloudEmailLink()}
      />
    );
  }

  const workspace = (
    <WorkspaceShell
      key={cloud.status === 'ready' ? cloud.profile.id : 'demo'}
      preferences={preferences}
      resolvedTheme={resolvedTheme}
      updatePreferences={updatePreferences}
    />
  );
  return cloud.status === 'ready' ? (
    <AuthEntry
      key="workspace"
      allowWelcome={workspaceWelcome}
      onWelcomeComplete={finishStartupWelcome}
      workspace={workspace}
    />
  ) : (
    workspace
  );
}

function WorkspaceShell({
  preferences,
  resolvedTheme,
  updatePreferences,
}: {
  preferences: MobilePreferences;
  resolvedTheme: ResolvedTheme;
  updatePreferences: (patch: Partial<MobilePreferences>) => void;
}) {
  const today = useToday();
  const route = readLocation(useHash(), today);
  const { screen, installFrom } = route;
  const standalone = useStandalone();
  const online = useOnline();
  const cloud = useCloudAccount().state;
  const demoUid = cloud.status === 'ready' ? cloud.profile.id : undefined;
  const avatar = cloud.status === 'ready' ? cloudAvatar(cloud.profile.avatar_url, cloud.profile.avatar_image) : undefined;
  const syncedWorkspace = useCloudWorkspace(demoUid, `${screen}:${route.date}`, online);
  const workspace: WorkspaceView =
    demoUid || cloud.status === 'disabled' ? syncedWorkspace : { phase: 'account' };
  const [assistantHeader, setAssistantHeader] = useState<HTMLElement | null>(null);
  const credentialScope = demoUid ? `account:${demoUid}` : 'demo';
  const [deepSeekKey, setDeepSeekKey] = useState<string | null>();
  const [deepSeekModel, setDeepSeekModel] = useState(() => readDeepSeekModel(credentialScope));
  const assistantThread = useRef<string | null>(null);
  const [assistantRead, setAssistantRead] = useState(false);
  const deepSeek = deepSeekKey ? { key: deepSeekKey, model: deepSeekModel } : null;
  useLayoutEffect(() => {
    let current = true;
    const restore = (key: string | null) => {
      if (current) setDeepSeekKey(key);
    };
    void readDeepSeekCredential(credentialScope).then(restore, () => restore(null));
    return () => { current = false; };
  }, [credentialScope]);
  function changeModel(model: DeepSeekModel) {
    setDeepSeekModel(model);
    rememberDeepSeekModel(credentialScope, model);
  }
  async function changeKey(key: string | null) {
    await writeDeepSeekCredential(credentialScope, key);
    setDeepSeekKey(key);
  }
  const [scrolled, setScrolled] = useState(false);
  const [monthLayer, setMonthLayer] = useState<'open' | 'closing' | null>(null);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [homeDestination, setHomeDestination] = useState<HomeDestination>();
  const monthDay = useRef<string | undefined>(undefined);
  const [editTarget, setEditTarget] = useState<EditorTarget>();
  const [editorBusy, setEditorBusy] = useState(false);
  const scheduleScroll = useRef<{ date: string; top: number } | null>(null);
  const appSurface = useRef<HTMLDivElement>(null);
  const edgeSwipe = useRef<{ x: number; y: number } | null>(null);
  const [routeTransition, setRouteTransition] = useState<{
    current: Route;
    previous: Route | null;
    previousScrolled: boolean;
    kind: ScreenTransition;
    foreground: Screen;
  }>({
    current: route,
    previous: null,
    previousScrolled: false,
    kind: 'fade',
    foreground: screen,
  });

  const { current, previous, kind } = routeTransition;
  const settleRoute = useCallback(() => {
    setRouteTransition((state) => ({ ...state, previous: null }));
  }, []);
  const currentScreenRef = useRef<HTMLDivElement>(null);
  const { incoming: currentLayerRef, outgoing: previousLayerRef } = useScreenMotion<HTMLDivElement>(
    previous,
    kind,
    settleRoute,
    current.screen === 'month' || previous?.screen === 'month',
  );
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
    });
  } else if (
    current.date !== route.date ||
    current.installFrom !== installFrom ||
    current.fromAssistant !== route.fromAssistant
  ) {
    setRouteTransition({ ...routeTransition, current: route });
  }

  const editingSchedule = screen === 'schedule-editor';
  const layered = previous !== null && (kind === 'push' || kind === 'pop');
  const hideTabBar = hidesDock(route);
  const backHref = backLink(route);

  useLayoutEffect(() => {
    if (!homeDestination) return;
    if (location.hash !== homeDestination.href) {
      setHomeDestination(undefined);
    } else if (!previous && current.screen === 'me' && homeDestination.screen === 'me') {
      setHomeDestination(undefined);
      location.hash = meLinks['me-profile'];
    }
  }, [current.screen, homeDestination, previous]);

  function openFromHome(destination: HomeDestination) {
    setHomeDestination(destination);
    location.hash = destination.href;
  }

  function hidesDock(page: Route) {
    return (
      page.screen === 'schedule-editor' ||
      isMeSubscreen(page.screen) ||
      (page.screen === 'install' && page.installFrom !== 'today')
    );
  }

  function backLink(page: Route) {
    if (page.screen === 'month' || page.screen === 'schedule-editor')
      return scheduleLink(page.date);
    if (page.fromAssistant) return tabLinks.assistant;
    if (isMeSubscreen(page.screen)) return tabLinks.me;
    if (page.screen !== 'install') return undefined;
    if (page.installFrom === 'device') return meLinks['me-device'];
    if (page.installFrom === 'settings') return meLinks['me-appearance'];
    return tabLinks.today;
  }

  useLayoutEffect(() => {
    document.title = `${screenTitle[screen]} · Local Workbench`;
    setScrolled((currentScreenRef.current?.scrollTop ?? 0) > 14);
    refreshViewport();
    if (screen !== 'schedule') {
      setMonthLayer(null);
      setArchiveOpen(false);
    }
    if (screen !== 'schedule' && screen !== 'schedule-editor') scheduleScroll.current = null;
  }, [screen]);

  function renderScreen(page: Route, active: boolean) {
    switch (page.screen) {
      case 'today':
        return (
          <Workbench
            key={`${today}:${demoUid ?? ''}`}
            today={today}
            active={active}
            demoUid={demoUid}
            workspace={workspace}
            onOpenSchedule={(item) => openFromHome({ screen: 'schedule', href: scheduleLink(item.date), item })}
          />
        );
      case 'schedule':
        return (
          <SchedulePage
            archiveOpen={archiveOpen}
            onCloseArchive={() => setArchiveOpen(false)}
            key={demoUid ?? 'demo'}
            date={page.date}
            today={today}
            active={active}
            demoUid={demoUid}
            workspace={workspace}
            revealSchedule={active && !previous && homeDestination?.screen === 'schedule' &&
              location.hash === homeDestination.href ? homeDestination.item : undefined}
            onRevealSchedule={() => setHomeDestination(undefined)}
            restoredScroll={
              scheduleScroll.current?.date === page.date ? scheduleScroll.current.top : undefined
            }
            onEdit={(target, top) => {
              scheduleScroll.current = { date: page.date, top };
              setEditorBusy(false);
              setEditTarget(target);
              location.hash = `#/schedule/edit?date=${page.date}`;
            }}
          />
        );
      case 'schedule-editor':
        return editTarget ? (
          <ScheduleEditor
            target={editTarget}
            date={page.date}
            data={workspace.data ?? emptyWorkspace}
            busy={editorBusy}
            setBusy={setEditorBusy}
            commit={async (changes) => {
              if (!workspace.commit) throw new Error('当前无法写入云端，联网后可重试。');
              await workspace.commit(changes);
            }}
            onSaved={(day) => {
              if (day === page.date) history.back();
              else location.replace(scheduleLink(day));
            }}
          />
        ) : (
          <p>请从日程页面打开编辑表单。</p>
        );
      case 'month':
        return <ScheduleMonth date={page.date} today={today} workspace={workspace} />;
      case 'assistant':
        return (
          <AssistantPage
            key={demoUid ?? 'demo'}
            active={active}
            header={assistantHeader}
            accountId={demoUid}
            deepSeek={deepSeek}
            restoringKey={deepSeekKey === undefined}
            selection={assistantThread}
            model={deepSeekModel}
            onModelChange={changeModel}
            workspace={workspace}
            readWorkspace={assistantRead}
            onReadWorkspace={setAssistantRead}
          />
        );
      case 'me':
        return (
          <MeHomePage
            preferences={preferences}
            standalone={standalone}
            workspace={workspace}
            deepSeek={deepSeek}
          />
        );
      case 'me-profile':
        return <ProfilePage workspace={workspace} />;
      case 'me-appearance':
        return (
          <AppearancePage
            preferences={preferences}
            resolvedTheme={resolvedTheme}
            onChange={updatePreferences}
          />
        );
      case 'me-ai':
        return (
          <AiSettingsPage
            active={active}
            session={deepSeek}
            restoringKey={deepSeekKey === undefined}
            model={deepSeekModel}
            onModelChange={changeModel}
            onKeyChange={changeKey}
          />
        );
      case 'me-data':
        return <DataSyncPage workspace={workspace} />;
      case 'me-device':
        return <DeviceInstallPage standalone={standalone} resolvedTheme={resolvedTheme} />;
      case 'me-about':
        return <AboutPage resolvedTheme={resolvedTheme} />;
      case 'install':
        return <Install standalone={standalone} />;
    }
  }

  function renderHeader(page: Route, active: boolean) {
    const { screen, installFrom } = page;
    const meSubpage = isMeSubscreen(screen);
    const editingSchedule = screen === 'schedule-editor';
    const editorTitle = editTarget
      ? scheduleEditorTitle(editTarget)
      : screenTitle['schedule-editor'];
    const backHref = backLink(page);
    const headerScrolled = active ? scrolled : routeTransition.previousScrolled;
    const backLabel = page.fromAssistant
      ? 'AI 助手'
      : meSubpage
        ? '我的'
        : screen === 'install' && installFrom === 'device'
          ? '安装与设备'
          : '返回';
    return screen === 'today' ? (
      <WorkbenchHeader dateLabel={dateLabel(today)} online={online} standalone={standalone} avatar={avatar}
        onOpenProfile={() => openFromHome({ screen: 'me', href: tabLinks.me })} />
    ) : screen === 'schedule' ? (
      <ScheduleHeader
        onOpenArchive={() => setArchiveOpen(true)}
        date={page.date}
        today={today}
        online={online}
        monthOpen={monthLayer === 'open'}
        onOpenMonth={() => {
          monthDay.current = undefined;
          setMonthLayer((current) => (current === 'open' ? 'closing' : 'open'));
        }}
      />
    ) : screen === 'assistant' ? (
      <header className="top-nav assistant-top-nav" ref={setAssistantHeader} />
    ) : screen === 'me' ? (
      <MeHomeHeader resolvedTheme={resolvedTheme} online={online} />
    ) : (
      <header
        className="top-nav"
        data-scrolled={headerScrolled || undefined}
        data-subpage={meSubpage || editingSchedule || undefined}
      >
        <div className="top-nav-left">
          {backHref ? (
            <a
              href={backHref}
              className="nav-back"
              aria-disabled={(editingSchedule && editorBusy) || undefined}
              onClick={(event) => {
                if (!editingSchedule || !editTarget) return;
                event.preventDefault();
                if (!editorBusy) history.back();
              }}
            >
              <ChevronLeft aria-hidden="true" />
              <span>{backLabel}</span>
            </a>
          ) : (
            <a href={tabLinks.today} className="nav-brand" aria-label="Local Workbench 工作台">
              <img src={logo} alt="" width="20" height="20" />
              <span>Workbench</span>
            </a>
          )}
        </div>
        {meSubpage || editingSchedule ? (
          <h1 className="top-nav-title">{editingSchedule ? editorTitle : screenTitle[screen]}</h1>
        ) : (
          <span className="top-nav-title" aria-hidden="true">
            {screenTitle[screen]}
          </span>
        )}
        <div className="top-nav-right">
          {!online && (
            <span className="offline-pill" role="status">
              <CloudOff aria-hidden="true" />
              离线
            </span>
          )}
        </div>
      </header>
    );
  }

  function renderDock(page: Route) {
    if (hidesDock(page)) return null;
    const selected = activeTabForScreen(page.screen, page.installFrom, page.fromAssistant);
    return (
      <nav
        className="tab-bar"
        inert={monthLayer !== null}
        aria-label="主要导航"
      >
        <div
          className="tab-inner"
          style={
            { '--selected-tab': navigation.findIndex(({ id }) => id === selected) } as CSSProperties
          }
        >
          <span className="tab-indicator" aria-hidden="true" />
          {navigation.map(({ id, label, Icon }) => {
            const active = selected === id;
            return (
              <a
                key={id}
                href={tabLinks[id]}
                className="tab-link"
                data-tab={id}
                aria-current={active ? 'page' : undefined}
              >
                <span className="tab-icon" aria-hidden="true">
                  <Icon strokeWidth={1.7} />
                  {id === 'today' || id === 'me' ? (
                    <svg className="tab-icon-fill" viewBox="0 0 24 24" fill="none" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
                      {id === 'today' ? <>
                        <path className="tab-icon-silhouette" d="M3 10a2 2 0 0 1 .71-1.53l7-6a2 2 0 0 1 2.58 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
                        <path className="tab-icon-interior" d="M9 19v-6a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v6" />
                      </> : <>
                        <circle className="tab-icon-silhouette" cx="12" cy="12" r="10" />
                        <circle className="tab-icon-interior" cx="12" cy="10" r="3.6" />
                        <path className="tab-icon-interior" d="M6.4 18.5a6 6 0 0 1 11.2 0" />
                      </>}
                    </svg>
                  ) : <Icon className="tab-icon-fill" strokeWidth={1.7} />}
                </span>
                <span className="tab-label">{label}</span>
              </a>
            );
          })}
        </div>
      </nav>
    );
  }

  return (
    <div
      ref={appSurface}
      className="app-frame"
      data-screen={screen}
      data-hide-tab-bar={hideTabBar || undefined}
    >
      {!layered && renderHeader(route, true)}
      <main
        className="screen-stack"
        id="main"
        inert={monthLayer !== null}
        data-transition={previous ? kind : undefined}
        data-layered={layered || undefined}
        onTouchStart={(event) => {
          if (!backHref || event.touches.length !== 1) {
            edgeSwipe.current = null;
            return;
          }
          const touch = event.touches[0];
          edgeSwipe.current = touch.clientX <= 28 ? { x: touch.clientX, y: touch.clientY } : null;
        }}
        onTouchEnd={(event) => {
          const start = edgeSwipe.current;
          edgeSwipe.current = null;
          if (!start || !backHref || event.touches.length || !event.changedTouches.length) return;
          const touch = event.changedTouches[0];
          const dx = touch.clientX - start.x;
          const dy = Math.abs(touch.clientY - start.y);
          if (dx >= 64 && dx > dy * 1.5) {
            if (editingSchedule && editTarget) {
              if (!editorBusy) history.back();
            } else location.hash = backHref;
          }
        }}
        onTouchCancel={() => {
          edgeSwipe.current = null;
        }}
      >
        {(previous ? [previous, current] : [current]).map((page) => {
          const active = page === current;
          return (
            <div
              key={page.screen}
              ref={active ? currentLayerRef : previousLayerRef}
              className="screen-layer"
              data-current={active || undefined}
              data-foreground={page.screen === routeTransition.foreground || undefined}
              data-without-dock={hidesDock(page) || undefined}
              aria-hidden={active ? undefined : true}
              inert={!active}
            >
              {layered && renderHeader(page, active)}
              <div className="screen-viewport">
                <div
                  ref={active ? currentScreenRef : undefined}
                  className="screen"
                  data-current={active || undefined}
                  inert={!active}
                  data-scrolled={
                    (active ? scrolled : routeTransition.previousScrolled) || undefined
                  }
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
              </div>
              {layered && renderDock(page)}
            </div>
          );
        })}
      </main>
      {!layered && renderDock(route)}
      {screen === 'schedule' && monthLayer && (
        <AgendaMonthDrawer
          date={route.date}
          today={today}
          workspace={workspace}
          surface={appSurface}
          open={monthLayer === 'open'}
          onDismiss={(day) => {
            if (monthLayer !== 'open') return;
            monthDay.current = day;
            setMonthLayer('closing');
          }}
          onClosed={() => {
            setMonthLayer(null);
            const day = monthDay.current;
            monthDay.current = undefined;
            if (day && day !== route.date) location.hash = scheduleLink(day);
          }}
        />
      )}
    </div>
  );
}
