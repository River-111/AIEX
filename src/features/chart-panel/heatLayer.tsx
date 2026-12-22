import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { IChartApi, IPanePrimitive, ISeriesApi, MouseEventParams } from 'lightweight-charts';
import type { BinanceChartInterval } from '@/shared/binance/publicRest';
import type { CandleBar } from '@/shared/binance/types';
import { useThemeStore } from '@/shared/theme/themeStore';
import { cn } from '@/shared/lib/cn';
import { quotePrice } from './quotePrice';
import { DepthTimeline } from './DepthTimeline';
import type { Snapshot } from './depthHistory';
import { watchSamples, type SampleKind } from './heatSession';
import { bucketSamples, liquidationHeat, type Sample } from './heatModel';
import { heatPalette, paintFrame, type LayerFrame, type HitBox } from './heatDraw';

export type HeatId = 'heat' | 'vpvr' | 'depth' | 'footprint';
interface Props {
  chart: IChartApi;
  series: ISeriesApi<'Candlestick'>;
  symbol: string;
  interval: BinanceChartInterval;
  bars: readonly CandleBar[];
  enabled: readonly HeatId[];
  replay: boolean;
}

const empty = { data: [] as Sample[], stale: false, history: [] as Snapshot[] };
function useSamples(symbol: string, interval: BinanceChartInterval, kind: SampleKind, enabled: boolean) {
  const [samples,set] = useState(empty);
  useLayoutEffect(() => {
    if (!enabled) { set(empty); return; }
    return watchSamples(symbol, interval, kind, (data,stale,history) => set({ data, stale, history }));
  }, [enabled,symbol,interval,kind]);
  return enabled ? samples : empty;
}

const amount = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 4, notation: 'compact' });
const clock = new Intl.DateTimeFormat('zh-CN',{ timeZone:'Asia/Shanghai', hour:'2-digit', minute:'2-digit', hourCycle:'h23' });
const day = new Intl.DateTimeFormat('zh-CN',{ timeZone:'Asia/Shanghai', month:'2-digit', day:'2-digit' });
type Cursor = { x:number; y:number; height:number; width:number; time:number; price:number; hit?:HitBox };

const full = [-2,-1,0,1,2];
const small = [-1,0,1];

// Within one cell only the tooltip transform changes. Reuse the grid and
// formatted values until the candle, price bin or underlying data changes.
const Matrix = memo(function Matrix({ frame, index, row, symbol, interval, size }: {
  frame:LayerFrame; index:number; row:number; symbol:string; interval:BinanceChartInterval; size:5|3|0;
}) {
  const { bars,heat } = frame;
  if (!heat) return null;
  const offsets = size===5 ? full : small;
  const at = (offset:number) => {
    const value = (heat.first+row+offset)*heat.step;
    return quotePrice(symbol,value);
  };
  const score = heat.columns[index]?.[row];
  const current = bars[index].time*1000;
  return <>
    <div className="flex justify-between">
      <b>清算热力 · 估算</b>{size===5 && <span className="text-muted-foreground">{day.format(current)}</span>}<span>{at(0)}</span>
    </div>
    {size!==0 && <div className="my-1 grid gap-px text-center text-[10px] leading-[17px]"
      style={{gridTemplateColumns:'74px repeat('+size+',minmax(0,1fr))'}}>
      <span className="text-left text-muted-foreground">价格 / 强度</span>
      {offsets.map(d=><span key={d} className={d ? 'text-muted-foreground' : 'font-semibold'}>
        {bars[index+d] ? (interval==='1d'?day:clock).format(bars[index+d].time*1000) : '—'}
      </span>)}
      {offsets.map(offset=><div key={offset} className="contents">
        <span className={cn('text-left',offset!==0 && 'text-muted-foreground')}>{at(-offset)}</span>
        {offsets.map(d=>{
          const value = heat.columns[index+d]?.[row-offset];
          return <span key={d} style={{background:value ? frame.palette.colors[value] : undefined}}
            className={cn('rounded-[2px]', value && value>=85 && 'dark:text-background', !d && !offset && 'font-semibold ring-1 ring-inset ring-foreground')}>
            {value || null}
          </span>;
        })}
      </div>)}
    </div>}
    <div className="mt-1 flex justify-between">
      <span>相对强度 {score == null ? '—' : score+'/100'}</span>
      <span className="text-muted-foreground">{size ? '非清算金额' : (interval==='1d'?day:clock).format(current)}</span>
    </div>
  </>;
});

