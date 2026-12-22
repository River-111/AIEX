import { PanelSkeleton } from '@/shared/ui/PanelSkeleton';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, StepBack, StepForward, RotateCcw, X } from 'lucide-react';
import type { BinanceChartInterval } from '@/shared/binance/publicRest';
import { cn } from '@/shared/lib/cn';
import { QuoteDisplay,useChartQuote } from './ChartQuote';
import { SymbolSelector } from './SymbolSelector';
import type { ChartAsset } from './chartAssets';
import type { ChartInterval } from './ChartPanel';
import type { ChartColors } from './useTradingViewChart';
import type { ChartStyle } from './BinanceChart';
import type { DrawingCommand } from './drawingModel';
import type { FlowRef } from './StudyPanes';
import { MainPlot } from './StudioPlot';
import { ChartActions, StudioToolbar, type Configure } from './StudioToolbar';
import { messages, useReplay, useStudioFeed } from './studioFeed';
import { periods, readStudio, type StudioSettings } from './studyCatalog';
import { useChartAssistant } from './chartAssistant';

export interface StudioWorkspace {
  id:string;
  asset:ChartAsset;
  period:ChartInterval;
  select:(asset:ChartAsset)=>void;
  changePeriod:(period:ChartInterval)=>void;
  settings?:StudioSettings;
  configure:(settings:StudioSettings)=>void;
}

type Props = {
  workspace:StudioWorkspace; style:ChartStyle; setStyle:(style:ChartStyle)=>void;
  colors:ChartColors; active:boolean;
};
const toInterval = (value: ChartInterval) => periods[value].toLowerCase() as BinanceChartInterval;
const clock = new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});

function ReplayBar({ playback }: {playback:ReturnType<typeof useReplay>}) {
  const { snapshot,playing,play,speed,rate,cursor,seek,limit,toggle } = playback;
  if (!snapshot) return null;
  const step=(value:number)=>{play(false);seek(value);};
  const progress = (cursor-1) / Math.max(1,limit-1) * 100 + '%';
  const time = clock.format(snapshot[cursor-1].time*1000);
  const control = 'grid size-7 place-items-center rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-30';
  return <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border/60 bg-muted/25 px-3 py-2 text-xs font-tabular [&_button]:cursor-pointer">
    <div className="flex items-center gap-1">
      <button className={control} aria-label="上一根" disabled={cursor<=1} onClick={()=>step(cursor-1)}><StepBack size={15}/></button>
      <button className="grid size-8 place-items-center rounded-xl bg-ai text-ai-foreground hover:opacity-90" aria-label={playing?'暂停回放':'开始回放'} onClick={()=>{if(cursor>=limit) seek(1);play(!playing);}}>
        {playing?<Pause size={15} fill="currentColor"/>:<Play size={15} fill="currentColor"/>}
      </button>
      <button className={control} aria-label="下一根" disabled={cursor>=limit} onClick={()=>step(cursor+1)}><StepForward size={15}/></button>
    </div>
    <div className="flex min-w-32 flex-1 flex-col">
      <div className="flex items-center justify-between gap-1 text-[11px]">
        <span title="北京时间">{time}</span>
        <span className="text-muted-foreground">{cursor} / {limit}</span>
      </div>
      <div className="group relative flex h-4 items-center">
        <div className="h-1 w-full rounded-full bg-muted-foreground/20">
          <div className="h-full rounded-full bg-ai" style={{width:progress}}/>
        </div>
        <span style={{left:progress}} className="absolute size-2.5 -translate-x-1/2 rounded-full border-2 border-card bg-ai ring-1 ring-ai/60 group-focus-within:ring-4 group-hover:ring-4"/>
        <input type="range" min={1} max={limit} value={cursor} onChange={e=>step(+e.target.value)} className="absolute inset-0 h-full w-full cursor-pointer opacity-0" aria-label="回放进度" aria-valuetext={time}/>
      </div>
    </div>
    <div role="group" aria-label="回放速度" className="flex rounded-lg bg-background/60 p-0.5">
      {[0.5,1,2,4,8].map(v=><button key={v} onClick={()=>rate(v)} aria-pressed={speed===v}
        className="rounded-md px-1.5 py-1 text-[11px] text-muted-foreground hover:text-foreground aria-pressed:bg-secondary aria-pressed:text-foreground">{v}×</button>)}
    </div>
    <div className="ml-auto flex items-center gap-1">
      <span className="text-[11px] text-muted-foreground">账户和下单仍为实时</span>
      <button className={control} aria-label="返回实时" title="返回实时" onClick={toggle}><X size={15}/></button>
    </div>
  </div>;
}

