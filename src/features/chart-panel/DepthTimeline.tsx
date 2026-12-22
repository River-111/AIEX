import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, History } from 'lucide-react';
import { cn } from '@/shared/lib/cn';
import { useThemeStore } from '@/shared/theme/themeStore';
import { quantity, type Snapshot } from './depthHistory';
import { quotePrice } from './quotePrice';

const clock = new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
const fmt = new Intl.NumberFormat('en-US',{notation:'compact',maximumSignificantDigits:4});
const size = (n?:number) => n === undefined ? '档外' : fmt.format(n);
const W = 800, H = 210;

function HistoryMap({books,symbol}: {books:Snapshot[];symbol:string}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const theme = useThemeStore(s=>s.tokens);
  const [point,select] = useState<{x:number;y:number}>();
  const {lo,hi,peak} = useMemo(()=>{
    let lo=Infinity, hi=-Infinity, peak=0;
    for (const b of books) for (const r of b.rows) {
      lo=Math.min(lo,r.price);
      hi=Math.max(hi,r.price);
      peak=Math.max(peak,r.buy,r.sell);
    }
    return {lo,hi,peak};
  },[books]);
  const first=books[0], last=books[books.length-1];
  const span=last.ms-first.ms+15000;
  const scale=(H-4)/(hi-lo || 1);
  useLayoutEffect(()=>{
    const ctx=canvas.current?.getContext('2d');
    if (!ctx) return;
    const css=getComputedStyle(document.documentElement);
    const buy=css.getPropertyValue('--buy').trim(), sell=css.getPropertyValue('--sell').trim();
    ctx.clearRect(0,0,W,H+28);
    books.forEach((b,i)=>{
      const x=(b.ms-first.ms)*W/span;
      const width=Math.min(15000,(books[i+1]?.ms ?? b.ms+15000)-b.ms)*W/span;
      for (const r of b.rows) {
        ctx.fillStyle=r.buy?buy:sell;
        ctx.globalAlpha=0.12+0.88*Math.sqrt((r.buy+r.sell)/peak);
        ctx.fillRect(x,(hi-r.price)*scale,width,2);
      }
      ctx.globalAlpha=0.9;
      ctx.fillStyle=buy;
      ctx.fillRect(x,H, width,24*b.share);
      ctx.fillStyle=sell;
      ctx.fillRect(x,H+24*b.share,width,24*(1-b.share));
    });
  },[books,first,span,hi,peak,scale,theme]);
  const sample=point && books.find(b=>Math.abs(b.ms+7500-(first.ms+span*point.x))<=7500);
  const target=point ? hi-point.y*(H+28)/scale : 0;
  const row=sample?.rows.reduce((a,b)=>Math.abs(a.price-target)<Math.abs(b.price-target)?a:b);
  return <>
    <div className="relative my-1 bg-muted/50" onPointerLeave={()=>select(undefined)}
      onPointerMove={e=>{
        const rect=e.currentTarget.getBoundingClientRect();
        select({x:(e.clientX-rect.left)/rect.width,y:(e.clientY-rect.top)/rect.height});
      }}>
      <canvas ref={canvas} width={W} height={H+28} className="h-28 w-full" aria-label="历史挂量热力图，下方为买卖占比"/>
      <span className="absolute top-0 left-0 bg-card/90 px-1">{quotePrice(symbol,hi)}</span>
      <span className="absolute bottom-4 left-0 bg-card/90 px-1">{quotePrice(symbol,lo)}</span>
      {point && <i className="absolute inset-y-0 border-l border-foreground" style={{left:point.x*100+'%'}}/>}
    </div>
    <div className="flex justify-between gap-1 text-muted-foreground">
      <span>{clock.format(first.ms)}</span>
      {!point ? '上方挂量强度，下方买卖占比' : sample && row ?
        <span>{clock.format(sample.ms)} {point.y>.88 ? '买占 '+(sample.share*100).toFixed(1)+'%' :
          Math.abs(row.price-target)*scale<4 ? quotePrice(symbol,row.price)+' '+(row.buy?'买 ':'卖 ')+size(row.buy+row.sell) : '该处无采样'}</span> : '采样缺口'}
      <span>{clock.format(last.ms)}</span>
    </div>
  </>;
}

