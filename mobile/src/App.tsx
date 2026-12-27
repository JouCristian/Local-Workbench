import {useAssistantSync} from './assistant-sync'
import { GlobalSearch } from './GlobalSearch';
import { FocusProvider } from './FocusMode';
import { FocusEditor } from './FocusEditor';
import {
  persist as persistFocusRecord,
  readFocusRecords,
  subscribeFocusRecords,
  type FocusRecord,
} from './focus-records';
import {Growth} from './Growth';
import {Recycle} from './Recycle';
import {ReplyLinks} from './ReplyLinks';
import {AgendaDetail} from './AgendaDetail';
import {HomeLayout} from './Dashboard';
import {MemoryPage} from './AssistantLibrary';
import { WorkspaceFeedback } from './WorkspaceFeedback';
import {OrbProvider} from './AssistantOrb';
import {ReminderProvider} from './Reminders';
import { useEffect, useMemo, useCallback, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { prefetchContactIcons } from './contact-icons';
import { installGlobalCaretStabilizer } from './assistant-keyboard';
import {
  CalendarDays, Plus,
  ChevronLeft,
  CircleUserRound,
  CloudOff,
  House,
  Share,
  Sparkles,
} from 'lucide-react';
import { calendarDate, formatDate } from '../../src/domain/dates';
import logo from '../../src-tauri/icons/source.svg';
import {
  activeTabForScreen,
  getScreenTransition,
  isMeSubscreen,
  isWorkbenchSubscreen,
  meLinks,
  readLocation,
  scheduleLink,
  statsDetailLink,
  tabLinks,
  workbenchLink,
  type Screen,
  type ScreenTransition,
  type WorkbenchSubscreen,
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
import { ProjectStages } from './ProjectStages';
import { TaskPlans } from './TaskPlans';
import { AgendaMonthDrawer } from './AgendaMonthDrawer';
import { AssistantPage, createAssistantCache } from './AssistantPage';
import { type DeepSeekModel } from './assistant-deepseek';
import { readDeepSeekCredential, readDeepSeekModel, rememberDeepSeekModel, writeDeepSeekCredential } from './assistant-credential';
import { cloudAvatar, hasPendingCloudEmailLink, useCloudAccount } from './cloud-auth';
import {
  canCommitWorkspace,
  emptyWorkspace,
  useCloudWorkspace,
  type WorkspaceView,
} from './cloud-workspace';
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

function StatsIcon({ className, strokeWidth = 1.7 }: { className?: string; strokeWidth?: number }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="3" y="3" width="18" height="18" rx="4.5" />
      <path d="M6.75 16.5h10.5" />
      <path d="M8.5 16.5v-4" />
      <path d="M12 16.5V10" />
      <path d="M15.5 16.5V7.5" />
    </svg>
  );
}

const navigation = [
  { id: 'today', label: '工作台', Icon: House },
  { id: 'schedule', label: '日程', Icon: CalendarDays },
  { id: 'assistant', label: 'AI 助手', Icon: Sparkles },
  { id: 'growth', label: '统计', Icon: StatsIcon },
  { id: 'me', label: '我的', Icon: CircleUserRound },
] as const;

const dateLabel = (date: string) =>
  `${formatDate(date)} · ${calendarDate(date).toLocaleDateString('zh-CN', { weekday: 'long' })}`;

const screenTitle: Record<Screen, string> = {
  today: '工作台',
  schedule: '日程',
  month: '月历',
  'schedule-editor': '日程编辑',
  'project-stages': '编辑阶段',
  'task-schedules': '关联日程',
  assistant: 'AI 助手',
  'assistant-memory':'长期记忆',
  growth:'数据统计',
  me: '我的',
  'me-stats': '每日统计',
  'me-stats-detail': '每日明细',
  'me-layout': '首页布局',
  'me-profile': '个人资料',
  'me-appearance': '外观与动效',
  'me-ai': 'AI 模型与 API',
  'me-recycle':'回收站',
  'me-data': '数据与同步',
  'me-device': '安装与设备',
  'me-about': '关于',
  install: '安装到主屏幕',
};

type Route = ReturnType<typeof readLocation>;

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
  useEffect(() => installGlobalCaretStabilizer(), []);
  return <OrbProvider><AppContent /></OrbProvider>;
}

