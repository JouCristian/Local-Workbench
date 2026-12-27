import {scheduleLink} from './navigation'
import {startOfWeek} from './SchedulePage'
import {addDays} from '../../src/domain/dates'
import {useCallback} from 'react'
import type {DaySpan} from './AgendaViews'
import {useCalendarPager} from './use-calendar-pager'
import './agenda-span.css'
import {useTimelineDrag} from './timeline-drag'
import {conflictText as dragConflict} from './agenda-planning'
import {SaveFeedbackContent,useSaveFeedback} from './SaveFeedback'
import {ListChecks, BellRing as PointBell} from 'lucide-react'
import {pointState} from './point-reminders'
import './point-reminders.css'
import {useTimelineZoom} from './use-timeline-zoom';
import { AgendaSwipe } from './AgendaSwipe';
import { AllDayStrip, AgendaTabs } from './AgendaViews';
import { onDay } from './agenda-planning';
import { useReminders, scheduleSlot } from './Reminders';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from 'react';
import { CalendarDays, ChevronRight, Flag, Folder, List, Plus, SquareCheck } from 'lucide-react';
import {
  calendarDate,
  compareSchedules,
  formatDate,
  localDate,
  scheduleTime,
} from '../../src/domain/dates';
import { periodLabels, statusLabels, type Schedule, type Task } from '../../src/domain/model';
import { AgendaWeek } from './AgendaWeek';
import { AgendaCollection } from './AgendaCollection';
import {calendarMotionReduced } from './use-calendar-pager';
import { AgendaDetail, type AgendaEntry as Entry } from './AgendaDetail';
import { MobileSheet } from './MobileSheet';
import { FogSwap } from './FogSwap';
import { dateLabel, dateMarks, scheduleTone } from './SchedulePage';
import type { EditorTarget } from './ScheduleEditor';
import {
  canCommitWorkspace,
  emptyWorkspace,
  workspaceLabel,
  type WorkspaceView,
} from './cloud-workspace';
import { scopedDemoKey } from './demo-storage';
import { demoDate, readScheduleCompletions, scheduleDemo } from './schedule-demo';
import {
  clockLabel,

  hitHeight,
  layoutDay,
  minutesPerDay,
  scheduleCardHeight,

} from './schedule-layout';

const groups = ['morning', 'afternoon', 'evening'] as const;
const actions = [
  { table: 'schedules', label: '新建日程', icon: CalendarDays },
  { table: 'tasks', label: '新建任务', icon: SquareCheck },
  { table: 'projects', label: '新建项目', icon: Folder },
  { table: 'events', label: '新建特殊日期', icon: Flag },
] as const;
const entryNames = {
  schedule: '日程',
  deadline: '任务',
  project: '项目',
  event: '固定事件',
  rest: '休息日',
};
function useMinute(active: boolean) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!active) return;
    let timer: number;
    function update() {
      const next = new Date();
      setNow(next);
      window.clearTimeout(timer);
      timer = window.setTimeout(update, 60000 - (next.getTime() % 60000));
    }
    update();
    document.addEventListener('visibilitychange', update);
    window.addEventListener('pageshow', update);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', update);
      window.removeEventListener('pageshow', update);
    };
  }, [active]);
  return now;
}

const resting = { opacity: 1, transform: 'none' };
function renderedFrame(panel: HTMLElement) {
  const { opacity, transform } = getComputedStyle(panel);
  return { opacity, transform };
}

function deadlineTone(item: Task, today: string, time: string) {
  if (item.status === 'done') return 'rest';
  if (
    item.due_date &&
    (item.due_date < today || (item.due_date === today && item.due_time && item.due_time < time))
  )
    return 'urgent';
  return item.priority==='high'?(item.urgency==='urgent'?'urgent':'deadline'):item.priority==='low'?'low':'work';
}