type Request = DrawingCommand & {target:string};
export function ChartStudio(props:Props) {
  const {workspace,active} = props;
  const quote=useChartQuote(workspace.asset,active);
  const [full,focus] = useState(false);
  const [command,issue] = useState<Request>();
  const key = workspace.asset.id+':'+workspace.period;
  const settings = useMemo(()=>readStudio(workspace.settings),[workspace.settings]);
  useEffect(()=>{
    if (!active) focus(false);
    if (!full) return;
    function esc(e:KeyboardEvent) {
      if (e.key==='Escape' && !document.querySelector('[role=dialog], [aria-label="绘图工具"] button[aria-pressed=true]:not([aria-label="选择与移动"])')) focus(false);
    }
    window.addEventListener('keydown',esc);
    return ()=>window.removeEventListener('keydown',esc);
  },[full,active]);
  useEffect(()=>{if (command && command.target!==key) issue(undefined);},[key,command]);
  function draw(action:DrawingCommand,target=key) { issue({...action,target}); }
  return <section className={cn('[container-type:size] flex min-h-0 flex-col overflow-hidden bg-card text-foreground',
    full?'fixed inset-0 z-30':'h-full')}>
    <ChartScene quote={quote} key={key} {...props} options={settings} full={full} onFull={()=>focus(!full)}
      command={command?.target===key?command:undefined} draw={draw} handled={id=>issue(c=>c?.id===id?undefined:c)}/>
  </section>;
}

function ChartScene({quote,workspace,colors,active,style,setStyle,options,draw,command,handled,full,onFull}:Props & {
  quote:ReturnType<typeof useChartQuote>;options:StudioSettings; full:boolean; onFull:()=>void; command?:DrawingCommand;
  draw:(c:DrawingCommand,target?:string)=>void; handled:(id:number)=>void;
}) {
  const {asset,period,select,changePeriod} = workspace;
  const symbol = asset.id;
  const interval = toInterval(period);
  const flow = useRef<FlowRef['current']>(undefined);
  const live = useStudioFeed(symbol,interval,active);
  const playback = useReplay(live.bars,active);
  const {snapshot,cursor} = playback;
  const replay = !!snapshot;
  const history = useMemo(()=>snapshot?.slice(0,cursor),[snapshot,cursor]);
  const bars = history ?? live.bars;
  const [hint,hintAt] = useState(0);
  useEffect(()=>{
    if (!hint) return;
    const timer=window.setTimeout(()=>hintAt(0),2800);
    return ()=>window.clearTimeout(timer);
  },[hint]);
  const configure:Configure = change=>workspace.configure({...options,...change});
  const message = replay ? '' : messages[live.event];
  const drawingReady = !command || replay || ['objects','clearAuto','undo'].includes(command.action) || (command.action==='horizontal' ? bars.length>0 : bars.length>=10);
  useChartAssistant({workspace,options,flow,bars,draw,replay,status:message,liveEvent:live.event},active);
  return <>
    <div className="relative flex shrink-0 items-center border-b border-border/60">
      <div data-chart-drag="" className="flex min-w-0 flex-1 cursor-grab select-none items-center gap-2 overflow-x-auto whitespace-nowrap py-2 px-2 [scrollbar-width:none]">
      <div className="shrink-0"><SymbolSelector value={asset} onChange={select}/></div>
      {replay ? <span className="hidden text-xs text-ai @[825px]:inline">历史回放 · 北京时间</span> :
        <div className="hidden shrink-0 @[735px]:block @[1050px]:[&_dt]:text-[11px] @[1050px]:[&_dd]:text-xs">
          <QuoteDisplay asset={asset} quote={quote}/>
        </div>}
      <div aria-label="K 线周期" className="flex items-center shrink-0 gap-0.5 font-tabular">
        {(Object.keys(periods) as ChartInterval[]).map(p=><button key={p} onClick={()=>changePeriod(p)}
          aria-pressed={period===p} className={cn('shrink-0 rounded-md py-1.5 text-xs font-medium hover:bg-muted','px-1.5 @[1080px]:px-2',period===p?'bg-secondary text-foreground':'text-muted-foreground')}>{periods[p]}</button>)}
      </div>
      <span className="h-4 w-px shrink-0 bg-border"/>
    <StudioToolbar options={options} configure={configure}
      style={style} setStyle={setStyle} replay={replay}
      onReplay={()=>{if (!replay && bars.length<11) hintAt(Date.now());else playback.toggle();}}
      onObjects={()=>draw({action:'objects',id:Date.now()})}/>
      </div>
      <ChartActions full={full} onFull={onFull}/>
    </div>
    <ReplayBar playback={playback}/>
      <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden bg-card">
        {active && <MainPlot {...{symbol,interval,style,active,colors,bars,replay,handled}}
          workspace={workspace.id} enabled={options.enabled} flowRef={flow} command={drawingReady?command:undefined}
          remove={id=>configure({enabled:options.enabled.filter(value=>value!==id)})}/>}
        {active && !bars.length && live.event === 'loading' && <PanelSkeleton shape="chart" label="正在加载 K 线" className="absolute inset-0 z-[9] bg-card pl-10" />}
        {(message || !!hint || !drawingReady) && <div role="status" className="absolute right-3 bottom-8 z-10 flex max-w-[80%] items-center gap-2 rounded-lg border border-border bg-popover/95 px-2 py-1 text-xs text-muted-foreground">
          {hint?'至少需要 10 根已收盘 K 线':message||'绘图等待历史数据'}
          {message && <button className="flex items-center gap-1 text-ai" onClick={live.retry}><RotateCcw size={12}/>重试</button>}
        </div>}
      </div>
  </>;
}