function Readout({ frame, cursor, symbol, interval }: {
  frame:LayerFrame; cursor:Cursor; symbol:string; interval:BinanceChartInterval;
}) {
  const { x,y,width,height,time,price,hit } = cursor;
  const { bars,heat } = frame;
  const index = bars.findIndex(bar => bar.time === time);
  if (index < 0 || (!hit && !heat)) return null;
  const row = heat ? Math.round(price / heat.step) - heat.first : -1;

  if (!hit && !heat?.columns[index]?.[row]) return null;

  // Pick a smaller matrix when both horizontal sides are too narrow.
  // Avoid covering the pointer even when two or four charts share the screen.
  const roomX = Math.max(x,width-x)-18;
  const roomY = Math.max(y,height-y)-18;
  const size = hit ? 0 : height>=182 && roomX>=274 ? 5
    : height>=146 && (roomX>=202 || (width>=210 && roomY>=138)) ? 3 : 0;
  const w = size===5 ? 274 : size===3 ? 202 : 178;
  const h = size===5 ? 174 : size===3 ? 138 : 60;
  if (width<w+8 || height<h+8 || (roomX<w && roomY<h)) return null;
  const beside = roomX>=w;
  const left = beside ? (x+w+18<=width ? x+14 : x-w-14)
    : Math.min(width-w-4,Math.max(4,x-w/2));
  const top = beside ? Math.max(4,Math.min(height-h-4,y-h/2))
    : (y+h+18<=height ? y+14 : y-h-14);
  return <div role="tooltip" className="pointer-events-none absolute top-0 left-0 z-[7] rounded-lg border border-border bg-popover/95 p-2 text-[11px] text-popover-foreground shadow-lg font-tabular"
    style={{ transform:'translate3d('+Math.round(left)+'px,'+Math.round(top)+'px,0)', width:w }}>
    {hit ? <>
      <div className="flex justify-between"><b>{hit.label}</b>{quotePrice(symbol,hit.center)}</div>
      <div className="mt-1 flex justify-between">
        {hit.bucket ? <>
          <span className="text-buy">买 {amount.format(hit.bucket.buy)}</span>
          <span className="text-sell">卖 {amount.format(hit.bucket.sell)}</span>
          <span>{symbol.replace('USDT','')}</span>
        </> : <span>估算 {amount.format(hit.quantity ?? 0)} {symbol.replace('USDT','')}</span>}
      </div>
    </> : <Matrix frame={frame} symbol={symbol} interval={interval} index={index} row={row} size={size}/>}
  </div>;
}

