import {useState,useRef} from 'react'
import {ChevronDown, Timer} from 'lucide-react'
import {FlowSwap} from './FlowSwap'
import {PlatformSelect,PlatformTimeInput} from './IosPickers'

type TimerMode='up'|'down'|'end'|'tomato'
export const launchSteps=[0,460,1460,2460,3460,3980,4280]
export const launchDuration=launchSteps[6]
export function FocusSetup({end,cancel,start,step}:{end:number;cancel:()=>void;step:number;start:(timer:TimerMode,work:number,rest:number)=>void}){
  const [mode,pick]=useState<TimerMode>('up')
  const [work,setWork]=useState(25),[rest,setRest]=useState(5)
  const card=useRef<HTMLDivElement>(null)
  const running=step>=0
  const expired=mode==='end'&&!(end>Date.now()+4300)
  function duration(label:string,value:number,change:(v:number)=>void){
    const h=Math.floor(value/60),m=value%60
    const display=(h?h+' 小时 ':'')+(m||!h?m+' 分钟':'')
    return <label>{label}<span>{display}
      <PlatformTimeInput overlay durationMode aria-label={label} min="00:01" step={60}
        value={[h,m].map(n=>String(n).padStart(2,'0')).join(':')}
        onChange={e=>{
          if(!e.target.value)return
          const [hours,minutes]=e.target.value.split(':').map(Number)
          change(Math.max(1,hours*60+minutes))
        }}/>
      <ChevronDown size={16}/></span></label>
  }
  return <>
    <div className="focus-tools"><button aria-label={running?'最小化专注':'退出准备'} onClick={cancel}><ChevronDown/></button></div>
    <div className="launch-stage">
      <div ref={card} className="launch-glass" data-ball={running} data-out={step===5}>
        <div className="launch-options" inert={running}>
          <Timer size={30}/><h2>选择计时模式</h2>
          <div className="launch-fields">
            <label>计时模式<span>{{up:'正向计时',down:'倒计时',end:'日程剩余时间',tomato:'番茄钟'}[mode]}<PlatformSelect overlay aria-label="计时模式" value={mode} onChange={e=>pick(e.target.value as TimerMode)}>
              <option value="up">正向计时</option><option value="down">倒计时</option>
              <option disabled={!(end>Date.now()+4300)} value="end">日程剩余时间</option><option value="tomato">番茄钟</option>
            </PlatformSelect><ChevronDown size={16}/></span></label>
            <FlowSwap identity={mode}>
              {(mode==='down'||mode==='tomato')&&duration('本轮时长',work,setWork)}
              {mode==='tomato'&&duration('休息时长',rest,setRest)}
              <p>{expired?'日程即将结束，请选择其他模式':mode==='up'?'自由计时，暂停时间不计入专注':mode==='end'?'计时至日程结束，暂停不顺延':mode==='down'?'到点暂停，可继续计时或结算':'每轮结束后自动休息，休息不计入专注'}</p>
            </FlowSwap>
          </div>
          <button className="schedule-editor-save" disabled={expired||running} onClick={()=>{
            card.current!.style.height=card.current!.offsetHeight+'px'
            start(mode,work,rest)
          }}>确认模式并开始专注</button>
        </div>
        {step>0&&<b data-go={step>=4} key={Math.min(step,4)} role="status">{step>=4?'开始':4-step}</b>}
      </div>
    </div>
  </>
}
