import {PointOption} from './PointOptions'
import {parsePoint,habit} from './point-reminders'
import { DurationPicker, FogSelect, useEditorKeyboard } from './EditorControls';
import { AlertChoices, RuleReveal } from './Planning';
import { conflictText, expandSeries, occurrenceDates } from './agenda-planning';
import { useReminders, scheduleSlot } from './Reminders';
import { addDays, dayDistance, formatDate, localDate } from '../../src/domain/dates';
import { useMemo,useRef, useState, type ComponentProps, type FormEvent } from 'react';
import type { Data, Table, Tables } from '../../src/domain/model';
import type { Schedule as PointSchedule } from "../../src/domain/model";
import { periodLabels, priorityLabels, statusLabels } from '../../src/domain/model';
import { SaveFeedbackContent, useSaveFeedback } from './SaveFeedback';
import { FogSwap } from './FogSwap';
import { MobileSheet } from './MobileSheet';
import { FogMonthCalendar } from './CalendarDatePicker';
import { PlatformTimeInput } from './IosPickers';
import { CalendarDays, Clock3, X } from 'lucide-react';
import type { WorkspaceChange } from './workspace-edit';

export type EditorTable = Extract<Table, 'schedules' | 'tasks' | 'projects' | 'events' | 'stages'>;
export type EditorTarget = {
  [K in EditorTable]: {
    table: K;
    item?: Tables[K];
    projectId?: string;
    stageId?: string; taskId?:string; lockTask?:boolean;
    reminder?:boolean; convert?:boolean; presetTitle?:string; presetDay?:string;
    time?: string;
    endTime?: string;
  };
}[EditorTable];

const nouns: Record<EditorTable, string> = {
  schedules: '日程',
  tasks: '任务',
  projects: '项目',
  events: '特殊日期',
  stages: '阶段',
};

export function scheduleEditorTitle(target: EditorTarget) {
  if(target.convert)return '转为日程'
  if(target.reminder||target.table==='schedules'&&target.item?.reminder)return target.item?'编辑提醒事项':'新建提醒事项'
  if (target.endTime) return '安排日程';
  return `${target.item ? '编辑' : '新建'}${nouns[target.table]}`;
}

function formatChineseDate(day: string) {
  if (!day || day.length !== 10) return '';
  const currentYear = new Date().getFullYear();
  const y = Number(day.slice(0, 4));
  return y === currentYear ? formatDate(day, true) : `${y}年${formatDate(day, true)}`;
}

