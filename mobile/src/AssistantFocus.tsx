import {useState,useEffect} from 'react'
import {Check,ChevronRight,Timer} from 'lucide-react'
import type {Data} from '../../src/domain/model'
import {localDate} from '../../src/domain/dates'
import {FocusEditor} from './FocusEditor'
import {readFocusRecords,persist,formatHHmm,subscribeFocusRecords,type FocusRecord} from './focus-records'
import {resolveFocus,type FocusDraft} from './assistant-focus'

export function AssistantFocus({draft,uid,data}:{draft:FocusDraft;uid?:string;data?:Data}){
  const scope=uid||'demo'
  const [edit,open]=useState<FocusRecord>()
  const [,refresh]=useState(0)
  useEffect(()=>subscribeFocusRecords(scope,()=>refresh(n=>n+1)),[scope])
  const records=readFocusRecords(scope)
  const current=records.find(x=>x.id===draft.id)
  let row:FocusRecord|undefined
  try{row=resolveFocus(draft,records)}catch{}
  const saved=!row&&current&&(!draft.source||current.started===draft.started&&current.ended===draft.ended&&current.scheduleId===draft.scheduleId&&current.taskId===draft.taskId)
  const shown=saved?current!:row??draft
  const stamp=localDate(new Date(shown.started))
  const label=saved?'已保存':!row?'记录已变动，请重新查询':draft.source?'调整专注':'补录专注'
  return <>
    <button type="button" className="ai-focus-preview" disabled={!row} onClick={()=>open(row)}>
      {saved?<Check size={19}/>:<Timer size={19}/>}
      <span><strong>{label} · {shown.title}</strong>
        <small>{stamp} · {formatHHmm(shown.started)} – {localDate(new Date(shown.ended))!==stamp?'次日 ':''}{formatHHmm(shown.ended)}{'duration' in shown?' · '+Math.floor(shown.duration/60000)+' 分钟':''}</small>
      </span>
      {row&&<ChevronRight size={16}/>}
    </button>
    {edit&&<FocusEditor mode={draft.source?'edit':'manual'} data={data} initial={edit} onDismiss={()=>open(undefined)}
      onSave={async record=>{
        resolveFocus(draft,readFocusRecords(scope))
        if(record.scheduleId&&!data?.schedules.some(x=>x.id===record.scheduleId)||record.taskId&&!data?.tasks.some(x=>x.id===record.taskId)||record.projectId&&!data?.projects.some(x=>x.id===record.projectId))
          throw Error('关联已失效，请重新选择')
        await persist(scope,uid,record)
        refresh(n=>n+1)
      }}/>}
  </>
}