export function SchedulePage({
  date,
  today,
  active,
  demoUid,
  workspace,
  onEdit,
  restoredScroll,
  restoreList,
  archiveOpen,
  onCloseArchive,
  onStages,
  onPlans,
  onPlan,
}: {
  date: string;
  today: string;
  active: boolean;
  demoUid?: string;
  workspace: WorkspaceView;
  onEdit: (target: EditorTarget, scrollTop: number) => void;
  restoredScroll?: number;
  restoreList?:{date:string;top:number};
  archiveOpen: boolean;
  onCloseArchive: () => void;
  onStages: (id: string, top: number) => void;
  onPlans: (id: string, top: number) => void;
  onPlan?: (prompt: string) => void;
}) {
  const [sampleDate] = useState(() => demoDate(today));
  const sample = useMemo(() => scheduleDemo(sampleDate), [sampleDate]);
  const demo = workspace.phase === 'demo';
  const data = demo ? sample : (workspace.data ?? emptyWorkspace);
  const allData = workspace.allData ?? data;
  const commit = workspace.commit;
  const canWrite = canCommitWorkspace(workspace);
  const marks = useMemo(() => dateMarks(data), [data]);
  const now = useMinute(active);
  const minute = now.getHours() * 60 + now.getMinutes();
  const nowLabel = clockLabel(minute);
  const [displayedDate, setDisplayedDate] = useState(date);
  const todaySelected = date === localDate(now);

  const [list, setList] = useState(restoreList?.date===date);
  const [retired,retireTimeline]=useState(list)
  useEffect(()=>{
    if(!list){retireTimeline(false);return}
    const id=setTimeout(()=>retireTimeline(true),calendarMotionReduced()?0:530)
    return ()=>clearTimeout(id)
  },[list])
  const listPanel=useRef<HTMLDivElement>(null)
  useLayoutEffect(()=>{if(listPanel.current&&restoreList?.date===date)listPanel.current.scrollTop=restoreList.top},[])

  const [open, setOpen] = useState<Entry | null>(null);
  const [pressTime,setPressTime]=useState('')
  const [menu, setMenu] = useState<'create' | 'library' | null>(null);
  const [notice, setNotice] = useState('');
  const scroll = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const positioned = useRef(new WeakMap<HTMLElement, number>());
  const restoration = useRef(restoredScroll);
  const transitions = useRef<Animation[]>([]);
  const lastRequestedDate = useRef(date);
  const press = useRef<{ x: number; y: number; timer: number } | null>(null);
  const key = scopedDemoKey(`workbench:mobile-schedule-executions:${sampleDate}`, demoUid);
  const [demoCompletions, setDemoCompletions] = useState(() => readScheduleCompletions(key));
  const { marks: reminderMarks } = useReminders();
  const [span,setSpan]=useState<DaySpan>(1)
  const multi=span!==1&&!list
  const swipeTarget=useRef('')
  const [landed,setLanded]=useState('')
  const shift=useCallback((d:string,n:number)=>addDays(d,n*(list?1:span)),[span,list])
  const browse=useCallback((d:string)=>{
    swipeTarget.current=d
    location.hash=scheduleLink(d)
  },[])
  const pager=useCalendarPager(date,shift,browse,true)
  const sliding=swipeTarget.current===date
  const headerMove=useRef<{top:number;animations:Animation[]}>({top:NaN,animations:[]})
  const frames=useRef(new Map<string,{rect:DOMRect;opacity:string}>())
  function switchView(value:DaySpan|0){
    if(value===span&&!list)return
    const stage=viewport.current?.parentElement
    if(stage&&multi!==(value===3||value===7)){
      const motion=headerMove.current
      motion.top=stage.getBoundingClientRect().top
      motion.animations.forEach(a=>a.cancel())
      motion.animations=[]
    }
    if(value&&!list&&value!==span&&!calendarMotionReduced()){
      frames.current.clear()
      scroll.current?.querySelectorAll<HTMLElement>('[data-item]').forEach(el=>frames.current.set(el.dataset.item!,{rect:el.getBoundingClientRect(),opacity:getComputedStyle(el).opacity}))
    }
    setLanded("")
    if(value)setSpan(value)
    setList(!value)
  }
  const hourHeight=useTimelineZoom(viewport,scopedDemoKey('wb:hour-height',demoUid),clearPress,multi)
  const timelineHeight=hourHeight*24,clockPixels=(t:number)=>t*hourHeight/60
  const [drop,setDrop]=useState<Schedule>()
  useEffect(()=>setDrop(undefined),[date,active,list])
  const readDay=useMemo(()=>{
    const cache=new Map<string,ReturnType<typeof collect>>()
    const source=drop?data.schedules.map(s=>s.id===drop.id?drop:s):data.schedules
    function collect(day:string){
      const schedules = source
      .filter((item) => onDay(item, day))
      .map((item) =>
        demo && Object.hasOwn(demoCompletions, item.id)
          ? { ...item, completed_at: demoCompletions[item.id] }
          : item,
      )
      .sort(compareSchedules);
    const deadlines = data.tasks.filter((item) => item.due_date === day);
    const events = data.events.filter((item) => item.date === day);
    return { schedules, deadlines, events, timed: layoutDay(schedules, deadlines, day,hourHeight,multi) };
    }
    return (day:string)=>{
      const existing=cache.get(day)
      if(existing)return existing
      const content=collect(day)
      if(cache.size>=42)cache.delete(cache.keys().next().value!)
      cache.set(day,content)
      return content
    }
  },[data,drop,demo,demoCompletions,hourHeight,multi])

  const shown=sliding||multi?date:displayedDate
  const visible = readDay(shown);
  const next = shown !== date ? readDay(date) : null;
  const { schedules } = visible;
  const pointCount = (next ?? visible).schedules.filter(s=>s.reminder).length;
  const scheduleCount = (next ?? visible).schedules.length-pointCount;
  const deadlineCount = (next ?? visible).deadlines.length;
  const counter=useRef<HTMLElement>(null)
  const counterWidth=useRef(0)
  const counterMotion=useRef<Animation|null>(null)
  useLayoutEffect(()=>{
    const el=counter.current,plate=el?.querySelector('i')
    if(!el||!plate)return
    const width=el.getBoundingClientRect().width
    const before=counterWidth.current*(counterMotion.current?new DOMMatrixReadOnly(getComputedStyle(plate).transform).a:1)
    counterMotion.current?.cancel()
    counterWidth.current=width
    if(!width||!before||Math.abs(before-width)<1||calendarMotionReduced())return
    const motion=plate.animate([{transform:'scaleX('+before/width+')'},{transform:'scaleX(1)'}],
      {duration:490,easing:'cubic-bezier(.25,.82,.24,1.04)'})
    counterMotion.current=motion
    motion.onfinish=()=>{if(counterMotion.current===motion)counterMotion.current=null}
  },[scheduleCount,deadlineCount,pointCount])
  const taskById = useMemo(() => new Map(data.tasks.map((task) => [task.id, task])), [data]);

  const lastPanel=useRef<HTMLElement|null>(null)
  function positionDay(panel: HTMLElement, day: string, content: ReturnType<typeof readDay>) {
    const axis = panel.querySelector<HTMLElement>('.agenda-axis');
    if (!axis) return;
    const top =
      axis.offsetTop - (panel.querySelector<HTMLElement>('.all-day-expand')?.offsetHeight ?? 0);
    const earlierTop = positioned.current.get(panel);
    if (earlierTop !== undefined) {
      // Preserve the visible time when sync changes the height of the all-day section.
      if (panel.scrollTop >= earlierTop && top !== earlierTop) panel.scrollTop += top - earlierTop;
    } else if (workspace.phase !== 'loading' || day === localDate(now)) {
      const first = content.timed.find((item) => item.kind === 'schedule') ?? content.timed[0];
      const hasAllDay =
        content.events.length ||
        content.schedules.some((item) => item.period !== 'exact') ||
        content.deadlines.some((item) => !item.due_time);
      const target = day === localDate(now) ? minute : (first?.start ?? (hasAllDay ? null : 480));
      const restore=panel.hasAttribute('data-agenda-committed')?restoration.current:undefined
      panel.scrollTop =
          restore ??
          (target === null
            ? 0
            : top + clockPixels(target) - Math.min(panel.clientHeight * 0.27, 116));
      if(restore!==undefined)restoration.current = undefined;
    } else return;
    positioned.current.set(panel, top);
  }

  useLayoutEffect(() => {
    clearPress();
    setOpen(null);
    setMenu(null);
    setNotice('');
  }, [date, active]);

  useLayoutEffect(() => {
    if (!active || !viewport.current) return;
    if(multi)return
    const center=scroll.current
    if(center!==lastPanel.current){
      if(center&&!sliding)positioned.current.delete(center)
      lastPanel.current=center
    }
    for (const panel of viewport.current.querySelectorAll<HTMLElement>('[data-agenda-date]')) {
      if(panel.closest('[data-side]')){
        if(!positioned.current.has(panel))positionDay(panel,panel.dataset.agendaDate!,readDay(panel.dataset.agendaDate!))
        continue
      }
      if (panel.dataset.agendaDate === shown) positionDay(panel, shown, visible);
      else if (next) positionDay(panel, date, next);
    }
  });

  useLayoutEffect(() => {
    const previousRequest = lastRequestedDate.current;
    lastRequestedDate.current = date;
    const stage = viewport.current;
    const base = stage?.querySelector<HTMLElement>('[data-agenda-committed]');
    const incoming = stage?.querySelector<HTMLElement>('[data-agenda-pending]');
    const interrupted = transitions.current.some(
      (animation) => animation.playState === 'running' || animation.pending,
    );
    const from = base ? renderedFrame(base) : resting;
    transitions.current.forEach((animation) => animation.cancel());
    transitions.current = [];
    // A page already visible under the finger must not replay its card entrance.
    if(sliding)setLanded(date)
    else if(previousRequest!==date)setLanded('')
    if(list||multi||sliding){
      swipeTarget.current=''
      if(displayedDate!==date)setDisplayedDate(date)
      return
    }
    if (!active || !base || (!incoming && !interrupted)) return;

    const reduced = calendarMotionReduced();
    const direction = date > (date === previousRequest ? displayedDate : previousRequest) ? 1 : -1;
    const shifted = (offset: number, opacity: number) => ({
      opacity,
      transform: reduced ? 'none' : `translate3d(${offset * direction}px,0,0) scale(.985)`,
    });
    const timing = {
      duration: reduced ? 100 : incoming ? 550 : 340,
      easing: 'cubic-bezier(.22,1,.36,1)',
      fill: 'both' as const,
    };
    const animations = incoming
      ? [
          base.animate([from, shifted(24, 0.26)], timing),
          incoming.animate([shifted(-38, 0), resting], timing),
        ]
      : [base.animate([from, resting], timing)];
    transitions.current = animations;
    void Promise.all(animations.map((animation) => animation.finished)).then(
      () => {
        if (transitions.current !== animations) return;
        if (incoming) {
          // Keep the finished frame until React promotes this panel and reveals its cards.
          setDisplayedDate(date);
        } else {
          transitions.current = [];
          animations.forEach((animation) => animation.cancel());
        }
      },
      () => {},
    );
  }, [active, date, displayedDate,list,multi,sliding]);

  useLayoutEffect(
    () => () => {
      transitions.current.forEach((animation) => animation.cancel());
      transitions.current = [];
    },
    [],
  );

  useEffect(() => {
    if (!active || !todaySelected || displayedDate !== date) return;
    const panel = scroll.current;
    if (!panel){
      const back=()=>setList(false)
      window.addEventListener('workbench:schedule-today',back)
      return ()=>window.removeEventListener('workbench:schedule-today',back)
    }
    let frame = 0,
      seeking = false;
    const settle = () => {
      seeking = false;
    };
    const interrupt = () => {
      if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
      if (seeking) panel.scrollTo({ top: panel.scrollTop, behavior: 'instant' });
      seeking = false;
    };
    const positionNow = () => {
      setList(false);
      interrupt();
      const axis = panel.querySelector<HTMLElement>('.agenda-axis');
      if (!axis) return;
      const start = panel.scrollTop;
      const target = Math.max(
        0,
        Math.min(
          panel.scrollHeight - panel.clientHeight,
          axis.offsetTop + clockPixels(minute) - Math.min(panel.clientHeight * 0.27, 116),
        ),
      );
      const delta = target - start;
      if (calendarMotionReduced() || Math.abs(delta) < 2) {
        panel.scrollTop = target;
        return;
      }
      // WebKit hands momentum to the scrolling thread. Chromium may commit one
      // extra compositor frame after cancellation, so drive it on the frame clock.
      if (!/Chrome\//.test(navigator.userAgent)) {
        seeking = true;
        panel.scrollTo({ top: target, behavior: 'smooth' });
        return;
      }
      cancelAnimationFrame(frame);
      const duration = Math.min(1000, 460 + Math.sqrt(Math.abs(delta)) * 14);
      let began: number | undefined;
      const tick = (now: number) => {
        began ??= now;
        const t = Math.min(1, (now - began) / duration);
        panel.scrollTop = target - delta * (1 - t) ** 3;
        frame = t < 1 ? requestAnimationFrame(tick) : 0;
      };
      frame = requestAnimationFrame(tick);
    };
    panel.addEventListener('scrollend', settle);
    const events = ['touchstart', 'wheel', 'keydown'];
    for (const type of events) panel.addEventListener(type, interrupt, { passive: true });
    window.addEventListener('workbench:schedule-today', positionNow);
    return () => {
      panel.removeEventListener('scrollend', settle);
      interrupt();
      for (const type of events) panel.removeEventListener(type, interrupt);
      window.removeEventListener('workbench:schedule-today', positionNow);
    };
  }, [active, todaySelected, minute, displayedDate, date,list,retired,span]);

  useEffect(() => () => window.clearTimeout(press.current?.timer), []);

  function clearPress() {
    window.clearTimeout(press.current?.timer);
    press.current = null;
  }

  function openEditor(target: EditorTarget) {
    onEdit(target, scroll.current?.scrollTop ?? 0);
  }

  function startPress(event: PointerEvent<HTMLDivElement>) {
    if (
      !canWrite ||
      displayedDate !== date ||
      !event.isPrimary ||
      event.button !== 0 ||
      (event.target as Element).closest('button')
    )
      return;
    clearPress();
    const y = event.clientY - event.currentTarget.getBoundingClientRect().top;
    const time = Math.max(
      0,
      Math.min(1435, Math.floor(((y / timelineHeight) * minutesPerDay) / 5) * 5),
    );
    press.current = {
      x: event.clientX,
      y: event.clientY,
      timer: window.setTimeout(() => {
        press.current = null;
        setPressTime(clockLabel(time));setMenu('create')
      }, 480),
    };
  }

  function untimed(entry: Exclude<Entry, { kind: 'project' }>, detailed = false) {
    const { item, kind } = entry;
    const tone =
      kind === 'schedule'
        ? scheduleTone(entry.item, taskById.get(entry.item.task_id ?? ''))
        : kind === 'deadline'
          ? deadlineTone(entry.item, today, nowLabel)
          : kind;
    const card = (
      <button
        key={item.id}
        type="button"
        style={{'--pigment':'tint' in item?item.tint??undefined:undefined} as CSSProperties} className="agenda-untimed" data-arrangement={kind} data-point={entry.kind==='schedule'&&entry.item.reminder?pointState(entry.item,now):undefined} data-kind={entry.kind}
        data-muted={
          (entry.kind === 'schedule' &&
            ['skip', 'cancel'].includes(reminderMarks[scheduleSlot(entry.item)])) ||
          undefined
        }
        data-tone={tone}
        onClick={() => setOpen(entry)}
      >
        <strong>
          {entry.kind==='schedule'&&entry.item.reminder&&<PointBell size={15}/>}{kind==='deadline'&&<ListChecks size={16} aria-hidden="true"/>}{item.title}
          {detailed && (
            <small>
              {entry.kind === 'schedule'
                ? scheduleTime(entry.item)
                : entry.kind === 'deadline'
                  ? entry.item.due_time || '全天'
                  : '全天'}
            </small>
          )}
        </strong>
        <span>
          {kind === 'schedule'
            ? entry.item.reminder&&!reminderMarks[scheduleSlot(entry.item)]?pointState(entry.item,now):entry.item.completed_at
              ? '已执行'
              : reminderMarks[scheduleSlot(entry.item)] === 'skip'
                ? '已跳过'
                : reminderMarks[scheduleSlot(entry.item)] === 'cancel'
                  ? '已取消'
                  : '日程'
            : kind === 'deadline'
              ? entry.item.status === 'done'
                ? '已完成'
                : '截止任务'
              : entryNames[kind]}
        </span>
      </button>
    );
    if (
      !detailed ||
      !canWrite ||
      !commit ||
      (entry.kind !== 'schedule' && entry.kind !== 'deadline')
    )
      return card;
    const done =
      entry.kind === 'schedule' ? !!entry.item.completed_at : entry.item.status === 'done';
    const muted =
      entry.kind === 'schedule' &&
      ['skip', 'cancel'].includes(reminderMarks[scheduleSlot(entry.item)]);
    async function update() {
      const now = new Date().toISOString();
      if (entry.kind === 'schedule')
        await commit!([
          {
            table: 'schedules',
            expected: entry.item.updated_at,
            record: { ...entry.item, completed_at: done ? null : now, updated_at: now },
          },
        ]);
      else if (entry.kind === 'deadline')
        await commit!([
          {
            table: 'tasks',
            expected: entry.item.updated_at,
            record: { ...entry.item, status: done ? 'todo' : 'done', updated_at: now },
          },
        ]);
    }
    return (
      <AgendaSwipe
        key={item.id}
        done={done}
        toggle={muted ? undefined : update}
        edit={() =>
          openEditor(
            entry.kind === 'schedule'
              ? { table: 'schedules', item: entry.item }
              : { table: 'tasks', item: entry.item },
          )
        }
      >
        {card}
      </AgendaSwipe>
    );
  }

  const [dragError,dragReport]=useState('')
  const dragSave=useSaveFeedback()
  const dragging=useTimelineDrag(date+list+String(active),hourHeight,s=>{dragReport('');setDrop(s)})
  const overlap=drop?dragConflict([drop],data.schedules.filter(s=>!['cancel','skip'].includes(reminderMarks[scheduleSlot(s)]))):''
  type Timed=ReturnType<typeof readDay>['timed']
  const [cluster,expandCluster]=useState<{day:string;rows:Timed}>()
  function timedCards(day:string,timed:ReturnType<typeof readDay>['timed']){
    const timelineToday=day===localDate(now)
    const groups:{rows:Timed;end:number}[]=[]
    for(const entry of timed){
      const bottom=Math.max(entry.end,entry.start+19*60/hourHeight)
      const tail=groups.at(-1)
      if(multi&&tail&&entry.start<tail.end){
        tail.rows.push(entry)
        tail.end=Math.max(tail.end,bottom)
      }else groups.push({rows:[entry],end:bottom})
    }
    return groups.flatMap(({rows,end})=>{
      const first=rows[0]
      if(multi&&first.lanes>1&&(span===7||first.lanes>2||rows.some(x=>x.item.title.length>3&&clockPixels(x.end-x.start)<40))){
        const count=rows.length
        return [<button type="button" key={'group'+first.item.id} className="span-overlap"
          aria-label={clockLabel(first.start)+' 起，'+count+' 项安排，查看明细'}
          style={{top:clockPixels(first.start),height:Math.max(22,clockPixels(Math.min(1440,end)-first.start))}}
          onClick={()=>expandCluster({day,rows})}>
          <b>{count} 项</b>
          {clockPixels(end-first.start)>45&&<small>{clockLabel(first.start)}</small>}
          {clockPixels(end-first.start)>76&&rows.slice(0,3).map(x=><span key={x.item.id}>{x.item.title}</span>)}
        </button>]
      }
      return rows.map((entry) => {
                const related =
                  entry.kind === 'schedule' && entry.item.task_id
                    ? taskById.get(entry.item.task_id)
                    : undefined;
                const tone =
                  entry.kind === 'deadline'
                    ? deadlineTone(entry.item, today, nowLabel)
                    : scheduleTone(entry.item, related);
                const point=entry.kind==='schedule'&&entry.item.reminder?entry.item:null
                const height = clockPixels(entry.end - entry.start);
                const minimum = multi?19: entry.kind === 'schedule' ? scheduleCardHeight : hitHeight;
                const mark =
                  entry.kind === 'schedule' && !entry.item.completed_at
                    ? reminderMarks[scheduleSlot(entry.item)]
                    : undefined;
                const status =
                  mark === 'skip'
                    ? '已跳过'
                    : mark === 'cancel'
                      ? '已取消'
                      : point?pointState(point,now):entry.kind === 'schedule' && entry.item.completed_at
                        ? '已执行'
                        : entry.kind === 'schedule' &&
                            timelineToday &&
                            entry.start <= minute &&
                            minute < entry.end
                          ? '进行中'
                          : entry.kind === 'schedule'
                            ? '未执行'
                            : statusLabels[entry.item.status];
                const time =
                  entry.kind === 'schedule' && entry.item.end_date
                    ? (day !== entry.item.date ? '续 · ' : '') +
                      clockLabel(entry.start) +
                      '–' +
                      clockLabel(entry.end) +
                      (day !== entry.item.end_date ? ' 跨天' : '')
                    : entry.end !== entry.start
                      ? `${clockLabel(entry.start)}–${clockLabel(entry.end)}`
                      : clockLabel(entry.start);
                return (
                  <button
                    type="button"
                    key={entry.item.id}
                    data-complete={multi&&(status==="已执行"||entry.kind==="deadline"&&entry.item.status==="done")||undefined}
                    data-short={multi&&height<37||undefined} data-item={entry.item.id} className="agenda-entry" data-arrangement={entry.kind} data-live={status==='进行中'||undefined} data-point={point?status:undefined}
                    data-tone={tone}
                    data-compact={height < minimum || undefined}
                    data-kind={entry.kind}
                    data-muted={mark === 'skip' || mark === 'cancel' || undefined}
                    aria-label={`${entry.item.title}，${time}，${status}`}
                    style={
                      {
                        '--pigment':entry.item.tint??undefined, top: clockPixels(entry.start),
                        height: Math.max(height, minimum),
                        '--agenda-lane': entry.lane,
                        '--agenda-lane-count': entry.lanes,
                        '--agenda-entry-height': `${height}px`,
                      } as CSSProperties
                    }
                    onPointerDown={e=>{if(canWrite&&entry.kind==='schedule'&&!mark)dragging.press(e,entry.item,entry.start,entry.end)}}
                    onContextMenu={e=>e.preventDefault()}
                    onClick={() => {if(!dragging.blocked())setOpen(entry)}}
                  >
                    <span className="agenda-entry-duration" aria-hidden="true" />
                    {multi&&height>=43&&<time className="span-time">{clockLabel(entry.start)}</time>}
                    <strong style={multi?{WebkitLineClamp:Math.max(1,Math.floor((height-(height>=43?21:5))/15))}:undefined}>
                      {point&&span!==7&&<PointBell size={15} aria-hidden="true"/>}
                      {entry.kind === 'deadline' && span!==7 && <><ListChecks size={16} aria-hidden="true"/>截止 · </>}
                      {entry.item.title}
                    </strong>
                    {!multi&&<span>
                      {time}
                      {(point||height >= 66) && <> · {status}</>}
                    </span>}
                    {multi&&height>=87&&<small className="span-length">{entry.end-entry.start} 分钟</small>}
                    {related && height >= 78 && <small>{related.title}</small>}
                  </button>
                );
              })
    })
  }
  function renderTimeline(day: string, content: ReturnType<typeof readDay>, pending = false,side=false) {
    const { schedules, deadlines, events, timed } = content;
    const timelineToday = day === localDate(now);
    return (
      <div
        key={day}
        ref={pending||side ? undefined : scroll}
        className="agenda-scroll"
        data-agenda-date={day}
        data-agenda-committed={!pending&&!side || undefined}
        data-agenda-pending={pending || undefined}
        inert={pending || day !== date}
        tabIndex={-1}
        aria-label="全天时间轴"
      >
        <div className="agenda-day-content">
          <AllDayStrip
            items={[
              ...events.map((item) => untimed({ kind: item.kind, item })),
              ...deadlines
                .filter((t) => !t.due_time)
                .map((item) => untimed({ kind: 'deadline', item })),
              ...schedules
                .filter((s) => s.period === 'anytime')
                .map((item) => untimed({ kind: 'schedule', item })),
            ]}
          />
          <div className="agenda-item-layer">
            {groups.map((period) => {
              const group = schedules.filter((item) => item.period === period);
              if (!group.length) return null;
              return (
                <section className="agenda-untimed-group" key={period}>
                  <h3>{periodLabels[period]}</h3>
                  <div>{group.map((item) => untimed({ kind: 'schedule', item }))}</div>
                </section>
              );
            })}
            {!schedules.length && !deadlines.length && !events.length && (
              <p className="agenda-empty">{timelineToday ? '今天暂无安排' : '当天暂无安排'}</p>
            )}
          </div>
          <div
            className="agenda-axis"
            role="group"
            aria-label="当日时间轴"
            style={{'--hour-size':hourHeight+'px', '--agenda-axis-height': `${timelineHeight}px` } as CSSProperties}
            onPointerDown={startPress}
            onPointerMove={(event) => {
              const gesture = press.current;
              if (gesture && Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) > 9)
                clearPress();
            }}
            onPointerCancel={clearPress}
            onPointerUp={clearPress}
            onPointerLeave={clearPress}
            onContextMenu={(event) => {
              if (canWrite && !(event.target as Element).closest('button')) event.preventDefault();
            }}
          >
            {Array.from({ length: 25 }, (_, hour) => (
              <time className="agenda-hour" key={hour} style={{ top: clockPixels(hour * 60) }}>
                {clockLabel(hour * 60)}
              </time>
            ))}
            <div className="agenda-lanes" aria-hidden="true" />
            <div className="agenda-item-layer agenda-timed-layer">
              {timedCards(day,timed)}
              {timelineToday && (
                <div className="schedule-now agenda-now" style={{ top: clockPixels(minute) }}>
                  <time dateTime={nowLabel} aria-label={`现在 ${nowLabel}`}>
                    {nowLabel}
                  </time>
                  <span />
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  const multiTop=useRef<number|undefined>(undefined)
  useLayoutEffect(()=>{
    if(!multi){multiTop.current=undefined;return}
    if(multiTop.current===undefined)multiTop.current=8*hourHeight
    const panels=viewport.current?.querySelectorAll<HTMLElement>('.span-scroll')
    panels?.forEach(el=>{el.scrollTop=multiTop.current??Math.max(0,8*hourHeight)})
  },[multi,date,span])
  useLayoutEffect(()=>{
    const old=frames.current
    if(!old.size)return
    const nodes=Array.from(scroll.current?.querySelectorAll<HTMLElement>('[data-item]')??[])
    // A shared card needs only one animation. Release interrupted transforms before measuring.
    for(const node of nodes){
      if(!old.has(node.dataset.item!))continue
      for(const anim of node.getAnimations()){
        if(anim.id==='agenda-span-morph'||('animationName' in anim&&anim.animationName==='agenda-appear'))anim.cancel()
      }
    }
    const rects=nodes.map(n=>n.getBoundingClientRect())
    nodes.forEach((node,i)=>{
      const prior=old.get(node.dataset.item!),a=prior?.rect,b=rects[i]
      if(b.bottom<0||b.top>window.innerHeight||!a||!a.width||!b.width||!b.height||a.bottom<0||a.top>window.innerHeight)return
      node.animate([{transformOrigin:'top left',transform:'translate('+(a.x-b.x)+'px,'+(a.y-b.y)+'px) scale('+a.width/b.width+','+a.height/b.height+')',opacity:prior.opacity},{transformOrigin:'top left',transform:'none'}],{id:'agenda-span-morph',duration:520,easing:'cubic-bezier(.22,1,.36,1)'})
    })
    old.clear()
  },[span])
  useLayoutEffect(()=>{
    const motion=headerMove.current,stage=viewport.current?.parentElement
    const tabs=stage?.closest('.agenda-page')?.querySelector('.agenda-view-tabs')
    if(!stage||!tabs||!Number.isFinite(motion.top))return
    const dy=motion.top-stage.getBoundingClientRect().top
    motion.top=NaN
    if(calendarMotionReduced()||!dy)return
    motion.animations=[tabs,stage].map(el=>el.animate([
      {transform:'translate3d(0,'+dy+'px,0)'},{transform:'translate3d(0,0,0)'}
    ],{duration:520,easing:'cubic-bezier(.26,.78,.28,1)'}))
  },[multi])
  const previousSpan=useRef(1)
  useLayoutEffect(()=>{
    const count=multi?span:1,previous=previousSpan.current
    previousSpan.current=count
    if(list||count===previous||calendarMotionReduced())return
    const panel=scroll.current
    if(!panel)return
    const easing='cubic-bezier(.22,1,.36,1)'
    panel.querySelector('.span-dates')?.animate([{opacity:0},{opacity:1}],{duration:420,easing})
    panel.querySelector<HTMLElement>('.agenda-lanes')?.animate([
      {transformOrigin:'50% 50%',transform:'scaleY('+(count>previous?1.24:.82)+')',opacity:.45},
      {transform:'none',opacity:1}
    ],{duration:470,easing})
  },[multi,span,list])
  function renderSpan(anchor:string,side:boolean){
    const first=span===7?startOfWeek(anchor):anchor
    const days=Array.from({length:span},(_,i)=>{
      const day=addDays(first,i),content=readDay(day)
      const extra=content.events.length+content.schedules.length+content.deadlines.length-content.timed.length
      return {day,content,extra}
    })
    return <div className="agenda-scroll span-scroll" ref={side?undefined:scroll} data-agenda-committed={!side||undefined}
      onScroll={e=>{
        if(side)return
        const top=e.currentTarget.scrollTop
        multiTop.current=top
        viewport.current?.querySelectorAll<HTMLElement>('[data-side] .span-scroll').forEach(el=>{el.scrollTop=top})
      }}>
      <div className="span-dates">{days.map(({day,extra,content})=><button key={day} type="button" aria-label={day+'，'+extra+' 项非定时安排，查看一日'} data-selected={day===date||undefined} onClick={()=>{switchView(1);location.hash=scheduleLink(day)}}>
        {Number(day.slice(5,7))}/{Number(day.slice(8))}{span===3&&<small>{content.timed.length+extra} 项</small>}{extra>0&&<i/>}
      </button>)}</div>
      <div className="agenda-axis" style={{'--hour-size':hourHeight+'px','--agenda-axis-height':timelineHeight+'px'} as CSSProperties}>
        {Array.from({length:25},(_,h)=><time key={h} className="agenda-hour" style={{top:h*hourHeight}}>{String(h).padStart(2,'0')}</time>)}
        <div className="agenda-lanes"/>
        <div className="span-columns">{days.map(({day,content})=>
          <div className="span-column" key={day}>
            <div className="agenda-timed-layer">{timedCards(day,content.timed)}</div>
            {day===today&&<div key={span} className="span-now" style={{top:clockPixels(minute)}}/>}
          </div>)}</div>
      </div>
    </div>
  }
  return (
    <section data-span={multi?span:1} className="agenda-page" aria-label="日程">
      <div className="agenda-fixed">
        <AgendaWeek date={date} today={today} marks={marks} />
        <div className="agenda-fold" inert={multi}><div><div className="agenda-summary">
          <div className="agenda-summary-date">
            <FogSwap compact view={date}>
              <div>
                <h2>{todaySelected ? '今天' : formatDate(date)}</h2>
                <p>
                  {todaySelected
                    ? dateLabel(date)
                    : calendarDate(date).toLocaleDateString('zh-CN', { weekday: 'long' })}
                </p>
              </div>
            </FogSwap>
          </div>
          <div className="agenda-summary-meta">
            <strong ref={counter}><i aria-hidden="true"/>
              <FogSwap inline compact view={`${scheduleCount}:${deadlineCount}:${pointCount}`}>
                {pointCount?[scheduleCount&&`${scheduleCount} 日程`,`${pointCount} 提醒`,deadlineCount&&`${deadlineCount} 截止`].filter(Boolean).join(" · "):`${scheduleCount} 项日程 · ${deadlineCount} 项截止`}
              </FogSwap>
            </strong>
            <span role="status">
              {(workspace.phase === 'ready' && notice) ||
                (workspace.phase === 'empty' ? '云端空间为空' : workspaceLabel(workspace))}
            </span>
          </div>
          <button
            type="button"
            className="agenda-library"
            aria-label="管理任务与项目"
            onClick={() => setMenu('library')}
          >
            <List aria-hidden="true" />
          </button>
        </div>
        </div></div><AgendaTabs list={list} span={span} change={switchView} />
      </div>
      <div className="agenda-views" data-list={list || undefined}>
        <div ref={viewport} className="agenda-timeline" aria-hidden={list} inert={list}>
          <div className="axis-window" {...pager.gestureProps}>
            <div className="calendar-pager-track axis-track" ref={pager.track}>
              {(!list||!retired)&&[-1,0,1].map(offset=>{
                const anchor=shift(shown,offset),side=offset!==0
                return <div key={multi&&span===7?startOfWeek(anchor):anchor} style={{order:offset}} data-side={side||undefined} data-landed={!side&&(sliding||landed===date)||undefined} inert={side}>
                  {multi?renderSpan(anchor,side):renderTimeline(anchor,side?readDay(anchor):visible,false,side)}
                  {!side&&!list&&next&&renderTimeline(date,next,true)}
                </div>
              })}
            </div>
          </div>
        </div>
        <div className="agenda-task-pane" aria-hidden={!list} inert={!list}>
          <div key={date} ref={listPanel} className="agenda-checklist" aria-label="当日安排">
            {(
              [
                [
                  '全天',
                  (next ?? visible).events.map((item) => untimed({ kind: item.kind, item })),
                ],
                [
                  '提醒事项',
                  (next ?? visible).schedules.filter(s=>s.reminder).map(item=>untimed({kind:'schedule',item},true)),
                ],
                [
                  '日程',
                  (next ?? visible).schedules.filter(s=>!s.reminder).map((item) =>
                    untimed({ kind: 'schedule', item }, true),
                  ),
                ],
                [
                  '任务截止',
                  (next ?? visible).deadlines.map((item) =>
                    untimed({ kind: 'deadline', item }, true),
                  ),
                ],
              ] as const
            ).map(
              ([label, rows]) =>
                rows.length > 0 && (
                  <section key={label}>
                    <h3>
                      {label}
                      <span>{rows.length}</span>
                    </h3>
                    {rows}
                  </section>
                ),
            )}
            {!pointCount && !scheduleCount && !deadlineCount && !(next ?? visible).events.length && (
              <p className="agenda-empty">当天暂无安排</p>
            )}
          </div>
        </div>
      </div>

      <button
        type="button"
        className="agenda-fab"
        aria-label="快捷创建"
        onClick={() => {setPressTime('');setMenu('create')}}
      >
        <Plus aria-hidden="true" />
      </button>

      {active&&cluster&&<MobileSheet title={formatDate(cluster.day)} subtitle={cluster.rows.length+' 项安排'} swipeToClose onDismiss={()=>expandCluster(undefined)}>
        {close=><div className="span-breakdown">{cluster.rows.map(entry=><button type="button" key={entry.item.id}
          onClick={()=>close(()=>setOpen(entry))}>
          <time>{clockLabel(entry.start)}{entry.end>entry.start?' – '+clockLabel(entry.end):''}</time>
          <strong>{entry.item.title}</strong>
          <small>{entry.kind==='deadline'?'截止':entry.item.reminder?'提醒':'日程'}</small>
        </button>)}</div>}
      </MobileSheet>}
      {active&&drop&&<MobileSheet title={drop.title} subtitle="调整时间" swipeToClose dismissDisabled={!!dragSave.phase} onDismiss={()=>setDrop(undefined)}>
        {close=><div className="drag-confirm">
          <strong>{drop.start_time}{drop.end_time?' – '+drop.end_time:''}</strong>
          {overlap&&<p role="alert">{overlap}</p>}
          {dragError&&<p role="alert">{dragError}</p>}
          <button className="schedule-editor-save me-avatar-action" disabled={!commit||!!dragSave.phase} data-feedback={dragSave.phase??undefined}
           onClick={()=>void dragSave.run(async()=>{await commit!([{table:'schedules',expected:drop.updated_at,record:{...drop,updated_at:new Date().toISOString()},checkedScheduleVersions:data.schedules.map(s=>s.id+':'+s.updated_at).sort().join()}])}).catch(e=>dragReport(e.message||'保存失败'))}>
           <SaveFeedbackContent feedback={dragSave} onFinished={()=>close()}>{overlap?'确认重叠并保存':'保存调整'}</SaveFeedbackContent>
          </button>
        </div>}
      </MobileSheet>}
      {active && menu === 'create' && (
        <MobileSheet title={pressTime?pressTime+" · 快捷创建":"快捷创建"} subtitle={null} onDismiss={() => setMenu(null)} swipeToClose>
          {(close) => (
            <div className="agenda-actions">
              {!canWrite && (
                <p>
                  {demo
                    ? '登录云端账户后可创建真实数据。'
                    : workspace.phase === 'offline'
                      ? '当前离线，联网后可创建。'
                      : '正在等待可用的云端工作空间。'}
                </p>
              )}
              <button type="button" disabled={!canWrite} onClick={()=>close(()=>openEditor({table:'schedules',reminder:true,time:pressTime||undefined}))}>
                <PointBell aria-hidden="true"/><span>新建提醒事项</span><ChevronRight aria-hidden="true"/>
              </button>
              {actions.filter(a=>!pressTime||a.table==='schedules').map(({ label, table, icon: Icon }) => (
                <button
                  key={table}
                  type="button"
                  disabled={!canWrite}
                  onClick={() => close(() => openEditor({ table,time:pressTime||undefined }))}
                >
                  <Icon aria-hidden="true" />
                  <span>{label}</span>
                  <ChevronRight aria-hidden="true" />
                </button>
              ))}
            </div>
          )}
        </MobileSheet>
      )}

      {active && (archiveOpen || menu === 'library') && (
        <MobileSheet
          title={archiveOpen ? '归档' : '任务与项目'}
          subtitle={demo ? '演示数据' : null}
          kind="agenda-collection"
          onDismiss={archiveOpen ? onCloseArchive : () => setMenu(null)}
          swipeToClose
        >
          {(close) => (
            <AgendaCollection
              archived={archiveOpen}
              tasks={archiveOpen ? allData.tasks.filter((item) => item.archived_at) : data.tasks}
              projects={
                archiveOpen ? allData.projects.filter((item) => item.archived_at) : data.projects
              }
              onTask={(item) => close(() => setOpen({ kind: 'deadline', item }))}
              onProject={(item) => close(() => setOpen({ kind: 'project', item }))}
            />
          )}
        </MobileSheet>
      )}

      {active && open && (
        <AgendaDetail
          key={open.item.id}
          open={open}
          data={demo ? { ...data, schedules } : data}
          allData={allData}
          commit={canWrite ? commit : undefined}
          demo={demo}
          onDismiss={() => setOpen(null)}
          onEdit={openEditor}
          onStages={(id) => onStages(id, scroll.current?.scrollTop ?? 0)}
          onPlans={(id) => onPlans(id, scroll.current?.scrollTop ?? 0)}
          onPlan={onPlan}
          setNotice={setNotice}
          toggleDemoSchedule={
            demo
              ? (record) => {
                  const next = { ...demoCompletions, [record.id]: record.completed_at ?? null };
                  setDemoCompletions(next);
                  try {
                    localStorage.setItem(key, JSON.stringify(next));
                  } catch {
                    /* Keep this visit usable. */
                  }
                }
              : undefined
          }
        />
      )}
    </section>
  );
}