export function NativeScheduleInput(props: ComponentProps<'input'>) {
  const {
    type,
    name,
    value,
    defaultValue,
    onChange,
    required,
    disabled,
    min,
    max,
    placeholder,
    ...rest
  } = props;
  const controlled = value !== undefined;
  const [inner, setInner] = useState(() => String(defaultValue ?? ''));
  const [pickerOpen, setPickerOpen] = useState(false);
  const current = controlled ? String(value ?? '') : inner;
  const today = localDate(new Date());
  const anchor = current && current.length === 10 ? current : min && String(min).length === 10 ? String(min) : today;
  const [browseYm, setBrowseYm] = useState<[number, number]>(() => [
    Number(anchor.slice(0, 4)),
    Number(anchor.slice(5, 7)),
  ]);

  function emit(next: string) {
    if (!controlled) setInner(next);
    if (onChange) {
      const synthetic = {
        target: { value: next, name: name ?? '' },
        currentTarget: { value: next, name: name ?? '' },
      } as unknown as Parameters<NonNullable<ComponentProps<'input'>['onChange']>>[0];
      onChange(synthetic);
    }
  }

  if (type === 'time') {
    const emptyLabel = placeholder || (required ? '选择时间' : '未设置');
    const showClear = !required && Boolean(current) && !disabled;
    return (
      <span className="schedule-pill-control">
        <span
          className="schedule-pill-trigger"
          data-empty={!current || undefined}
          data-disabled={disabled || undefined}
        >
          <Clock3 size={15} aria-hidden="true" />
          <span className="schedule-pill-label">
            <FogSwap inline compact view={current || emptyLabel}>
              {current || emptyLabel}
            </FogSwap>
          </span>
          <PlatformTimeInput
            {...rest}
            overlay
            name={name}
            required={required}
            disabled={disabled}
            min={min}
            max={max}
            value={current}
            onChange={(e) => {
              const next = e.target.value ? e.target.value.slice(0, 5) : '';
              if (!controlled) setInner(next);
              onChange?.(e);
            }}
          />
        </span>
        {!required && (
          <span className="schedule-pill-clear-slot" data-visible={showClear || undefined}>
            <button
              type="button"
              className="schedule-pill-clear"
              tabIndex={showClear ? 0 : -1}
              aria-hidden={!showClear}
              aria-label="清除时间"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                emit('');
              }}
            >
              <X size={14} />
            </button>
          </span>
        )}
      </span>
    );
  }

  if (type === 'date') {
    const emptyLabel = placeholder || (required ? '选择日期' : '不设置');
    const minStr = min && String(min).length === 10 ? String(min) : undefined;
    const maxStr = max && String(max).length === 10 ? String(max) : undefined;
    const showClear = !required && Boolean(current) && !disabled;
    const displayLabel = current ? formatChineseDate(current) : emptyLabel;
    const presets = [
      ['今天', today],
      ['明天', addDays(today, 1)],
      ['后天', addDays(today, 2)],
    ].filter(([, d]) => (!minStr || d >= minStr) && (!maxStr || d <= maxStr));

    const openDatePicker = () => {
      if (disabled) return;
      const base =
        current && current.length === 10 ? current : minStr && minStr > today ? minStr : today;
      setBrowseYm([Number(base.slice(0, 4)), Number(base.slice(5, 7))]);
      setPickerOpen(true);
    };

    const stepMonth = (delta: number) => {
      setBrowseYm(([yr, mo]) => {
        const next = new Date(yr, mo - 1 + delta, 1);
        const ny = next.getFullYear();
        const nm = next.getMonth() + 1;
        if (ny < 1900 || ny > 9999) return [yr, mo];
        return [ny, nm];
      });
    };

    return (
      <span className="schedule-pill-control">
        {name && <input type="hidden" name={name} value={current} />}
        <button
          type="button"
          className="schedule-pill-trigger"
          data-empty={!current || undefined}
          disabled={disabled}
          aria-label={props['aria-label'] || displayLabel}
          onClick={openDatePicker}
        >
          <CalendarDays size={15} aria-hidden="true" />
          <span className="schedule-pill-label">
            <FogSwap inline compact view={displayLabel}>
              {displayLabel}
            </FogSwap>
          </span>
        </button>
        {!required && (
          <span className="schedule-pill-clear-slot" data-visible={showClear || undefined}>
            <button
              type="button"
              className="schedule-pill-clear"
              tabIndex={showClear ? 0 : -1}
              aria-hidden={!showClear}
              aria-label="清除日期"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                emit('');
              }}
            >
              <X size={14} />
            </button>
          </span>
        )}
        {pickerOpen && (
          <MobileSheet
            title="选择日期"
            subtitle={null}
            swipeToClose
            onDismiss={() => setPickerOpen(false)}
          >
            {(close) => (
              <div className="growth-picker-sheet">
                {presets.length > 0 && (
                  <div className="growth-presets">
                    {presets.map(([label, targetDay]) => (
                      <button
                        key={label}
                        type="button"
                        aria-pressed={current === targetDay}
                        onClick={() => close(() => emit(targetDay))}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                )}
                <FogMonthCalendar
                  mode="day"
                  browseYm={browseYm}
                  onBrowse={setBrowseYm}
                  onStepMonth={stepMonth}
                  today={today}
                  selected={current}
                  maxDate={maxStr}
                  onSelect={(targetDay) => {
                    if (minStr && targetDay < minStr) return;
                    close(() => emit(targetDay));
                  }}
                />
                {!required && current && (
                  <button
                    type="button"
                    className="workbench-detail-button schedule-date-clear-btn"
                    onClick={() => close(() => emit(''))}
                  >
                    清除已选日期
                  </button>
                )}
              </div>
            )}
          </MobileSheet>
        )}
      </span>
    );
  }

  return (
    <span className="schedule-native-field">
      <input {...props} />
    </span>
  );
}

