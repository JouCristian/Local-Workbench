import {describe,expect,it} from 'vitest'
import {proposeFocus,resolveFocus} from '../mobile/src/assistant-focus'
import {parseLocalDateTime,withSpans} from '../mobile/src/focus-records'
import type {Data} from '../src/domain/model'
const data:Data={tasks:[],projects:[],events:[],schedules:[],stages:[]}
const now=parseLocalDateTime('2025-05-04','12:00')
const input={date:'2025-05-02',start_time:'23:45',end_time:'00:30'}
const create=()=>resolveFocus(proposeFocus(input,data,[],now).draft,[])
describe('focus draft confirmation',()=>{
  it('splits across midnight',()=>{
    expect(create().minutes).toMatchObject([{day:'2025-05-02',minutes:15},{day:'2025-05-03',minutes:30}])
  })
  it('rejects future, ambiguous, unknown and inconsistent input',()=>{
    for(const args of [{...input,date:'2025-05-05'},{date:'2025-04-01',minutes:35},{...input,task_id:crypto.randomUUID()},{...input,minutes:75}])
      expect(()=>proposeFocus(args,data,[],now)).toThrow()
  })
  it('never double records',()=>{
    const row=create()
    expect(()=>proposeFocus(input,data,[row],now)).toThrow(/重叠/)
  })
  it('keeps pause gaps and rejects stale edits',()=>{
    const a=create()
    const r=withSpans(a,[[a.started,a.started+600000],[a.started+1200000,a.ended]])
    const {draft,minutes}=proposeFocus({record_id:r.id,end_time:'00:35'},data,[r],now)
    expect(minutes).toBe(40)
    expect(resolveFocus(draft,[r]).pausedMs).toBe(600000)
    expect(()=>resolveFocus(draft,[a])).toThrow()
    expect(()=>resolveFocus(draft,[])).toThrow()
  })
  it('uses the given start or end as an anchor',()=>{
    expect(proposeFocus({start_time:'10:30',minutes:45},data,[],now).draft.ended).toBe(now-45*60000)
    expect(proposeFocus({end_time:'12:00',minutes:30},data,[],now).draft.started).toBe(now-30*60000)
  })
})