function AppContent() {
  const { state: cloud, notice } = useCloudAccount();
  const startupRoute=readLocation(useHash(),useToday())
  const syncedWorkspace=useCloudWorkspace(cloud.status==='ready'?cloud.profile.id:undefined, startupRoute.screen+':'+startupRoute.date,useOnline())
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
    return hasPendingCloudEmailLink()?<div className="boot-signal" role="status" aria-label="正在核对邮件链接"/>:<AuthEntry key="startup" allowWelcome pending/>;
  }

  if (cloud.status !== 'disabled' && cloud.status !== 'ready') {
    return (
      <AuthEntry
        key="startup"
        allowWelcome={cloud.status === 'signed-out' && !notice && !hasPendingCloudEmailLink()}
      />
    );
  }

  const workspace = (
    <WorkspaceShell
      key={cloud.status === 'ready' ? cloud.profile.id : 'demo'}
      syncedWorkspace={syncedWorkspace}
      preferences={preferences}
      resolvedTheme={resolvedTheme}
      updatePreferences={updatePreferences}
    />
  );
  return cloud.status === 'ready' ? (
    <AuthEntry
      key="startup"
      allowWelcome={workspaceWelcome}
      onWelcomeComplete={finishStartupWelcome}
      workspace={workspace}
    />
  ) : (
    workspace
  );
}