export function HeatLayer({chart,series,bars,enabled,symbol,interval,replay}: Props) {
  const tokens = useThemeStore(state=>state.tokens);
  const palette = useMemo(()=>heatPalette(),[tokens]);
  const heatOn = enabled.includes('heat'), profile = enabled.includes('vpvr');
  const depthOn = enabled.includes('depth'), footprintOn = enabled.includes('footprint');
  const depth = useSamples(symbol,interval,'depth',depthOn && !replay);
  const footprint = useSamples(symbol,interval,'footprint',footprintOn && !replay);
  const heat = useMemo(()=>heatOn ? liquidationHeat(bars) : undefined,[heatOn,bars]);
  const step = (bars[0]?.open ?? 0)*0.0001;
  const book = useMemo(()=>bucketSamples(depth.data,step,interval),[depth,step,interval]);
  const prints = useMemo(()=>bucketSamples(footprint.data,step,interval),[footprint,step,interval]);
  const frame = useMemo((): LayerFrame=>{
    const notes: string[] = [];
    if (heatOn && !heat && bars.length) notes.push('当前区间无估算热区');
    if (replay && (depthOn || footprintOn)) notes.push('回放隐藏会话盘口与足迹');
    if (!replay) {
      if (depthOn && (depth.stale || !book.size)) notes.push(depth.stale ? '盘口采样中断' : '等待盘口采样');
      if (footprintOn && (footprint.stale || !prints.size)) notes.push(footprint.stale ? '成交采样中断' : '等待成交采样');
    }
    return { bars,heat,palette,profile,book,prints,step,notes, coin:symbol.replace('USDT','') };
  }, [heatOn,heat,bars,palette,profile,book,prints,step,replay,depthOn,footprintOn,depth,footprint,symbol]);
  const latest = useRef(frame);
  const redraw = useRef<() => void>(undefined);
  const [cursor,set] = useState<Cursor>();

  useLayoutEffect(()=>{
    const pane = chart.panes()[0];
    let hits: HitBox[] = [];
    const primitive: IPanePrimitive = {
      attached({ requestUpdate }) { redraw.current = requestUpdate; },
      paneViews: () => [{
        zOrder: () => 'bottom',
        renderer: () => ({
          draw(target) {
            target.useMediaCoordinateSpace(({context,mediaSize})=>{
              hits = paintFrame(context,mediaSize.width,mediaSize.height,chart,series,latest.current);
              // Re-sample after scale, replay and data updates without waiting for mouse input.
              schedule();
            });
          },
        }),
      }],
    };
    let raf = 0, muted = false, dragging = false;
    let point: { x:number; y:number } | undefined;
    function hide() {
      cancelAnimationFrame(raf);
      raf = 0;
      set(undefined);
    }
    function clear() { point = undefined; hide(); }
    function sample() {
      raf = 0;
      if (!point || muted || dragging) return;
      const { x,y } = point;
      const timeScale = chart.timeScale();
      const width = timeScale.width(), height = pane.getHeight();
      const time = timeScale.coordinateToTime(x);
      const price = series.coordinateToPrice(y);
      if (typeof time !== 'number' || price==null || x<0 || x>width || y<0 || y>height) {
        hide();
        return;
      }
      let hit: HitBox | undefined;
      for (let i=hits.length-1; i>=0; i--) {
        const h = hits[i];
        if (x>=h.left && x<=h.right && Math.abs(y-h.y)<=Math.max(3,h.radius)) {
          hit = h;
          break;
        }
      }
      set({ x,y,time,price,hit,width,height });
    }
    function schedule() {
      if (point && !muted && !dragging && !raf) raf = requestAnimationFrame(sample);
    }
    function down(e:KeyboardEvent) { if (e.key==='Shift') { muted=true; hide(); } }
    function up(e:KeyboardEvent) { if (e.key==='Shift') { muted=e.shiftKey; schedule(); } }
    function startDrag() { dragging=true; clear(); }
    function endDrag() { dragging=false; }
    function blur() { dragging=false; muted=false; clear(); }
    function move(event:MouseEventParams) {
      // Ignore linked and programmatic crosshairs. Resolve both dimensions
      // from the same latest pointer sample once per animation frame.
      if (!event.sourceEvent) return;
      if (!event.point || event.paneIndex!==0 || dragging) { clear(); return; }
      point = event.point;
      muted = event.sourceEvent.shiftKey;
      if (muted) hide();
      else schedule();
    }
    pane.attachPrimitive(primitive);
    const host = chart.chartElement();
    host.addEventListener('pointerleave',clear);
    host.addEventListener('pointerdown',startDrag,true);
    window.addEventListener('pointerup',endDrag);
    window.addEventListener('pointercancel',endDrag);
    window.addEventListener('keydown',down);
    window.addEventListener('keyup',up);
    window.addEventListener('blur',blur);
    chart.subscribeCrosshairMove(move);
    return ()=>{
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown',down);
      window.removeEventListener('keyup',up);
      window.removeEventListener('blur',blur);
      host.removeEventListener('pointerleave',clear);
      host.removeEventListener('pointerdown',startDrag,true);
      window.removeEventListener('pointerup',endDrag);
      window.removeEventListener('pointercancel',endDrag);
      chart.unsubscribeCrosshairMove(move);
      redraw.current = undefined;
      pane.detachPrimitive(primitive);
    };
  },[chart,series]);
  useLayoutEffect(()=>{ latest.current=frame; redraw.current?.(); },[frame]);
  useLayoutEffect(()=>set(undefined),[symbol,interval,replay,heatOn,profile,depthOn,footprintOn]);
  return <>
    {cursor && <Readout cursor={cursor} symbol={symbol} interval={interval} frame={frame}/>}
    {depthOn && !replay && <DepthTimeline key={symbol} symbol={symbol} books={depth.history} stale={depth.stale}/>}
  </>;
}
