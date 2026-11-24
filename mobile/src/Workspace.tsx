import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  Database,
  KeyRound,
  Palette,
  Settings2,
  ShieldCheck,
  UserRound,
  Info,
} from 'lucide-react';
import {
  Assistant,
  AssistantArtwork,
  useAssistantController,
} from '../../src/components/assistant/Assistant';
import {
  AssistantViewCache,
  AssistantViewHost,
  createAssistantViewCache,
} from '../../src/components/assistant/AssistantViewCache';
import { Editor, type EditorSpec } from '../../src/components/Editor';
import { ViewSwitch } from '../../src/components/PageTransition';
import { ScheduleCompletion } from '../../src/components/ScheduleCompletion';
import { ScheduleReview } from '../../src/components/ScheduleReview';
import { appleEase, useMotionMode } from '../../src/components/motion';
import type { AccountProfile } from '../../src/data/session';
import { localDate } from '../../src/domain/dates';
import { dateHeading } from '../../src/presentation/view';
import { validDate } from '../../src/domain/model';
import { activeData } from '../../src/domain/records';
import { CalendarPage } from '../../src/pages/Calendar';
import { Profile } from '../../src/pages/Profile';
import { Settings } from '../../src/pages/Settings';
import { Tasks } from '../../src/pages/Tasks';
import { useStore } from '../../src/state';
import {
  DayAgenda,
  Deadlines,
  Group,
  Home,
  Library,
  LinkRow,
  Projects,
  ScreenTitle,
} from './screens';
import { MobileNavigation, mobileTabs, type MobileTab } from './shell';

const screenTitles = {
  dashboard: '工作台',
  schedule: '日程',
  assistant: 'AI 助手',
  profile: '我的',
  calendar: '日历',
  timeline: '时间轴',
  deadlines: '截止日期',
  'day-deadlines': '当天截止',
  library: '任务与项目',
  projects: '项目',
  independent: '独立任务',
  project: '项目详情',
  archive: '归档',
  'profile-info': '账户信息',
  'profile-security': '安全与登录',
  settings: '设置',
  appearance: '外观',
  data: '数据与备份',
  about: '关于与离线',
};

type ScreenName = keyof typeof screenTitles;
type Screen = { name: ScreenName; projectId?: string };
type Navigation = { tab: MobileTab; screens: Screen[]; direction: 1 | -1; axis: 'x' | 'y' };

function ScrollPane({
  children,
  viewKey,
  positions,
}: {
  children: ReactNode;
  viewKey: string;
  positions: Map<string, number>;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const pane = scroll.current;
    if (pane) pane.scrollTop = positions.get(viewKey) ?? 0;
  }, [viewKey, positions]);
  return (
    <div
      ref={scroll}
      className="phone-scroll"
      onScroll={(event) => positions.set(viewKey, event.currentTarget.scrollTop)}
    >
      <div className="phone-page">{children}</div>
    </div>
  );
}