function TabDock({page,blocked}:{page:Route;blocked:boolean}){

    const routeTab=activeTabForScreen(page)
 const [pending,preview]=useState<typeof routeTab>()
 useLayoutEffect(()=>{preview(undefined)},[page.screen])
 const selected=pending??routeTab
    return (
      <nav
        className="tab-bar"
        inert={blocked}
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
                href={tabLinks[id]} onClick={event=>{if(!event.metaKey&&!event.ctrlKey&&!event.shiftKey&&!event.altKey&&event.button===0)preview(id)}}
                className="tab-link"
                data-tab={id}
                aria-current={active ? 'page' : undefined}
              >
                <span className="tab-icon" aria-hidden="true">
                  <Icon strokeWidth={1.7} />
                  {id === 'today' || id === 'me' || id === 'growth' ? (
                    <svg className="tab-icon-fill" viewBox="0 0 24 24" fill="none" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
                      {id === 'today' ? <>
                        <path className="tab-icon-silhouette" d="M3 10a2 2 0 0 1 .71-1.53l7-6a2 2 0 0 1 2.58 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
                        <path className="tab-icon-interior" d="M9 19v-6a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v6" />
                      </> : id === 'growth' ? <>
                        <rect className="tab-icon-silhouette" x="3" y="3" width="18" height="18" rx="4.5" />
                        <path className="tab-icon-interior" d="M6.75 16.5h10.5" />
                        <path className="tab-icon-interior" d="M8.5 16.5v-4" />
                        <path className="tab-icon-interior" d="M12 16.5V10" />
                        <path className="tab-icon-interior" d="M15.5 16.5V7.5" />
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

function WorkspaceShell({
  syncedWorkspace,
  preferences,
  resolvedTheme,
  updatePreferences,
}: {
  syncedWorkspace: WorkspaceView;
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
  useAssistantSync(demoUid)
  const avatar = cloud.status === 'ready' ? cloudAvatar(cloud.profile.avatar_url, cloud.profile.avatar_image) : undefined;
  const workspace: WorkspaceView =
    demoUid || cloud.status === 'disabled' ? syncedWorkspace : { phase: 'account' };
  const [assistantHeader, setAssistantHeader] = useState<HTMLElement | null>(null);
  const credentialScope = demoUid ? `account:${demoUid}` : 'demo';
  const [deepSeekKey, setDeepSeekKey] = useState<string | null>();
  const [deepSeekModel, setDeepSeekModel] = useState(() => readDeepSeekModel(credentialScope));
  const [addingMemory,setAddingMemory]=useState(false);
  useLayoutEffect(()=>{if(screen!=='assistant-memory')setAddingMemory(false)},[screen]);
  const assistantCache=useMemo(createAssistantCache,[credentialScope]);
  const assistantThread = useRef<string | null>(null);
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
  useEffect(() => prefetchContactIcons(), []);
  const [scrolled, setScrolled] = useState(false);
  const [monthLayer, setMonthLayer] = useState<'open' | 'closing' | null>(null);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const [searchEntry, setSearchEntry] = useState<import('./AgendaDetail').AgendaEntry>();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setGlobalSearchOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const monthDay = useRef<string | undefined>(undefined);
  const focusScope = demoUid ?? 'demo';
  const [focusRecords, setFocusRecords] = useState<FocusRecord[]>(() =>
    readFocusRecords(focusScope),
  );
  useEffect(() => {
    setFocusRecords(readFocusRecords(focusScope));
    return subscribeFocusRecords(focusScope, () => setFocusRecords(readFocusRecords(focusScope)));
  }, [focusScope]);
  const [linkedTask,linkTask]=useState<import('./AgendaDetail').AgendaEntry>();
  const [linkedFocus, setLinkedFocus] = useState<FocusRecord>();
  const replyLinks=useMemo(()=>({
  tasks:workspace.data?.tasks??[],schedules:workspace.data?.schedules??[],focusRecords,
  task:(item:import('../../src/domain/model').Task)=>linkTask({kind:'deadline',item}),
  existing:(item:import('../../src/domain/model').Schedule)=>linkTask({kind:'schedule',item}),
  focus:(record:FocusRecord)=>setLinkedFocus(record),
  schedule:(day?:string,time?:string)=>openEditor({...readLocation('#/assistant',today),date:day??today},{table:'schedules',time})
  }),[workspace.data,focusRecords,today]);
  const [editTarget, setEditTarget] = useState<EditorTarget>();
  const [editorBusy, setEditorBusy] = useState(false);
  const listScroll=useRef<{date:string;top:number}|undefined>(undefined)
  const scheduleScroll = useRef<{ date: string; top: number } | null>(null);
  const appSurface = useRef<HTMLDivElement>(null);
  const scrollPositions=useRef(new Map<string,number>())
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
    previous !== null &&
      kind !== 'push' &&
      kind !== 'pop' &&
      (current.screen === 'growth') !== (previous.screen === 'growth'),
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
    current.statsKind !== route.statsKind ||
    current.fromSearch !== route.fromSearch ||
    current.installFrom !== installFrom ||
    current.fromAssistant !== route.fromAssistant ||
    current.fromWorkbench !== route.fromWorkbench ||
    current.projectId !== route.projectId ||
    current.taskId !== route.taskId
  ) {
    setRouteTransition({ ...routeTransition, current: route });
  }

  const editingSchedule = screen === 'schedule-editor';
  const editingWorkspace = editingSchedule || screen === 'task-schedules';
  const layered = previous !== null && (kind === 'push' || kind === 'pop');
  const headerLayered =
    previous !== null && !layered && (current.screen === 'growth') !== (previous.screen === 'growth');
  const hideTabBar = hidesDock(route);
  const backHref = backLink(route);

  function workbenchRoute(page: Route, target: WorkbenchSubscreen, projectId?: string, taskId?: string) {
    const origin = page.screen==='assistant'||page.fromAssistant?'assistant':page.screen === 'today' || page.fromWorkbench ? 'today' : 'schedule';
    return workbenchLink(target, page.date, origin, projectId ?? page.projectId, taskId);
  }

  const planSnapshot=useRef<string[]>([]);
  function askAboutItem(prompt:string){assistantThread.current=null;assistantCache.plan=prompt;location.hash=tabLinks.assistant}
  function openEditor(page: Route, target: EditorTarget) {
    setEditorBusy(false);
    setEditTarget(target);
    location.hash = workbenchRoute(page, 'schedule-editor',undefined,page.screen==='task-schedules'?page.taskId:undefined);
  }

  function hidesDock(page: Route) {
    return (
      page.screen==='assistant-memory'||isWorkbenchSubscreen(page.screen) ||
      isMeSubscreen(page.screen) ||
      (page.screen === 'install' && page.installFrom !== 'today')
    );
  }

  function backLink(page: Route) {
    if(page.fromSearch)return tabLinks.today;
    if (page.screen === 'me-stats-detail') {
      const params = new URLSearchParams({ date: page.date });
      if (page.fromGrowth) params.set('from', 'growth');
      else if (page.fromWorkbench) params.set('from', 'today');
      return `${meLinks['me-stats']}?${params}`;
    }
    if(page.screen==='schedule-editor'&&page.taskId)return workbenchRoute(page,'task-schedules',page.projectId,page.taskId);
    if(page.screen==='me-recycle')return meLinks['me-data'];
    if(page.fromGrowth)return tabLinks.growth;
    if(page.fromAssistant)return tabLinks.assistant;
    if (page.screen === 'month') return scheduleLink(page.date);
    if (isWorkbenchSubscreen(page.screen)) {
      if (page.screen !== 'project-stages' && page.projectId) return workbenchRoute(page, 'project-stages');
      return page.fromWorkbench ? tabLinks.today : scheduleLink(page.date);
    }
    if (page.fromAssistant) return tabLinks.assistant;
    if (['me-profile','me-stats','me-layout'].includes(page.screen) && page.fromWorkbench) return tabLinks.today;
    if (isMeSubscreen(page.screen)) return tabLinks.me;
    if (page.screen !== 'install') return undefined;
    if (page.installFrom === 'device') return meLinks['me-device'];
    if (page.installFrom === 'settings') return meLinks['me-appearance'];
    return tabLinks.today;
  }

  useLayoutEffect(() => {
    const parent=currentScreenRef.current
    if(parent && screen!=='assistant'){
      const key=credentialScope+':'+screen+':'+(route.taskId??route.projectId??'')
      if(kind==='pop'||(previous&&backLink(previous)?.split('?')[0]===location.hash.split('?')[0])){
        parent.scrollTop=scrollPositions.current.get(key)??0
      }
    }
    document.title = `${screenTitle[screen]} · Local Workbench`;
    setScrolled((currentScreenRef.current?.scrollTop ?? 0) > 14);
    refreshViewport();
    if (screen !== 'schedule') {
      setMonthLayer(null);
      setArchiveOpen(false);
    }
    if(screen==='schedule')listScroll.current=undefined
    if (screen !== 'schedule' && !isWorkbenchSubscreen(screen)) scheduleScroll.current = null;
    if (screen !== 'schedule-editor' && screen !== 'task-schedules') setEditorBusy(false);
  }, [screen]);

  function renderScreen(page: Route, active: boolean) {
    switch (page.screen) {
      case 'growth':return workspace.phase==='demo'||!demoUid?<p className="me-page-footnote">登录云端账户后查看你的统计数据</p>:!workspace.data?<p className="me-page-footnote">{workspace.phase==='loading'?'正在读取工作台…':'工作台暂未同步'} <button onClick={()=>workspace.retry?.()}>重新加载</button></p>:<Growth key={demoUid} active={active} today={today} uid={demoUid} session={deepSeek} data={workspace.allData??workspace.data}/>;
      case 'me-layout': return <HomeLayout uid={demoUid}/>;
      case 'me-stats-detail':
      case 'me-stats':
      case 'today':
        return (
          <Workbench
            statistics={page.screen === 'me-stats'}
            statsDetail={page.screen === 'me-stats-detail' ? page.statsKind : undefined}
            statsOrigin={page.fromGrowth ? 'growth' : page.fromWorkbench ? 'today' : undefined}
            statsDate={page.date}
            session={deepSeek}
            key={`${today}:${demoUid ?? ''}`}
            today={today}
            active={active}
            demoUid={demoUid}
            workspace={workspace}
            onPlan={prompt=>{assistantThread.current=null;assistantCache.plan=prompt;location.hash=tabLinks.assistant}}
            onEdit={(target) => openEditor(page, target)}
            onStages={(id) => { location.hash = workbenchRoute(page, 'project-stages', id); }}
            onPlans={(id) => { location.hash = workbenchRoute(page, 'task-schedules', undefined, id); }}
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
            onStages={(id, top) => {
              const panel=currentScreenRef.current?.querySelector<HTMLElement>('.agenda-views[data-list] .agenda-checklist')
              if(panel)listScroll.current={date:page.date,top:panel.scrollTop}
              scheduleScroll.current = { date: page.date, top };
              location.hash = workbenchRoute(page, 'project-stages', id);
            }}
            onPlans={(id, top) => {
              const panel=currentScreenRef.current?.querySelector<HTMLElement>('.agenda-views[data-list] .agenda-checklist')
              if(panel)listScroll.current={date:page.date,top:panel.scrollTop}
              scheduleScroll.current = { date: page.date, top };
              location.hash = workbenchRoute(page, 'task-schedules', undefined, id);
            }}
            onPlan={(prompt) => {
              assistantThread.current = null;
              assistantCache.plan = prompt;
              location.hash = tabLinks.assistant;
            }}
            restoreList={listScroll.current}
            restoredScroll={
              scheduleScroll.current?.date === page.date ? scheduleScroll.current.top : undefined
            }
            onEdit={(target, top) => {
              const panel=currentScreenRef.current?.querySelector<HTMLElement>('.agenda-views[data-list] .agenda-checklist')
              if(panel)listScroll.current={date:page.date,top:panel.scrollTop}
              scheduleScroll.current = { date: page.date, top };
              openEditor(page, target);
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
              if (page.taskId||page.fromAssistant||page.projectId || page.fromWorkbench || day === page.date) history.back();
              else location.replace(scheduleLink(day));
            }}
          />
        ) : <p>请从工作台或日程重新打开编辑表单。</p>;
      case 'project-stages':
        return <ProjectStages onPlan={askAboutItem} key={page.projectId} projectId={page.projectId} workspace={workspace} active={active}
          onEdit={(target) => openEditor(page, target)}
          onPlans={(id) => { location.hash = workbenchRoute(page, 'task-schedules', undefined, id); }} />;
      case 'task-schedules': {
        const task = workspace.data?.tasks.find(({ id }) => id === page.taskId);
        return task ? <TaskPlans key={task.id} task={task} settled={active&&!previous} previousIds={previous?.screen==="schedule-editor"&&previous.taskId===task.id?planSnapshot.current:undefined}
          schedules={(workspace.allData ?? workspace.data ?? emptyWorkspace).schedules}
          commit={canCommitWorkspace(workspace) ? workspace.commit : undefined} setBusy={setEditorBusy}
          onEdit={item=>{
            planSnapshot.current=(workspace.allData??workspace.data??emptyWorkspace).schedules.filter(s=>s.task_id===task.id).map(s=>s.id)
            openEditor(page,{table:'schedules',item,taskId:task.id,lockTask:true})
          }} active={active} /> : <p role="status">
            {workspace.phase === 'loading' ? '正在加载任务…' : '当前任务不可用。'}
          </p>;
      }
      case 'month':
        return <ScheduleMonth date={page.date} today={today} workspace={workspace} />;
      case 'assistant-memory':return <MemoryPage key={credentialScope} accountId={demoUid} adding={active&&addingMemory} finish={()=>setAddingMemory(false)}/>;
      case 'assistant':
        return (
          <ReplyLinks.Provider value={replyLinks}>
          {active&&linkedTask&&workspace.data&&<AgendaDetail open={linkedTask} data={workspace.data} allData={workspace.allData} demo={workspace.phase==='demo'} commit={canCommitWorkspace(workspace)?workspace.commit:undefined} onDismiss={()=>linkTask(undefined)} onEdit={target=>openEditor(page,target)} onPlans={id=>{location.hash=workbenchRoute(page,'task-schedules',undefined,id)}} onPlan={prompt=>{linkTask(undefined);assistantThread.current=null;assistantCache.plan=prompt;location.hash=tabLinks.assistant}} setNotice={()=>workspace.retry?.()}/>}
          {active&&linkedFocus&&<FocusEditor mode="edit" data={workspace.allData??workspace.data} initial={linkedFocus} onDismiss={()=>setLinkedFocus(undefined)} onSave={(r)=>persistFocusRecord(focusScope,demoUid,r)}/>}
          <AssistantPage
            key={demoUid ?? 'demo'}
            active={active}
            header={assistantHeader}
            accountId={demoUid}
            deepSeek={deepSeek}
            restoringKey={deepSeekKey === undefined}
            cache={assistantCache}
            selection={assistantThread}
            model={deepSeekModel}
            onModelChange={changeModel}
            workspace={workspace}
          /></ReplyLinks.Provider>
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
      case 'me-recycle':return workspace.phase==='demo'?<p>登录后查看回收站</p>:<Recycle key={credentialScope} refresh={workspace.retry}/>;
      case 'me-data':
        return <DataSyncPage uid={demoUid} workspace={workspace} />;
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
    const meSubpage = isMeSubscreen(screen)||screen==='assistant-memory';
    const editingSchedule = screen === 'schedule-editor';
    const workspaceSubpage = isWorkbenchSubscreen(screen);
    const editorTitle = editTarget
      ? scheduleEditorTitle(editTarget)
      : screenTitle['schedule-editor'];
    const backHref = backLink(page);
    if(screen==='growth')return null;
    const headerScrolled = active ? scrolled : routeTransition.previousScrolled;
    const statsDetailTitle =
      page.statsKind === 'tasks'
        ? '任务明细'
        : page.statsKind === 'focus'
          ? '专注时段'
          : '日程明细';
    const backLabel = page.fromSearch?'工作台':screen === 'me-stats-detail'
      ? '每日统计'
      : page.fromGrowth?'统计':editingSchedule&&page.taskId?'关联日程':screen==='me-recycle'?'数据与同步':page.fromAssistant
      ? 'AI 助手'
      : page.fromWorkbench && (page.screen === 'project-stages' || !page.projectId)
        ? '工作台'
      : meSubpage
        ? '我的'
        : screen === 'install' && installFrom === 'device'
          ? '安装与设备'
          : '返回';
    return screen === 'today' ? (
      <WorkbenchHeader
        dateLabel={dateLabel(today)}
        online={online}
        standalone={standalone}
        avatar={avatar}
        onOpenSearch={() => setGlobalSearchOpen(true)}
      />
    ) : screen === 'schedule' ? (
      <ScheduleHeader
        onOpenArchive={() => setArchiveOpen(true)}
        onOpenSearch={() => setGlobalSearchOpen(true)}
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
      <MeHomeHeader title={screenTitle[screen]} resolvedTheme={resolvedTheme} online={online} />
    ) : (
      <header
        className="top-nav"
        data-scrolled={headerScrolled || undefined}
        data-subpage={meSubpage || workspaceSubpage || undefined}
      >
        <div className="top-nav-left">
          {backHref ? (
            <a
              href={backHref}
              className="nav-back"
              aria-disabled={(workspaceSubpage && editorBusy) || undefined}
              onClick={(event) => {
                if (workspaceSubpage && editorBusy) { event.preventDefault(); return; }
                if(screen==='me-stats'&&page.fromGrowth&&history.state?.growthParent){event.preventDefault();history.back();return}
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
        {meSubpage || workspaceSubpage ? (
          <h1 className="top-nav-title">
            {editingSchedule ? editorTitle : screen === 'me-stats-detail' ? statsDetailTitle : screenTitle[screen]}
          </h1>
        ) : (
          <span className="top-nav-title" aria-hidden="true">
            {screenTitle[screen]}
          </span>
        )}
        <div className="top-nav-right">
          {screen==="assistant-memory"?<button type="button" className="assistant-icon-button" aria-label="新增记忆" onClick={()=>setAddingMemory(true)}><Plus/></button>:!online && (
            <span className="offline-pill" role="status">
              <CloudOff aria-hidden="true" />
              离线
            </span>
          )}
        </div>
      </header>
    );
  }

  // Preserve the reading anchor and draft when a child page covers the assistant.
 const layers=previous?[previous,current]:[current]
 if((assistantCache.runs.size||current.screen==='assistant-memory'||current.fromAssistant)&&!layers.some(page=>page.screen==='assistant'))layers.push({...current,screen:'assistant'})
  function renderDock(page:Route){
 return hidesDock(page)?null:<TabDock page={page} blocked={monthLayer!==null}/>
 }
  return (
    <FocusProvider key={credentialScope} uid={demoUid} theme={resolvedTheme} workspace={workspace}><ReminderProvider onPlan={askAboutItem} key={credentialScope} uid={demoUid} workspace={workspace} onEdit={target=>openEditor(route,target)}
 onPlans={id=>{location.hash=workbenchRoute(route,'task-schedules',undefined,id)}} onStages={id=>{location.hash=workbenchRoute(route,'project-stages',id)}}>
    <div
      ref={appSurface}
      className="app-frame"
      data-screen={screen}
      data-hide-tab-bar={hideTabBar || undefined}
    >
      {!layered && !headerLayered && renderHeader(route, true)}
      <main
        className="screen-stack"
        id="main"
        inert={monthLayer !== null || globalSearchOpen}
        data-search-locked={globalSearchOpen||undefined}
        data-transition={previous ? kind : undefined}
        data-layered={layered || undefined}
        data-header-layered={headerLayered || undefined}
      >
        {layers.map((page) => {
          const active = page === current;const parked=!active&&page!==previous;
          return (
            <div
              key={page.screen}
              style={parked?{display:'none'}:undefined} ref={active ? currentLayerRef : parked?undefined:previousLayerRef}
              className="screen-layer"
              data-current={active || undefined}
              data-foreground={page.screen === routeTransition.foreground || undefined}
              data-without-dock={hidesDock(page) || undefined}
              aria-hidden={active ? undefined : true}
              inert={!active}
            >
              {!parked && (layered || headerLayered) && renderHeader(page, active)}
              <div className="screen-viewport" data-soft-edge={page.screen === "today" || page.screen === "me-stats" || page.screen === "me-stats-detail" || page.screen === "growth" ? page.screen : undefined}>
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
                          scrollPositions.current.set(credentialScope+':'+page.screen+':'+(page.taskId??page.projectId??''),event.currentTarget.scrollTop)
                          const next = event.currentTarget.scrollTop > 14;
                          if (next !== scrolled) setScrolled(next);
                        }
                      : undefined
                  }
                >
                  {renderScreen(page, active)}
                </div>
              </div>
              {!parked&&layered && renderDock(page)}
            </div>
          );
        })}
      </main>
      {demoUid && <WorkspaceFeedback key={credentialScope} view={workspace} />}
      {globalSearchOpen && (
        <GlobalSearch
          data={workspace.allData ?? workspace.data ?? emptyWorkspace}
          scope={demoUid ?? 'demo'}
          today={today}
          onClose={() => setGlobalSearchOpen(false)}
          onSelectEntry={(entry) => setSearchEntry(entry)}
          onSelectFocus={(day) => {
            location.hash = statsDetailLink('focus', day, 'search');
          }}
        />
      )}
      {searchEntry && (
        <AgendaDetail
          key={searchEntry.item.id}
          open={searchEntry}
          data={workspace.data ?? emptyWorkspace}
          allData={workspace.allData}
          demo={workspace.phase === 'demo'}
          commit={canCommitWorkspace(workspace) ? workspace.commit : undefined}
          onDismiss={() => setSearchEntry(undefined)}
          onEdit={(target) => openEditor(route, target)}
          onStages={(id) => {
            setSearchEntry(undefined);
            location.hash = workbenchRoute(route, 'project-stages', id);
          }}
          onPlans={(id) => {
            setSearchEntry(undefined);
            location.hash = workbenchRoute(route, 'task-schedules', undefined, id);
          }}
          onPlan={(prompt) => {
            setSearchEntry(undefined);
            assistantThread.current = null;
            assistantCache.plan = prompt;
            location.hash = tabLinks.assistant;
          }}
          setNotice={() => workspace.retry?.()}
        />
      )}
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
    </div></ReminderProvider></FocusProvider>
  );
}