export function ScheduleEditor({
  target,
  data,
  date,
  commit,
  onSaved,
  busy,
  setBusy,
}: {
  target: EditorTarget;
  data: Data;
  date: string;
  commit: (changes: WorkspaceChange[]) => Promise<void>;
  onSaved: (day: string) => void;
  busy: boolean;
  setBusy: (busy: boolean) => void;
}) {
  const { table, item } = target;
  const task = table === 'tasks' ? target.item : undefined;
  const schedule = table === 'schedules' ? target.item : undefined;
  const [phrase,typePhrase]=useState('')
  const [preset,applyPreset]=useState('')
  const suggestion=useMemo(()=>target.reminder?habit(data.schedules,date):undefined,[data.schedules,date,target.reminder])
  const point=!target.convert&&!!(target.reminder||schedule?.reminder)
  const [cadence,setCadence]=useState<NonNullable<PointSchedule['reminder']>>(schedule?.reminder??'once')
  const [lead,setLead]=useState(point?schedule?.alerts?.split(',').find(n=>Number(n)>0)??'0':'0')
  const stage = table === 'stages' ? target.item : undefined;
  const special = table === 'events' ? target.item : undefined;
  const [projectId, setProjectId] = useState(task?.project_id ?? target.projectId ?? '');
  const [dueDate, setDueDate] = useState(task ? (task.due_date ?? '') : date);
  const [period, setPeriod] = useState(schedule?.period ?? (point||target.time ? 'exact' : 'anytime'));
  const [custom,customize]=useState(!target.convert&&schedule?.alerts!=null);
  const [alertDraft,setAlerts]=useState(target.convert?undefined:schedule?.alerts);
  const [repeat, setRepeat] = useState('');
  const [unit, setUnit] = useState('day');
  const [step, setStep] = useState(1);
  const [start, setStart] = useState(schedule?.date ?? target.presetDay??date);
  const [startTime, setStartTime] = useState(schedule?.start_time ?? target.time ?? '');
  const [endTime, setEndTime] = useState(schedule?.end_time ?? (target.endTime==='24:00'?'00:00':target.endTime ?? ''));
  const [spanEnd, setSpanEnd] = useState(schedule?.end_date ?? (target.endTime==='24:00'?addDays(date,1):''));
  const [dueTime, setDueTime] = useState(task?.due_time ?? '');
  const [tint,setTint]=useState(task?.tint??schedule?.tint??'')
  const [scope,setScope]=useState('one')
  const [byCount,countMode]=useState(false)
  const [count,setCount]=useState('7')
  const [stop,setStop]=useState(schedule?.repeat_stop?.includes(':')?'time':schedule?.repeat_stop??'3')
  const [cutoff,setCutoff]=useState(schedule?.repeat_stop?.includes(':')?schedule.repeat_stop:'22:00')
  const [until, setUntil] = useState('');
  const [warning, setWarning] = useState('');
  const { marks, defaults } = useReminders();
  const alerts = alertDraft ?? defaults;
  const parsed=point&&!item?parsePoint(phrase,start):undefined
  const anchor = table === 'tasks' ? dueDate : start;
  let dates: string[] = [];
  let repeatError = '';
  if (repeat) {
    try {
      dates = occurrenceDates(
        anchor,
        byCount?'9999-12-31':until,
        repeat === 'custom' ? unit : repeat,
        repeat === 'custom' ? step : 1,byCount?Number(count):undefined,
      );
    } catch (e) {
      repeatError = (e as Error).message;
    }
  }
  const [firstStage, setFirstStage] = useState(false);
  const [error, setError] = useState('');
  const feedback = useSaveFeedback();
  const saved = feedback.phase !== null;
  const [id] = useState(() => item?.id ?? crypto.randomUUID());
  const [firstStageId] = useState(() => crypto.randomUUID());
  const formRef=useRef<HTMLFormElement>(null);useEditorKeyboard(formRef);
  const inFlight = useRef(false);
  const savedDate = useRef(date);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || saved) return;
    const fields = new FormData(event.currentTarget);
    for(const name of ['leave_minutes','estimated_minutes']){
      const total=Number(fields.get(name+'_hours'))*60+Number(fields.get(name+'_minutes'))
      if(total)fields.set(name,String(total))
    }
    const value = (key: string) => String(fields.get(key) ?? '');
    const now = new Date().toISOString();
    const base = {
      id,
      title: value('title'),
      created_at: item?.created_at ?? now,
      updated_at: now,
    };
    const expected = item?.updated_at;
    const notes = value('notes');
    let changes: WorkspaceChange[] = [];
    switch (table) {
      case 'schedules':
        changes.push({
          table,
          expected,
          record: {
            ...base,
            tint:tint||null,series_id:target.convert?null:schedule?.series_id??null,
            repeat_stop:point&&cadence!=='once'?(stop==='time'?cutoff:stop):null,
            ...((point||target.convert)?{reminder:point?cadence:null,snoozed:point&&schedule?.date===start&&schedule.start_time===startTime?schedule.snoozed??null:null}:{}),
            notes,place:value('place').trim(),address:value('address').trim(),leave_minutes:period==='exact'?value('leave_minutes')||null:null,alerts:point?(lead==='0'?'0':lead+',0'):custom?alerts:null,
            period,
            date: value('date'),
            task_id: target.lockTask ? target.taskId??null : value('task_id') || null,
            start_time: period === 'exact' ? value('start_time') || null : null,
            end_time: period === 'exact' ? value('end_time') || null : null,
            ...(period === 'exact' && value('span_end') && value('span_end') !== start
              ? { end_date: value('span_end') }
              : {}),
            completed_at: schedule?.completed_at ?? null,
          },
        });
        break;
      case 'tasks':
        changes.push({
          table,
          expected,
          record: {
            ...base,
            notes,
            tint:tint||null,
            status: value('status') as Tables['tasks']['status'],
            urgency:value('priority')==='urgent'?'urgent':null,estimated_minutes:value('estimated_minutes')||null,priority: (value('priority')==='urgent'?'high':value('priority')) as Tables['tasks']['priority'],
            due_date: dueDate || null,
            due_time: dueDate ? value('due_time') || null : null,
            project_id: projectId || null,
            stage_id: projectId ? value('stage_id') || null : null,
            archived_at: task?.archived_at ?? null,
          },
        });
        break;
      case 'events':
        changes.push({
          table,
          expected,
          record: {
            ...base,
            notes,
            date: value('date'),
            kind: value('kind') as Tables['events']['kind'],
          },
        });
        break;
      case 'projects':
        changes.push({
          table,
          expected,
          record: { ...base, notes, archived_at: target.item?.archived_at ?? null },
        });
        if (firstStage)
          changes.push({
            table: 'stages',
            record: {
              ...base,
              id: firstStageId,
              title: value('stage_title'),
              project_id: id,
              start_date: value('start_date'),
              end_date: value('end_date'),
            },
          });
        break;
      case 'stages':
        changes.push({
          table,
          expected,
          record: {
            ...base,
            project_id: projectId,
            start_date: value('start_date'),
            end_date: value('end_date'),
          },
        });
        break;
    }
    if(point&&cadence!=='once'&&stop==='time'&&(!cutoff||cutoff<=startTime)){setError('停止时间应晚于提醒时间');return}
    if (repeatError) {
      setError(repeatError);
      return;
    }
    if (repeat) {
      try {
        changes = expandSeries(changes[0], dates);
      } catch (e) {
        setError((e as Error).message);
        return;
      }
    }
    if (table === 'schedules') {
      const first=changes[0]
      if(scope!=='one'&&schedule?.series_id&&'record' in first&&first.table==='schedules'){
        const edited=first.record as Tables["schedules"]
        const delta=dayDistance(edited.date,schedule.date)
        for(const other of data.schedules){
          if(other.id===schedule.id||other.series_id!==schedule.series_id||other.completed_at||scope==='future'&&other.date<schedule.date)continue
          const date=addDays(other.date,delta)
          const updated={...other,updated_at:now,date}
          for(const key of Object.keys({...schedule,...edited}) as (keyof typeof edited)[]){
            if(!['id','updated_at','created_at','date','end_date','completed_at','snoozed'].includes(key)&&edited[key]!==schedule[key])Object.assign(updated,{[key]:edited[key]})
          }
          if(edited.end_date)updated.end_date=addDays(date,dayDistance(edited.end_date,edited.date))
          else if(schedule.end_date)delete updated.end_date
          else if(other.end_date)updated.end_date=addDays(other.end_date,delta)
          changes.push({table:'schedules',expected:other.updated_at,record:updated})
        }
      }
      if(target.convert&&!endTime){setError('请选择结束时间');return}
      const conflict = conflictText(
        changes.flatMap((c) => ('record' in c && c.table === 'schedules' ? [c.record] : [])),
        data.schedules.filter((s) => !['skip', 'cancel'].includes(marks[scheduleSlot(s)])),
      );
      if (conflict && conflict !== warning) {
        setError('');
        setWarning(conflict);
        return;
      }
    }
    setWarning('');
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      await feedback.run(async () => {
        await commit(changes);
        if (table === 'tasks' && dueDate) savedDate.current = dueDate;
        else if (table === 'schedules' || table === 'events') savedDate.current = value('date');
      });
    } catch (cause) {
      const failure = cause as { issues?: { message: string }[]; message?: string };
      setBusy(false);
      setError(failure.issues?.[0]?.message ?? failure.message ?? '暂时无法保存，请重试。');
    } finally {
      inFlight.current = false;
    }
  }

  return (
    <form
      ref={formRef} className="schedule-editor-form"
      onSubmit={submit}
      onChange={() => {
        setWarning('');
        setError('');
      }}
    >
      <fieldset disabled={busy || saved}>
        <legend>基本信息</legend>
        <div className="schedule-editor-fields">
          <div className="schedule-field-row">
            <span className="schedule-field-label">名称</span>
            <input
              name="title"
              placeholder={point?'例如 明天九点取快递':undefined}
              key={preset}
              onChange={point?e=>typePhrase(e.target.value):undefined}
              aria-label="名称"
              required
              maxLength={300}
              defaultValue={preset||(item?.title??target.presetTitle??data.tasks.find(t=>t.id===target.taskId)?.title)}
            />
          </div>
          {table !== 'stages' && (
            <div className="schedule-field-row">
              <span className="schedule-field-label">备注</span>
              <textarea
                name="notes"
                aria-label="备注"
                rows={3}
                maxLength={20000}
                defaultValue={item && 'notes' in item ? item.notes : ''}
              />
            </div>
          )}
        </div>
      </fieldset>
      {point&&!item&&<RuleReveal open={!!parsed||!!suggestion&&!startTime}>
        {parsed?<button type="button" className="point-hint" onClick={()=>{applyPreset(parsed.title);typePhrase('');setStart(parsed.date);setStartTime(parsed.time)}}>使用 {formatDate(parsed.date)} {parsed.time} · {parsed.title}</button>:suggestion&&!startTime?<button type="button" className="point-hint" onClick={()=>setStartTime(suggestion)}>常用提醒时间 · {suggestion}</button>:null}
      </RuleReveal>}
      {(table === 'schedules' || table === 'events') && (
        <fieldset disabled={busy || saved}>
          <legend>日期与时间</legend>
          <div className="schedule-editor-fields">
            <div className="schedule-field-row">
              <span className="schedule-field-label">日期</span>
              <NativeScheduleInput
                type="date"
                name="date"
                key={point?start:undefined}
                aria-label="日期"
                min="1900-01-01"
                max="9999-12-31"
                required
                defaultValue={point?start:schedule?.date ?? special?.date ?? target.presetDay??date}
                onChange={(e) => setStart(e.target.value)}
              />
            </div>
            {table === 'events' ? (
              <div className="schedule-field-row">
                <span className="schedule-field-label">类型</span>
                <FogSelect name="kind" aria-label="类型" defaultValue={special?.kind ?? 'event'}>
                  <option value="event">固定事件</option>
                  <option value="rest">休息日</option>
                </FogSelect>
              </div>
            ) : (
              <>
                {!point&&<div className="schedule-field-row">
                  <span className="schedule-field-label">时段</span>
                  <FogSelect
                    aria-label="时段"
                    value={period}
                    onChange={(event) => setPeriod(event.target.value as typeof period)}
                  >
                    {Object.entries(periodLabels).map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </FogSelect>
                </div>}
                <RuleReveal open={period === 'exact'}>
                  <div className="schedule-reveal-group">
                    <div className="schedule-field-row">
                      <span className="schedule-field-label">{point?'提醒时间':'开始时间'}</span>
                      <NativeScheduleInput
                        type="time"
                        name="start_time"
                        aria-label={point?'提醒时间':'开始时间'}
                        required={period === 'exact'}
                        value={startTime}
                        onChange={(e) => setStartTime(e.target.value)}
                      />
                    </div>
                    {!point&&<><div className="schedule-field-row">
                      <span className="schedule-field-label">结束时间</span>
                      <NativeScheduleInput
                        type="time"
                        name="end_time"
                        aria-label="结束时间"
                        value={endTime}
                        onChange={(e) => setEndTime(e.target.value)}
                      />
                    </div>
                    <div className="schedule-field-row">
                      <span className="schedule-field-label">结束日期</span>
                      <NativeScheduleInput
                        type="date"
                        name="span_end"
                        aria-label="结束日期"
                        min={start}
                        max="9999-12-31"
                        placeholder="当天结束"
                        value={spanEnd}
                        onChange={(e) => setSpanEnd(e.target.value)}
                      />
                    </div>
                    <p>留空表示当天结束。跨天请选择结束日期和时间。</p></>}
                  </div>
                </RuleReveal>
                <div className="schedule-field-row">
                  <span className="schedule-field-label">关联任务</span>
                  <FogSelect
                    name="task_id"
                    disabled={target.lockTask}
                    aria-label="关联任务"
                    defaultValue={schedule?.task_id ?? target.taskId ?? ''}
                  >
                    <option value="">{point?'无':'独立日程'}</option>
                    {schedule?.task_id && !data.tasks.some((t) => t.id === schedule.task_id) && (
                      <option value={schedule.task_id}>保留原关联（已归档）</option>
                    )}
                    {data.tasks.map((row) => (
                      <option key={row.id} value={row.id}>
                        {row.title}
                      </option>
                    ))}
                  </FogSelect>
                </div>
              </>
            )}
          </div>
        </fieldset>
      )}
      {point&&<fieldset disabled={busy||saved}><legend>提醒方式</legend><div className="schedule-editor-fields">
       <div className="schedule-field-row"><span className="schedule-field-label">提前提醒</span><PointOption kind="alerts" value={lead} onChange={setLead}/></div>
       <div className="schedule-field-row"><span className="schedule-field-label">持续提醒</span><PointOption kind="reminder" value={cadence} onChange={n=>setCadence(n as typeof cadence)}/></div>
       <RuleReveal open={cadence!=='once'}><div className="schedule-reveal-group"><div className="schedule-field-row"><span>停止条件</span><FogSelect value={stop} aria-label="停止条件" onChange={e=>setStop(e.target.value)}>{['1','3','5'].map(n=><option key={n} value={n}>追加 {n} 次</option>)}<option value="time">指定时间</option><option value="done">直到完成</option></FogSelect></div>
        {stop==='time'&&<div className="schedule-field-row"><span>当天停止</span><NativeScheduleInput type="time" value={cutoff} onChange={e=>setCutoff(e.target.value)}/></div>}
        <p>23:00 至次日 08:00 暂停追加提醒。</p></div></RuleReveal>
      </div></fieldset>}
      {table === 'schedules' && !point&& (
        <fieldset disabled={busy || saved}>
          <legend>地点与提醒</legend>
          <div className="schedule-editor-fields">
            <div className="schedule-field-row">
              <span className="schedule-field-label">地点</span>
              <input
                name="place"
                aria-label="地点"
                maxLength={150}
                defaultValue={schedule?.place}
                placeholder="可选"
              />
            </div>
            <div className="schedule-field-row">
              <span className="schedule-field-label">详细地址</span>
              <input
                name="address"
                aria-label="详细地址"
                maxLength={400}
                defaultValue={schedule?.address}
                placeholder="用于地图导航"
              />
            </div>
            <RuleReveal open={period === 'exact'}>
              <div className="schedule-reveal-group">
                <DurationPicker
                  label="提前出发"
                  name="leave_minutes"
                  max={1440}
                  value={schedule?.leave_minutes}
                />
              </div>
            </RuleReveal>
            <div className="schedule-field-row">
              <span className="schedule-field-label">提醒规则</span>
              <FogSelect
                aria-label="提醒规则"
                value={custom ? 'own' : 'default'}
                onChange={(e) => customize(e.target.value === 'own')}
              >
                <option value="default">全局默认</option>
                <option value="own">单独设置</option>
              </FogSelect>
            </div>
            <RuleReveal open={custom}>
              <AlertChoices value={alerts} set={setAlerts} exact={period === 'exact'} />
            </RuleReveal>
          </div>
        </fieldset>
      )}
      {table === 'tasks' && (
        <>
          <fieldset disabled={busy || saved}>
            <legend>任务设置</legend>
            <div className="schedule-editor-fields">
              <div className="schedule-field-row">
                <span className="schedule-field-label">状态</span>
                <FogSelect name="status" aria-label="状态" defaultValue={task?.status ?? 'todo'}>
                  {Object.entries(statusLabels).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </FogSelect>
              </div>
              <div className="schedule-field-row">
                <span className="schedule-field-label">优先级</span>
                <FogSelect
                  name="priority"
                  aria-label="优先级"
                  defaultValue={task?.urgency ?? task?.priority ?? 'medium'}
                >
                  <option value="urgent">紧急</option>
                  {Object.entries(priorityLabels)
                    .reverse()
                    .map(([key, label]) => (
                      <option key={key} value={key}>
                        {key === 'medium' ? '普通' : label}
                      </option>
                    ))}
                </FogSelect>
              </div>
              <DurationPicker
                label="预计耗时"
                name="estimated_minutes"
                max={10080}
                value={task?.estimated_minutes}
              />
              <div className="schedule-field-row">
                <span className="schedule-field-label">截止日期</span>
                <NativeScheduleInput
                  type="date"
                  aria-label="截止日期"
                  min="1900-01-01"
                  max="9999-12-31"
                  placeholder="不设截止"
                  value={dueDate}
                  onChange={(event) => setDueDate(event.target.value)}
                />
              </div>
              <RuleReveal open={Boolean(dueDate)}>
                <div className="schedule-reveal-group">
                  <div className="schedule-field-row">
                    <span className="schedule-field-label">截止时间</span>
                    <NativeScheduleInput
                      type="time"
                      name="due_time"
                      aria-label="截止时间"
                      value={dueTime}
                      onChange={(e) => setDueTime(e.target.value)}
                    />
                  </div>
                </div>
              </RuleReveal>
            </div>
          </fieldset>
          <fieldset disabled={busy || saved}>
            <legend>归属</legend>
            <div className="schedule-editor-fields">
              <div className="schedule-field-row">
                <span className="schedule-field-label">项目</span>
                <FogSelect
                  aria-label="项目"
                  value={projectId}
                  onChange={(event) => setProjectId(event.target.value)}
                >
                  <option value="">独立任务</option>
                  {data.projects.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.title}
                    </option>
                  ))}
                </FogSelect>
              </div>
              <RuleReveal open={Boolean(projectId)}>
                <div className="schedule-reveal-group">
                  <div className="schedule-field-row">
                    <span className="schedule-field-label">阶段</span>
                    <FogSelect
                      key={projectId}
                      aria-label="阶段"
                      name="stage_id"
                      defaultValue={
                        projectId === (task?.project_id ?? target.projectId)
                          ? (task?.stage_id ?? target.stageId ?? '')
                          : ''
                      }
                    >
                      <option value="">未指定</option>
                      {data.stages
                        .filter((row) => row.project_id === projectId)
                        .map((row) => (
                          <option value={row.id} key={row.id}>
                            {row.title}
                          </option>
                        ))}
                    </FogSelect>
                  </div>
                </div>
              </RuleReveal>
            </div>
          </fieldset>
        </>
      )}
      {table === 'projects' && !item && (
        <button
          type="button"
          className="workbench-detail-button"
          aria-expanded={firstStage}
          disabled={busy || saved}
          onClick={() => setFirstStage(!firstStage)}
        >
          {firstStage ? '移除首个阶段' : '添加首个阶段'}
        </button>
      )}
      {(firstStage || table === 'stages') && (
        <fieldset disabled={busy || saved}>
          <legend>阶段安排</legend>
          <div className="schedule-editor-fields">
            {firstStage && (
              <div className="schedule-field-row">
                <span className="schedule-field-label">阶段名称</span>
                <input name="stage_title" aria-label="阶段名称" required maxLength={300} />
              </div>
            )}
            <div className="schedule-field-row">
              <span className="schedule-field-label">开始日期</span>
              <NativeScheduleInput
                type="date"
                name="start_date"
                aria-label="开始日期"
                min="1900-01-01"
                max="9999-12-31"
                required
                defaultValue={stage?.start_date ?? date}
              />
            </div>
            <div className="schedule-field-row">
              <span className="schedule-field-label">结束日期</span>
              <NativeScheduleInput
                type="date"
                name="end_date"
                aria-label="结束日期"
                min="1900-01-01"
                max="9999-12-31"
                required
                defaultValue={stage?.end_date ?? date}
              />
            </div>
          </div>
        </fieldset>
      )}
      {(table==='tasks'||table==='schedules')&&<fieldset disabled={busy||saved}><legend>显示</legend><div className="schedule-editor-fields"><div className="schedule-field-row"><span>卡片颜色</span><div className="tint-choice"><button type="button" aria-pressed={!tint} onClick={()=>setTint('')}>自动</button><span className="tint-swatch" style={{background:tint||undefined}}><input aria-label="自定义卡片颜色" type="color" value={tint||'#208bff'} onChange={e=>setTint(e.target.value)}/></span></div></div>
      {schedule?.series_id&&!target.convert&&<div className="schedule-field-row"><span>应用修改</span><FogSelect value={scope} onChange={e=>setScope(e.target.value)}><option value="one">仅此次</option><option value="future">此次及以后未完成项</option><option value="all">全部未完成项</option></FogSelect></div>}</div></fieldset>}
      {!item && (table === 'tasks' || table === 'schedules') && (
        <fieldset disabled={busy || saved}>
          <legend>重复安排</legend>
          <div className="schedule-editor-fields">
            <div className="schedule-field-row">
              <span className="schedule-field-label">重复</span>
              <FogSelect
                aria-label="重复"
                value={repeat}
                onChange={(e) => {
                  setRepeat(e.target.value);
                  if (!until && anchor) setUntil(addDays(anchor, 27));
                }}
              >
                <option value="">不重复</option>
                <option value="day">每天</option>
                <option value="weekday">工作日（周一至周五）</option>
                <option value="week">每周</option>
                <option value="month">每月</option><option value="last">每月最后一天</option><option value="nth">每月第 {Math.ceil(Number(anchor.slice(-2))/7)||1} 个星期{'日一二三四五六'[new Date(anchor+'T12:00').getDay()]}</option>
                <option value="custom">自定义</option>
              </FogSelect>
            </div>
            <RuleReveal open={repeat === 'custom'}>
              <div className="schedule-reveal-group">
                <div className="schedule-field-row">
                  <span className="schedule-field-label">每隔</span>
                  <input
                    type="number"
                    aria-label="每隔"
                    inputMode="numeric"
                    min="1"
                    max="365"
                    required={repeat === 'custom'}
                    value={step || ''}
                    onChange={(e) => setStep(Number(e.target.value))}
                  />
                </div>
                <div className="schedule-field-row">
                  <span className="schedule-field-label">单位</span>
                  <FogSelect aria-label="单位" value={unit} onChange={(e) => setUnit(e.target.value)}>
                    <option value="day">天</option>
                    <option value="week">周</option>
                    <option value="month">月</option>
                  </FogSelect>
                </div>
              </div>
            </RuleReveal>
            <RuleReveal open={Boolean(repeat)}>
              <div className="schedule-reveal-group">
                <div className="schedule-field-row series-limit">
                  <FogSelect aria-label="重复结束方式" value={byCount?'count':'date'} onChange={e=>countMode(e.target.value==='count')}><option value="date">重复至</option><option value="count">重复次数</option></FogSelect>
                  {byCount?<input type="number" min={1} max={366} inputMode="numeric" aria-label="重复次数" value={count} onChange={e=>setCount(e.target.value)}/>: 
                  <NativeScheduleInput
                    type="date"
                    aria-label="重复至"
                    min={anchor}
                    max="9999-12-31"
                    required={Boolean(repeat)}
                    value={until}
                    onChange={(e) => setUntil(e.target.value)}
                  />}
                </div>
                <p role="status">
                  {!anchor
                    ? '请先选择日期'
                    : repeatError ||
                      '共 ' +
                        dates.length +
                        ' 次，每次可单独编辑、完成或删除。' +
                        (table === 'tasks' ? '任务名会附上截止日期。' : '')}
                </p>
              </div>
            </RuleReveal>
          </div>
        </fieldset>
      )}
      {warning && (
        <p role="alert" className="schedule-editor-error">
          {warning}
        </p>
      )}
      {error && (
        <p role="alert" className="schedule-editor-error">
          {error}
        </p>
      )}
      <button
        type="submit"
        className="schedule-editor-save me-avatar-action"
        disabled={busy || saved}
        data-feedback={feedback.phase ?? undefined}
        aria-label={
          feedback.phase === 'saving'
            ? '正在保存…'
            : feedback.phase
              ? '已保存'
              : warning
                ? '仍然保存'
                : '保存'
        }
      >
        <SaveFeedbackContent
          feedback={feedback}
          onFinished={() => {
            setBusy(false);
            onSaved(savedDate.current);
          }}
        >
          {warning ? '仍然保存' : '保存'}
        </SaveFeedbackContent>
      </button>
    </form>
  );
}