export function MobileWorkspace({
  profile,
  onProfileChange,
  onLogout,
}: {
  profile: AccountProfile;
  onProfileChange: (profile: AccountProfile) => void;
  onLogout: () => Promise<void>;
}) {
  const { data, loading, error, toast, reload, report } = useStore();
  const active = useMemo(() => activeData(data), [data]);
  const [navigation, setNavigation] = useState<Navigation>({
    tab: 'dashboard',
    screens: [{ name: 'dashboard' }],
    direction: 1,
    axis: 'y',
  });
  const [editor, setEditor] = useState<EditorSpec | null>(null);
  const [today, setToday] = useState(localDate);
  const [date, setDate] = useState(today);
  const [positions] = useState(() => new Map<string, number>());
  const { tab, screens, axis, direction } = navigation;
  const screen = screens.at(-1)!;
  const name = screen.name;
  const parent = screens.at(-2);
  const routeKey = `${tab}:${name}${screen.projectId ? ':' + screen.projectId : ''}`;
  const assistant = useAssistantController(name === 'assistant', true);
  const [assistantCache] = useState(createAssistantViewCache);
  const motionMode = useMotionMode();
  const reduced = motionMode !== 'full';

  useEffect(() => {
    const tick = () => setToday(localDate());
    window.addEventListener('focus', tick);
    const timer = window.setInterval(tick, 30000);
    return () => {
      window.removeEventListener('focus', tick);
      window.clearInterval(timer);
    };
  }, []);

  const push = (next: ScreenName, projectId?: string) => {
    positions.delete(`${tab}:${next}${projectId ? ':' + projectId : ''}`);
    setNavigation(({ screens: previous }) => ({
      tab,
      screens: [...previous, { name: next, projectId }],
      direction: 1,
      axis: 'x',
    }));
  };
  const back = () => {
    setNavigation((current) =>
      current.screens.length > 1
        ? { ...current, screens: current.screens.slice(0, -1), direction: -1, axis: 'x' }
        : current,
    );
  };
  const go = (target: MobileTab, api = false) => {
    if (target === 'assistant') {
      if (name !== 'assistant') assistant.focusLatestOnEntry();
      if (tab !== 'assistant' || api) {
        assistant.setSettings(api);
        assistant.setSidebar(false);
      }
    }
    if (target === tab && !parent) return;
    const forward = mobileTabs.indexOf(target) >= mobileTabs.indexOf(tab);
    setNavigation({
      tab: target,
      screens: [{ name: target }],
      direction: target === tab ? -1 : forward ? 1 : -1,
      axis: target === tab ? 'x' : 'y',
    });
  };
  const showToday = () => {
    setDate(today);
    go('schedule');
  };
  const changeDate = (next: string) => {
    if (validDate(next)) setDate(next);
  };

  let content: ReactNode;
  switch (name) {
    case 'dashboard':
      content = (
        <Home
          today={today}
          data={active}
          openDay={showToday}
          openDue={() => push('deadlines')}
          openLibrary={() => push('library')}
          openProjects={() => push('projects')}
          create={() => setEditor({ table: 'tasks' })}
        />
      );
      break;
    case 'schedule':
    case 'timeline':
      content = (
        <DayAgenda
          today={today}
          date={date}
          data={active}
          onDate={changeDate}
          onCalendar={() => push('calendar')}
          onTimeline={() => push('timeline')}
          onDeadlines={() => push('day-deadlines')}
          edit={setEditor}
          timeline={name === 'timeline'}
        />
      );
      break;
    case 'calendar':
      content = (
        <CalendarPage
          today={today}
          initialDate={date}
          compact
          onBack={back}
          onDateSelect={(selected) => {
            changeDate(selected);
            back();
          }}
        />
      );
      break;
    case 'deadlines':
    case 'day-deadlines':
      content = (
        <>
          <ScreenTitle
            title={screenTitles[name]}
            subtitle={name === 'day-deadlines' ? dateHeading(date) : undefined}
          />
          <Deadlines
            today={today}
            data={active}
            edit={setEditor}
            date={name === 'day-deadlines' ? date : undefined}
          />
        </>
      );
      break;
    case 'library':
      content = (
        <>
          <ScreenTitle title="任务与项目" />
          <Library
            data={active}
            archived={
              data.projects.filter((project) => project.archived_at).length +
              data.tasks.filter(
                (task) =>
                  task.archived_at &&
                  !data.projects.some(
                    (project) => project.id === task.project_id && project.archived_at,
                  ),
              ).length
            }
            openIndependent={() => push('independent')}
            openProjects={() => push('projects')}
            openArchive={() => push('archive')}
          />
        </>
      );
      break;
    case 'projects':
      content = (
        <Projects
          data={active}
          allTasks={data.tasks}
          openProject={(id) => push('project', id)}
          edit={setEditor}
        />
      );
      break;
    case 'independent':
    case 'project':
    case 'archive':
      content =
        name === 'project' &&
        !active.projects.some((project) => project.id === screen.projectId) ? (
          <>
            <ScreenTitle title="项目详情" />
            <p className="phone-empty">该项目已移出当前列表。</p>
          </>
        ) : (
          <Tasks
            initialProject={screen.projectId}
            mobileScope={name === 'project' ? 'projects' : name}
            edit={setEditor}
          />
        );
      break;
    case 'assistant':
      content = <AssistantViewHost cache={assistantCache} />;
      break;
    case 'profile':
    case 'profile-info':
    case 'profile-security':
      content = (
        <>
          <ScreenTitle title={screenTitles[name]} />
          <Profile
            profile={profile}
            onProfileChange={onProfileChange}
            onLogout={onLogout}
            mobileSection={
              name === 'profile' ? 'overview' : name === 'profile-info' ? 'info' : 'security'
            }
            overviewActions={
              name === 'profile' ? (
                <Group>
                  <LinkRow icon={UserRound} title="账户信息" onClick={() => push('profile-info')} />
                  <LinkRow
                    icon={ShieldCheck}
                    title="安全与登录"
                    onClick={() => push('profile-security')}
                  />
                  <LinkRow icon={Settings2} title="设置" onClick={() => push('settings')} />
                </Group>
              ) : undefined
            }
          />
        </>
      );
      break;
    case 'settings':
      content = (
        <>
          <ScreenTitle title="设置" />
          <Group>
            <LinkRow icon={Palette} title="外观" onClick={() => push('appearance')} />
            <LinkRow
              icon={KeyRound}
              title="工作台助手 API 设置"
              onClick={() => go('assistant', true)}
            />
            <LinkRow icon={Database} title="数据与备份" onClick={() => push('data')} />
            <LinkRow icon={Info} title="关于与离线" onClick={() => push('about')} />
          </Group>
        </>
      );
      break;
    case 'appearance':
    case 'data':
    case 'about':
      content = (
        <>
          <ScreenTitle title={screenTitles[name]} />
          <Settings mobile mobileSection={name} onAssistantSettings={() => go('assistant', true)} />
        </>
      );
      break;
  }

  const fillsContent = name === 'assistant' || name === 'timeline';
  return (
    <MotionConfig reducedMotion={reduced ? 'always' : 'never'}>
      <div className="mobile-workspace">
        {error && (
          <div className="phone-error" role="alert">
            <span>{error}</span>
            <button type="button" onClick={() => void reload().catch(report)}>
              重试
            </button>
          </div>
        )}
        <main className="phone-main">
          {loading ? (
            <div className="phone-page phone-loading" role="status" aria-label="正在读取本地工作台">
              <div className="skeleton" />
              <div className="skeleton" />
            </div>
          ) : (
            <ViewSwitch
              layout="viewport"
              className="route-switch phone-switch"
              viewKey={routeKey}
              page={name}
              axis={axis}
              direction={direction}
              order={mobileTabs.indexOf(tab)}
            >
              <div className="phone-surface">
                {parent && (
                  <header className="phone-nav">
                    <button type="button" className="phone-back" onClick={back}>
                      <ChevronLeft size={24} aria-hidden="true" />
                      <span>返回{screenTitles[parent.name]}</span>
                    </button>
                  </header>
                )}
                {fillsContent ? (
                  content
                ) : (
                  <ScrollPane viewKey={routeKey} positions={positions}>
                    {content}
                  </ScrollPane>
                )}
              </div>
            </ViewSwitch>
          )}
        </main>
        <MobileNavigation page={tab} go={go} />
        <AnimatePresence>
          {editor && (
            <Editor
              key={`${editor.table}:${editor.record?.id ?? 'new'}`}
              spec={editor}
              mobile
              close={() => setEditor(null)}
            />
          )}
        </AnimatePresence>
        <AnimatePresence>
          {toast && (
            <motion.div
              className="toast phone-toast"
              key={toast}
              role="status"
              initial={{ opacity: 0, y: reduced ? 0 : 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: reduced ? 0 : 6 }}
              transition={{ duration: reduced ? 0.12 : 0.24, ease: appleEase }}
            >
              <CheckCircle2 size={17} />
              {toast}
            </motion.div>
          )}
        </AnimatePresence>
        <AssistantViewCache cache={assistantCache} active={!loading && name === 'assistant'}>
          <Assistant controller={assistant} mobile />
        </AssistantViewCache>
        <AssistantArtwork
          controller={assistant}
          active={!loading && name === 'assistant' && !assistant.sidebar}
          mobile
        />
        <ScheduleCompletion />
        <ScheduleReview
          transitionKey={`${routeKey}:${date}:${assistant.settings}:${assistant.viewSession}`}
          blocked={
            !!editor ||
            !!assistant.previewAttachment ||
            assistant.voice.busy ||
            assistant.sending ||
            assistant.picking
          }
        />
      </div>
    </MotionConfig>
  );
}
