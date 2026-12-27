import {afterMinutes} from './point-reminders'
import {Defaults} from './Planning';
import {
  createContext,
  useContext,
  useEffect,
  useState,
  useMemo,
  useRef,
  type ReactNode,
} from 'react';
import { Bell, Check, CalendarClock, BellOff, ChevronRight } from 'lucide-react';
import { reminders, wall, scheduleSlot } from '../../supabase/functions/workbench-reminders/rules';
import { scheduleTime, formatDate } from '../../src/domain/dates';
import { requireClient } from './cloud-auth';
import { MobileSheet } from './MobileSheet';
import { AgendaDetail, type AgendaEntry } from './AgendaDetail';
import { canCommitWorkspace, type WorkspaceView } from './cloud-workspace';
import type { EditorTarget } from './ScheduleEditor';
import { ReminderPush, useReminderPush } from './ReminderPush';
import './reminders.css';
type Mark = 'ignore' | 'cancel' | 'skip';
type Marks = Record<string, Mark>;
const Context = createContext({
  defaults: '15,-1',
  now: 0,
  count: 0,
  open: () => {},
  marks: {} as Marks,
  mark: async (_slots: string[], _value?: Mark) => {},
});
export const useReminders = () => useContext(Context);
export { scheduleSlot };
export function executionLabel(
  s: import('../../src/domain/model').Schedule,
  now: number,
  state?: Mark,
) {
  if (s.completed_at) return s.reminder?'已完成':'已执行';
  if (state === 'skip') return '已跳过';
  if (state === 'cancel') return '已取消';
  const start = s.start_time ? Date.parse(s.date + 'T' + s.start_time + ':00Z') : Infinity;
  if(s.reminder)return now>=start?'待处理':s.snoozed?'已稍后提醒':'待提醒'
  const end = Date.parse(
    (s.end_date ?? s.date) +
      'T' +
      (s.end_time ??
        (s.period === 'morning' ? '12:00' : s.period === 'afternoon' ? '18:00' : '24:00')) +
      ':00Z',
  );
  return now >= end ? '等待确认' : now >= start ? '进行中' : '尚未开始';
}
export function ReminderBell() {
  const { count, open } = useReminders();
  return (
    <button className="agenda-archive rem-bell" aria-label="提醒中心" onClick={open}>
      <Bell key={count} className={count ? 'ai-ring' : undefined} />
      {count > 0 && <i />}
    </button>
  );
}
export function ReminderProvider({
  uid,
  workspace,
  children,
  onEdit,
  onPlan,onPlans,
  onStages,
}: {
  uid?: string;
  workspace: WorkspaceView;
  children: ReactNode;
  onEdit: (t: EditorTarget) => void;
  onPlan?:(prompt:string)=>void;
  onPlans: (id: string) => void;
  onStages: (id: string) => void;
}) {
  const push = useReminderPush(uid);
  const rulesKey = 'workbench:reminder-defaults:' + uid;
  const revision = useRef(0);
  const [defaults, setDefaults] = useState(() => {
    try { return (uid && localStorage.getItem(rulesKey)) ?? '15,-1'; }
    catch { return '15,-1'; }
  });
  function rememberRules(value: string) {
    revision.current++;
    setDefaults(value);
    try { localStorage.setItem(rulesKey, value); } catch { /* storage unavailable */ }
  }
  useEffect(() => {
    if (!uid) return;
    const request = ++revision.current;
    void requireClient().from('workbench_planner_settings').select('alerts')
      .eq('owner_id', uid).maybeSingle().then(({data, error}) => {
        if (!error && request === revision.current) rememberRules(data?.alerts ?? '15,-1');
      });
    return () => { revision.current++; };
  }, [uid]);
  const marksKey = 'workbench:reminder-marks:' + uid;
  const [marks, setMarks] = useState<Marks>(() => {
      try {
        return uid ? (JSON.parse(localStorage.getItem(marksKey) || '{}') ?? {}) : {};
      } catch {
        return {};
      }
    }),
    [now, tick] = useState(() => wall(new Date())),
    [opened, show] = useState(false),
    [detail, select] = useState<AgendaEntry>(),
    [error, warn] = useState(''),
    [busy, lock] = useState(''),
    [confirm, ask] = useState(false);
  const generation = useRef(0);
  const data = workspace.data;
  const [target, setTarget] = useState<{ owner: string; kind: string; id: string;action?:string;version?:string }>();
  const [marksReady, ready] = useState(false);
  useEffect(() => {
    if (!target || !uid || !data || workspace.phase === 'loading') return;
    if(target.action&&target.owner===uid&&!marksReady)return
    setTarget(undefined);
    if (target.owner !== uid) return;
    const { kind, id } = target;
    const schedule = data.schedules.find((x) => x.id === id),
      task = data.tasks.find((x) => x.id === id),
      project = data.projects.find((x) => x.id === id);
    if(kind==='schedule'&&schedule?.reminder&&target.version===schedule.updated_at&&!schedule.completed_at&&!marks[scheduleSlot(schedule)]&&canCommitWorkspace(workspace)&&(target.action==='complete-point'||target.action==='later-point')){
      const stamp=new Date().toISOString()
      const next=afterMinutes(10)
      const record:typeof schedule=target.action==='complete-point'?{...schedule,completed_at:stamp,updated_at:stamp}:{...schedule,date:next.date,start_time:next.time,snoozed:'yes',updated_at:stamp}
      void workspace.commit([{table:'schedules',expected:schedule.updated_at,record}]).catch(()=>{show(true);warn('操作未完成，请重新核对提醒')})
      return
    }
    if (kind === 'schedule' && schedule) select({ kind, item: schedule });
    else if (kind === 'deadline' && task) select({ kind, item: task });
    else if (kind === 'project' && project) select({ kind, item: project });
    else show(true);
  }, [target, data, uid, workspace.phase,marksReady,marks]);

  useEffect(() => {
    const update = () => tick(wall(new Date()));
    const timer = setInterval(update, 15000);
    const receive = (event: MessageEvent) => {
      if (event.data === 'reminders') show(true);
      else if (event.data?.type === 'reminders') setTarget(event.data);
    };
    if (location.hash.startsWith('#/?reminders')) {
      const params = new URLSearchParams(location.hash.slice(3));
      if(params.has('owner')){
        const base={owner:params.get('owner')!,kind:params.get('kind')??'',id:params.get('id')??''}
        const nonce=params.get('ticket')
        if(!nonce)setTarget(base)
        else void (async()=>{
          try{
           const box=await caches.open('wb-clicks')
           const saved=await (await box.match('/reminder-click'))?.json()
           if(saved?.nonce===nonce&&saved.data.owner===base.owner&&saved.data.id===base.id&&Date.now()-saved.created<120000&&await box.delete('/reminder-click')){
             setTarget(saved.data);return
           }
          }catch{}
          setTarget(base)
        })()
      }else show(true);
      history.replaceState(null, '', '#/');
    }
    navigator.serviceWorker?.addEventListener('message', receive);
    document.addEventListener('visibilitychange', update);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
      navigator.serviceWorker?.removeEventListener('message', receive);
    };
  }, []);
  useEffect(() => {
    if (!uid) return;
    let live = true;
    const refresh = async () => {
      const version = ++generation.current;
      const { data, error } = await requireClient()
        .from('workbench_reminder_marks')
        .select('slot,state')
        .eq('owner_id', uid);
      if (!live || generation.current !== version) return;
      if (error) {
        warn('提醒状态暂时无法同步');
        return;
      }
      ready(true);
      setMarks(Object.fromEntries(data.map((x) => [x.slot, x.state])));
      warn('');
    };
    void refresh();
    const timer = setInterval(() => {
      if (!document.hidden) void refresh();
    }, 60000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [uid, opened]);
  async function mark(slots: string[], value?: Mark) {
    if (!uid) throw Error();
    const table = requireClient().from('workbench_reminder_marks');
    if (value)
      await table
        .upsert(slots.map((slot) => ({ owner_id: uid, slot, state: value })))
        .throwOnError();
    else await table.delete().eq('owner_id', uid).in('slot', slots).throwOnError();
    generation.current++;
    setMarks((old) => {
      const next = { ...old };
      for (const slot of slots)
        if (value) next[slot] = value;
        else delete next[slot];
      return next;
    });
  }
  useEffect(() => {
    if (uid && marksReady)
      try {
        localStorage.setItem(marksKey, JSON.stringify(marks));
      } catch {}
  }, [marks, marksReady, uid, marksKey]);
  const liveRows = useMemo(
    () => (data && uid ? reminders(data, now,defaults).filter((r) => !marks[r.slot]) : []),
    [data, marks, now, uid,defaults],
  );
  useEffect(()=>{
   if(!uid||!marksReady||!data||!navigator.serviceWorker||workspace.phase!=='ready')return
   let valid=true
   void navigator.serviceWorker.getRegistration().then(reg=>reg?.getNotifications?.()).then(list=>{
    if(!valid)return
    for(const notice of list??[]){
     const p=notice.data
     if(p?.owner!==uid||!p.id)continue
     const row=liveRows.find(r=>r.kind===p.kind&&r.id===p.id)
     const item=(p.kind==='schedule'?data.schedules:p.kind==='deadline'?data.tasks:data.projects).find(x=>x.id===p.id)
     if(!row||!item||(p.slot&&row.slot!==p.slot)||(p.itemTitle&&p.itemTitle!==Array.from(item.title).slice(0,100).join(""))||(p.trigger&&p.trigger!==row.trigger))notice.close()
    }
   }).catch(()=>{})
   return ()=>{valid=false}
  },[uid,marksReady,data,workspace.phase,liveRows])
  const pendingCount = liveRows.filter((r) => r.late).length;
  useEffect(() => {
    if (!uid || !marksReady || !data || !navigator.setAppBadge) return;
    const sync = () => {
      void (pendingCount ? navigator.setAppBadge(pendingCount) : navigator.clearAppBadge()).catch(
        () => {},
      );
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => document.removeEventListener('visibilitychange', sync);
  }, [uid, marksReady, !!data, pendingCount]);
  useEffect(
    () => () => {
      if (uid) void navigator.clearAppBadge?.().catch(() => {});
    },
    [uid],
  );
  const [held, hold] = useState<typeof liveRows>();
  const [success, finish] = useState('');
  const rows = held ?? liveRows;
  const late = rows.filter((r) => r.late),
    historyRows = late.filter((r) => now - r.at > 7 * 86400000);
  const commit = canCommitWorkspace(workspace) ? workspace.commit : undefined;
  async function run(slot: string, fn: () => Promise<void>) {
    if (busy) return;
    hold(rows);
    document.querySelectorAll<HTMLElement>('.rem-row').forEach((row) =>
      row.scrollTo({
        left: 0,
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      }),
    );
    lock(slot);
    warn('');
    try {
      await fn();
      finish(slot);
      await new Promise((resolve) =>
        setTimeout(resolve, matchMedia('(prefers-reduced-motion: reduce)').matches ? 280 : 950),
      );
      ask(false);
    } catch {
      warn('处理未完成，请刷新后重试');
    } finally {
      finish('');
      hold(undefined);
      lock('');
    }
  }
  return (
    <Context.Provider
      value={{
        now,
        defaults,
        count: late.length,
        marks,
        mark,
        open: () => {
          tick(wall(new Date()));
          show(true);
        },
      }}
    >
      {children}
      {opened && !detail && (
        <MobileSheet
          title="提醒中心"
          kind="reminders"
          subtitle={late.length ? late.length + ' 项需要处理' : '暂无待处理事项'}
          swipeToClose
          dismissDisabled={!!busy}
          onDismiss={() => {
            show(false);
            ask(false);
          }}
        >
          {(close) => (
            <>
              <div className="rem-feed">
              {error && <small role="alert">{error}</small>}
              {historyRows.length > 0 && (
                <button
                  className="rem-bulk"
                  disabled={!!busy}
                  onClick={() =>
                    confirm
                      ? void run('all', () =>
                          mark(
                            historyRows.map((r) => r.slot),
                            'ignore',
                          ),
                        )
                      : ask(true)
                  }
                >
                  {confirm
                    ? '确认忽略这些提醒（保留原记录）'
                    : '忽略 7 天前的 ' + historyRows.length + ' 条提醒'}
                </button>
              )}
              {!rows.length && (
                <div className="rem-empty">
                  <Bell />
                  <strong>{data ? '没有待处理或即将到来的提醒' : '等待工作台数据'}</strong>
                </div>
              )}
              {data &&
                [late, rows.filter((r) => !r.late)].map(
                  (group, index) =>
                    group.length > 0 && (
                      <section key={index} className="rem-group" data-late={!index}>
                        <h3>
                          {index ? '即将开始或截止' : '需要处理'} · {group.length}
                        </h3>
                        {group.map((r) => {
                          const entry: AgendaEntry =
                            r.kind === 'schedule'
                              ? { kind: r.kind, item: data.schedules.find((x) => x.id === r.id)! }
                              : r.kind === 'deadline'
                                ? { kind: r.kind, item: data.tasks.find((x) => x.id === r.id)! }
                                : { kind: r.kind, item: data.projects.find((x) => x.id === r.id)! };
                          const { item } = entry;
                          const label =
                            entry.kind === 'schedule'
                              ? (r.reason?r.reason+' · ':'')+scheduleTime(entry.item)
                              : entry.kind === 'deadline'
                                ? (entry.item.due_time || '当天') + ' 截止'
                                : '最后阶段结束';
                          const done = async () => {
                            const updated_at = new Date().toISOString();
                            if (entry.kind === 'schedule')
                              await commit!([
                                {
                                  table: 'schedules',
                                  expected: item.updated_at,
                                  record: { ...entry.item, updated_at, completed_at: updated_at },
                                },
                              ]);
                            if (entry.kind === 'deadline')
                              await commit!([
                                {
                                  table: 'tasks',
                                  expected: item.updated_at,
                                  record: { ...entry.item, updated_at, status: 'done' },
                                },
                              ]);
                          };
                          return (
                            <article
                              key={r.slot}
                              className="rem-row"
                              data-done={
                                success === r.slot ||
                                (success === 'all' && historyRows.includes(r)) ||
                                undefined
                              }
                            >
                              <div className="rem-actions">
                                {entry.kind !== 'project' && (
                                  <button
                                    disabled={!commit || !!busy}
                                    onClick={() => run(r.slot, done)}
                                  >
                                    <Check />
                                    完成
                                  </button>
                                )}
                                <button
                                  disabled={!commit || !!busy}
                                  onClick={() =>
                                    close(() =>
                                      entry.kind === 'project'
                                        ? onStages(item.id)
                                        : onEdit(
                                            entry.kind === 'schedule'
                                              ? { table: 'schedules', item: entry.item }
                                              : { table: 'tasks', item: entry.item },
                                          ),
                                    )
                                  }
                                >
                                  <CalendarClock />
                                  重排
                                </button>
                                <button
                                  disabled={!!busy}
                                  onClick={() => run(r.slot, () => mark([r.slot], 'ignore'))}
                                >
                                  <BellOff />
                                  忽略
                                </button>
                              </div>
                              <button
                                className="rem-main"
                                disabled={!!busy}
                                onClick={() => close(() => select(entry))}
                              >
                                <span>
                                  <small>
                                    {formatDate(r.date)} · {label}
                                  </small>
                                  <strong>{item.title}</strong>
                                </span>
                                {success === r.slot ? (
                                  <Check className="rem-check" />
                                ) : busy === r.slot ? (
                                  '处理中…'
                                ) : (
                                  <ChevronRight />
                                )}
                              </button>
                            </article>
                          );
                        })}
                      </section>
                    ),
                )}
              </div>
              {uid && <div className="rem-footer">
                <ReminderPush {...push} />
                <Defaults uid={uid} value={defaults} onSaved={rememberRules}/>
              </div>}
            </>
          )}
        </MobileSheet>
      )}
      {detail && data && (
        <AgendaDetail
          open={detail}
          data={data}
          allData={workspace.allData}
          commit={commit}
          demo={false}
          onDismiss={() => {
            select(undefined);
            show(false);
          }}
          onBack={() => {
            select(undefined);
            show(true);
          }}
          backLabel="提醒中心"
          onEdit={onEdit}
          onPlan={onPlan}
          onPlans={onPlans}
          onStages={onStages}
          setNotice={() => {}}
        />
      )}
    </Context.Provider>
  );
}