export const DepthTimeline = memo(function DepthTimeline({books,symbol,stale}: {
  books:Snapshot[]; symbol:string; stale:boolean;
}) {
  const [open,toggle]=useState(false);
  const [filter,track]=useState<number>();
  const last=books.at(-1);
  const alert=last?.changes[0];
  const events=useMemo(()=>books.slice().reverse().flatMap(b=>b.changes)
    .filter(e=>filter===undefined || e.price===filter).slice(0,120),[books,filter]);
  const coin=symbol.replace('USDT','');
  return <div className={cn('pointer-events-auto absolute bottom-10 left-2 z-[8] max-h-[75%] max-w-[calc(100%-16px)] overflow-auto overscroll-contain rounded-lg border border-border bg-popover/95 text-[11px] text-foreground shadow-lg font-tabular',open && 'w-[410px]')}
    onPointerDown={e=>e.stopPropagation()} onWheel={e=>e.stopPropagation()} onDoubleClick={e=>e.stopPropagation()}>
    <button type="button" aria-expanded={open} onClick={()=>toggle(!open)}
      className="sticky top-0 z-10 flex w-full items-center gap-2 bg-popover px-2 py-1.5 hover:bg-accent">
      <History size={13}/>盘口历史
      <span aria-live="polite" className="ml-auto">
        {stale ? '采样中断' : !last ? '等待采样' : !open && alert ?
          <span className={alert.side==='buy'?'text-buy':'text-sell'}>{alert.side==='buy'?'买':'卖'}盘{alert.kind} {quotePrice(symbol,alert.price)}</span>
          : books.length+' 帧'}
      </span>
      {open?<ChevronDown size={13}/>:<ChevronUp size={13}/>}
    </button>
    {open && last && <div className="space-y-2 px-3 pb-3">
      <div className="flex justify-between">
        <span>{symbol}　约 15 秒采样</span>
        <span className="text-buy">买 {(last.share*100).toFixed(1)}%</span>
        <span className="text-sell">卖 {((1-last.share)*100).toFixed(1)}%</span>
      </div>
      {books.length>1 ? <HistoryMap books={books} symbol={symbol}/> :
        <p className="text-muted-foreground">首帧已记录，等待下一帧比对挂量变化。</p>}
      <div className="flex justify-between border-t border-border pt-2">
        <b>{filter===undefined?'大单异动':quotePrice(symbol,filter)+' 挂量轨迹'}（{coin}）</b>
        {filter===undefined?<span className="text-muted-foreground">点击事件追踪价位</span>:
          <button className="text-ai" onClick={()=>track(undefined)}>返回全部异动</button>}
      </div>
      {filter!==undefined && <div className="max-h-24 overflow-auto rounded bg-muted px-2">
        {books.slice().reverse().map(b=><div key={b.ms} className="flex justify-between py-0.5">
          {clock.format(b.ms)}
          <span className="text-buy">买 {size(quantity(b,'buy',filter))}</span>
          <span className="text-sell">卖 {size(quantity(b,'sell',filter))}</span>
        </div>)}
      </div>}
      <div className="max-h-36 overflow-auto">
        {!events.length && <p className="text-muted-foreground">当前记录中暂无符合阈值的变化</p>}
        {events.map(e=><button type="button" key={e.time+'-'+e.price+e.side} onClick={()=>track(e.price)}
          className="flex w-full flex-wrap items-center gap-x-2 rounded py-1 hover:bg-accent">
          <span className="text-muted-foreground">{clock.format(e.time)}</span>
          <span className={e.side==='buy'?'text-buy':'text-sell'}>{e.side==='buy'?'买':'卖'} {e.kind}</span>
          {quotePrice(symbol,e.price)}
          <span className="ml-auto">{size(e.before)} → {size(e.after)}</span>
          {!!e.matched && <span>同价成交 {size(e.matched)}</span>}
        </button>)}
      </div>
      <p className="text-muted-foreground">本次开启最多保留 1 小时，列出最近 120 条异动。新增量达上帧同侧中位数 5 倍，或该规模挂量减少至少一半时提示。疑似撤单表示期间采到成交但未见同价对手成交。聚合快照无法确认单笔撤单。</p>
    </div>}
  </div>;
});
