import {z} from 'zod'
import {localDate,addDays} from '../../src/domain/dates'
import type {Data} from '../../src/domain/model'
import {manual,withSpans,resize,overlaps,parseLocalDateTime,snapshot,formatHHmm,type FocusRecord} from './focus-records'

const clock=z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)
export const focusInput=z.object({
  record_id:z.uuid().optional(),date:z.iso.date().optional(),start_time:clock.optional(),
  end_date:z.iso.date().optional(),end_time:clock.optional(),
  minutes:z.number().int().min(1).max(1440).optional(),
  schedule_id:z.uuid().optional(),task_id:z.uuid().optional(),project_id:z.uuid().optional(),
  title:z.string().trim().min(1).max(100).optional()
}).strict()
export const focusDraftSchema=z.object({
  id:z.uuid(),source:z.string().optional(),started:z.number(),ended:z.number(),
  scheduleId:z.string(),taskId:z.string().nullable().optional(),projectId:z.string().nullable().optional(),
  title:z.string(),scheduleTitle:z.string().optional()
})
export type FocusDraft=z.infer<typeof focusDraftSchema>
export function fingerprint(row:FocusRecord){
  return JSON.stringify([row.version,row.started,row.ended,row.segments,row.duration,row.scheduleId,row.taskId,row.projectId,row.title])
}
export function resolveFocus(d:FocusDraft,records:FocusRecord[]){
  const old=records.find(r=>r.id===d.id)
  if(d.source?(!old||fingerprint(old)!==d.source):!!old)throw Error('记录已变动，请重新查询')
  const {source,...fields}=d
  const row=old?{...resize(old,d.started,d.ended),original:old.original??snapshot(old)}
    :withSpans(manual(localDate(new Date(d.started))),[[d.started,d.ended]],d.started,d.ended)
  return {...row,...fields}
}
export function proposeFocus(raw:unknown,data:Data,records:FocusRecord[],now:number){
  const args=focusInput.parse(raw)
  const old=records.find(r=>r.id===args.record_id)
  if(args.record_id&&!old)throw Error('未找到该专注记录，请先重新查询')
  const startDay=args.date??(old?localDate(new Date(old.started)):localDate(new Date(now)))
  if(args.end_date&&!args.end_time)throw Error('请给出结束时刻')
  if(old&&args.date&&!args.start_time&&args.date!==localDate(new Date(old.started)))throw Error('跨日期修改需指定起始时间')
  const duration=(args.minutes??0)*60000
  let start=args.start_time?parseLocalDateTime(startDay,args.start_time):old?.started
  let end=args.end_time?parseLocalDateTime(args.end_date??startDay,args.end_time):old?.ended
  if(args.end_time&&!args.end_date&&start!==undefined&&end!==undefined&&end<start)
    end=parseLocalDateTime(addDays(startDay,1),args.end_time)
  if(duration){
    if(old&&old.duration!==old.ended-old.started)throw Error('此记录含暂停，请按起止时间调整，保留原暂停分段')
    if(args.start_time&&args.end_time&&(end! - start!) !== duration)throw Error('起止时间与时长不符，请确认')
    if(args.end_time&&!args.start_time)start=end!-duration
    else if(start!==undefined)end=start+duration
    else if(startDay===localDate(new Date(now))){end=Math.floor(now/60000)*60000;start=end-duration}
  }
  if(start===undefined||end===undefined)throw Error('请确认起止时间，或提供时长及一个时间点')
  if(!old&&args.date&&localDate(new Date(start))!==args.date&&!args.end_time)throw Error('请核对跨天起止日期')
  if(end>now+1000||end-start>86400000||end-start<60000)throw Error('仅可补录过去 1 分钟至 24 小时的有效时段')
  const ids=[args.schedule_id,args.task_id,args.project_id].filter(Boolean)
  if(ids.length>1)throw Error('只传最具体的一个关联 ID')
  const s=data.schedules.find(x=>x.id===args.schedule_id)
  const t=data.tasks.find(x=>x.id===(s?.task_id||args.task_id))
  const p=data.projects.find(x=>x.id===(t?.project_id||args.project_id))
  if(ids.length&&!s&&!t&&!p)throw Error('未找到指定关联，请查询后再选择')
  const draft:FocusDraft={
    id:old?.id??crypto.randomUUID(),source:old?fingerprint(old):undefined,started:start,ended:end,
    scheduleId:ids.length?s?.id??'':old?.scheduleId??'',
    scheduleTitle:ids.length?s?.title:old?.scheduleTitle,
    taskId:ids.length?t?.id??null:old?.taskId,projectId:ids.length?p?.id??null:old?.projectId,
    title:s?.title??t?.title??p?.title??args.title??old?.title??old?.scheduleTitle??'自由专注'
  }
  const row=resolveFocus(draft,records)
  const conflict=records.find(r=>overlaps(row,r))
  if(conflict)throw Error('与已有专注重叠：'+(conflict.title||conflict.scheduleTitle||'自由专注')+' '+formatHHmm(conflict.started)+'–'+formatHHmm(conflict.ended)+'，请确认，不要擅自平移')
  return {draft,minutes:Math.floor(row.duration/60000)}
}
