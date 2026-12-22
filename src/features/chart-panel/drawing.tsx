import {
  useEffect, useId, useLayoutEffect, useReducer, useRef, useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type { IChartApi, ISeriesApi, Logical, UTCTimestamp } from 'lightweight-charts';
import { Check, Eye, EyeOff, Lock, Minus, Pencil, Trash2, Unlock, X } from 'lucide-react';
import { DrawingIcon } from './drawingIcons';
import type { CandleBar } from '@/shared/binance/types';
import type { BinanceChartInterval } from '@/shared/binance/publicRest';
import { cn } from '@/shared/lib/cn';
import {
  anchorsNeeded, changeJournal, decodeDrawings, ensurePositionAnchors, generateDrawings, hues, mergeDrawings, snapPrice,
  toolNames, type Anchor, type Drawing, type DrawingCommand, type Hue, type Shape,
} from './drawingModel';
import { DrawingGlyph, ink, type XY } from './drawingGlyph';
import { placeDrawingLabels, type LabelBand } from './priceLabelLayout';

export type { DrawingCommand } from './drawingModel';

interface Props {
  chart: IChartApi;
  series: ISeriesApi<'Candlestick'>;
  positionLabelBands?: (height: number, width: number) => (LabelBand & { right: number })[];
  workspace: string;
  symbol: string;
  interval: BinanceChartInterval;
  bars: readonly CandleBar[];
  replay?: boolean;
  command?: DrawingCommand | null;
  onHandled?: (id:number)=>void;
}
const durations = {'1m':60,'5m':300,'15m':900,'1h':3600,'4h':14400,'1d':86400};
const tools: Shape[] = [
  'segment', 'horizontal', 'channel',
  'longPos', 'shortPos', 'avwap', 'zone',
  'fib', 'fibExt', 'rangeStats',
  'box', 'text', 'brush',
];
const toolButton = 'grid size-[30px] shrink-0 cursor-pointer place-items-center rounded-[7px] text-foreground/80 transition-colors duration-100 enabled:hover:bg-secondary enabled:hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-default disabled:opacity-30';
const activeTool = 'bg-ai/15 text-ai ring-1 ring-inset ring-ai/20 enabled:hover:bg-ai/20 enabled:hover:text-ai';
const hueNames: Record<Hue,string> = { ai:'主题色', buy:'上涨色', sell:'下跌色', warning:'警示色', foreground:'文字色' };
const button = 'grid size-7 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground disabled:cursor-default disabled:opacity-30';
const selectedButton = 'bg-ai/15 text-ai hover:text-ai';
const newId = () => crypto.randomUUID?.() ?? Date.now()+'-'+Math.random();

function distToSegment(p: XY, a: XY, b: XY) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function hitTestDrawing(
  item: Drawing,
  points: XY[],
  p: XY,
  width: number,
  seconds: number,
  project: (a: Anchor) => XY,
): boolean {
  const tol = 9;
  const [a, b = a, c] = points;
  if (!a) return false;
  switch (item.shape) {
    case 'horizontal':
      return Math.abs(p.y - a.y) <= tol;
    case 'vertical':
      return Math.abs(p.x - a.x) <= tol;
    case 'text':
      return p.x >= a.x - 8 && p.x <= a.x + 120 && Math.abs(p.y - a.y) <= 14;
    case 'avwap':
      return Math.hypot(p.x - a.x, p.y - a.y) <= 14 || (p.x >= a.x - 6 && Math.abs(p.y - a.y) <= 16);
    case 'zone': {
      const left = Math.min(a.x, b.x);
      const top = Math.min(a.y, b.y);
      const bottom = Math.max(a.y, b.y);
      return p.x >= left - tol && p.x <= width && p.y >= top - tol && p.y <= bottom + tol;
    }
    case 'longPos':
    case 'shortPos': {
      const full = ensurePositionAnchors(item.shape, item.anchors, seconds);
      if (full.length < 3) return false;
      const [ep, tp, sl] = full.map(project);
      const left = Math.min(ep.x, tp.x);
      const right = Math.max(left + 68, Math.max(ep.x, tp.x));
      const top = Math.min(ep.y, tp.y, sl.y);
      const bottom = Math.max(ep.y, tp.y, sl.y);
      return p.x >= left - tol && p.x <= right + tol && p.y >= top - tol && p.y <= bottom + tol;
    }
    case 'box':
    case 'measure':
    case 'rangeStats': {
      const left = Math.min(a.x, b.x);
      const right = Math.max(a.x, b.x);
      const top = Math.min(a.y, b.y);
      const bottom = Math.max(a.y, b.y);
      return p.x >= left - tol && p.x <= right + tol && p.y >= top - tol && p.y <= bottom + tol;
    }
    case 'fib': {
      const left = Math.min(a.x, b.x);
      const right = Math.max(a.x, b.x);
      const top = Math.min(a.y, b.y);
      const bottom = Math.max(a.y, b.y);
      return p.x >= left - tol && p.x <= right + tol && p.y >= top - tol && p.y <= bottom + tol;
    }
    case 'fibExt': {
      if (distToSegment(p, a, b) <= tol) return true;
      if (c && distToSegment(p, b, c) <= tol) return true;
      if (c && item.anchors[2]) {
        const swing = item.anchors[1].price - item.anchors[0].price;
        return [0, 0.618, 1, 1.272, 1.618, 2.618].some((lvl) => {
          const y = project({ time: item.anchors[2].time, price: item.anchors[2].price + swing * lvl }).y;
          return p.x >= c.x - tol && Math.abs(p.y - y) <= tol;
        });
      }
      return false;
    }
    case 'channel': {
      if (distToSegment(p, a, b) <= tol) return true;
      if (c) {
        const offset = { x: c.x + (b.x - a.x), y: c.y + (b.y - a.y) };
        if (distToSegment(p, c, offset) <= tol) return true;
      }
      return false;
    }
    case 'brush':
      for (let i = 1; i < points.length; i++) {
        if (distToSegment(p, points[i - 1], points[i]) <= tol) return true;
      }
      return false;
    default:
      return distToSegment(p, a, b) <= tol;
  }
}
interface Gesture {
  item: Drawing;
  start: Anchor;
  point: XY;
  handle?: number;
  dragged: boolean;
  create: boolean;
}

function useViewport(chart:IChartApi, series: Props['series']) {
  const [size,setSize] = useState(() => chart.paneSize(0));
  useLayoutEffect(() => {
    let key = '';
    const pane = chart.panes()[0];
    const scale = chart.timeScale();
    const observe = {
      updateAllViews() {
        const next = chart.paneSize(0);
        const range = scale.getVisibleLogicalRange();
        const signature = [next.width,next.height,range?.from,range?.to,
          series.coordinateToPrice(0),series.coordinateToPrice(next.height)].join('/');
        if (signature === key) return;
        key = signature;
        setSize({ ...next });
      },
    };
    pane.attachPrimitive(observe);
    observe.updateAllViews();
    return () => pane.detachPrimitive(observe);
  }, [chart,series]);
  return size;
}

export function DrawingTools(props: Props) {
  const scope = ['chart-drawings-v1',props.workspace,props.symbol,props.interval,props.replay?'replay':'live'].join('/');
  return <DrawingSession key={scope} {...props} scope={scope}/>;
}

function DrawingSession({ chart, series, symbol, interval, bars, scope, replay, command, onHandled, positionLabelBands }: Props & {scope:string}) {
  const seconds = durations[interval];
  const {width,height} = useViewport(chart,series);
  const [journal,dispatch] = useReducer(changeJournal,scope,key => ({
    past:[], present:replay?[]:decodeDrawings(localStorage.getItem(key)), future:[],
  }));
  const {present:items} = journal;
  const [tool,pick] = useState<Shape>();
  const [tip,showTip] = useState<{top:number;label:string}>();
  function showToolName(target: EventTarget) {
    if (!(target instanceof Element)) return;
    const item = target.closest('button');
    const rail = panel.current;
    const label = item?.getAttribute('aria-label');
    if (!item || !rail || !label) { showTip(undefined); return; }
    const rect = item.getBoundingClientRect();
    const top = rect.top + rect.height/2 - rail.getBoundingClientRect().top;
    showTip({top,label});
  }
  const [draft,preview] = useState<Drawing>();
  const [chosen,select] = useState<string>();
  const selected = items.find(item=>item.id===chosen);
  const [manager,open] = useState(false);
  const [magnet,snap] = useState(false);
  const [hidden,hide] = useState(false);
  const [color,setColor] = useState<Hue>('ai');
  const [editing,edit] = useState<Drawing>();
  const [notice,notify] = useState('');
  const anchors = useRef<Anchor[]>([]);
  const gesture = useRef<Gesture | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const handled = useRef<number | null>(null);
  const scale = chart.timeScale();
  const latest = bars.at(-1);

  useEffect(() => {
    if (replay) return;
    try {
      if (items.length) localStorage.setItem(scope,JSON.stringify(items));
      else localStorage.removeItem(scope);
    } catch { notify('本地空间不足，绘图仅在当前视图有效'); }
  }, [scope,items,replay]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(()=>notify(''),2600);
    return () => clearTimeout(timer);
  }, [notice]);

  function reset(next?: Shape) {
    anchors.current = [];
    gesture.current = null;
    edit(undefined); preview(undefined); pick(next); select(undefined);
    if (next) { hide(false); open(false); }
  }
  function apply(action:DrawingCommand) {
    reset();
    if (action.action==='objects') { open(true); return; }
    if (action.action==='undo') { dispatch('undo'); return; }
    if (action.action==='clear' || action.action==='clearAuto') {
      dispatch(list=>list.filter(d=>d.locked || (action.action==='clearAuto' && !d.auto)));
      notify(action.action==='clear' ? '已清空所有未锁定绘图（可撤销）' : '已清理自动绘图');
      return;
    }
    const actionList = action.actions?.length ? action.actions : [action.action];
    const additions = actionList.flatMap((act, idx) =>
      generateDrawings({ ...action, id: action.id + idx, action: act }, bars),
    );
    if (!additions.length) { notify('暂无可用锚点，请检查行情区间或价位'); return; }
    hide(false);
    dispatch(list=>mergeDrawings(list,replay ? additions.map(d=>({...d,through:latest?.time})) : additions));
    notify('已绘制 '+additions.map(d=>d.title ?? toolNames[d.shape]).join('、'));
  }
  useEffect(() => {
    if (!command || handled.current===command.id) return;
    handled.current = command.id;
    apply(command);
    onHandled?.(command.id);
  }, [command,bars,onHandled]);

  function update(id:string, changes: Partial<Drawing>) {
    dispatch(list=>list.map(item=>item.id===id?{...item,...changes}:item));
  }
  function remove(id:string) {
    dispatch(list=>list.filter(item=>item.id!==id || item.locked));
    if (chosen===id) reset();
  }
  function commit(item:Drawing) {
    dispatch(list=>list.some(prev=>prev.id===item.id)
      ? list.map(prev=>prev.id===item.id?item:prev) : [...list,item]);
    reset(); select(item.id);
  }

  useEffect(()=>{
    if (!manager && !tool && !editing && !chosen) return;
    function key(e: KeyboardEvent) {
      if (e.key==='Escape') { reset(); open(false); return; }
      if (editing || (e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.matches('input,select,textarea')))) return;
      if (chosen && (e.key==='Delete' || e.key==='Backspace')) {
        e.preventDefault(); remove(chosen);
      }
    }
    function outside(e: PointerEvent) {
      if (panel.current?.contains(e.target as Node)) return;
      reset(); open(false);
    }
    document.addEventListener('keydown',key);
    document.addEventListener('pointerdown',outside,true);
    return () => {
      document.removeEventListener('keydown',key);
      document.removeEventListener('pointerdown',outside,true);
    };
  },[tool,manager,editing,chosen]);

  function project(p: Anchor): XY {
    const x = scale.timeToCoordinate(p.time as UTCTimestamp) ??
      (latest && scale.logicalToCoordinate((bars.length-1+(p.time-latest.time)/seconds) as Logical));
    return { x: x ?? 0, y: series.priceToCoordinate(p.price) ?? 0 };
  }
  function cursor(e:ReactPointerEvent<SVGSVGElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const x = e.clientX-box.left, y = e.clientY-box.top;
    const logical = scale.coordinateToLogical(x), price = series.coordinateToPrice(y);
    if (logical==null || price==null || !latest) return;
    const index = Math.round(logical);
    const bar = bars[index];
    const time = bar?.time ?? latest.time + (index-bars.length+1)*seconds;
    return { xy:{x,y}, anchor:{ time,price:magnet && bar?snapPrice(bar,price):price } };
  }
  // 未选中线条时 SVG 全透传给底层 K 线图；轻点（位移 < 4px）命中某条线时再选中它
  useEffect(() => {
    if (tool || hidden || !items.length) return;
    let down: { x: number; y: number; local: XY } | null = null;
    function onDown(e: PointerEvent) {
      if (e.button !== 0 || !e.isPrimary) return;
      const svg = svgRef.current;
      if (!svg) return;
      const target = e.target as Element | null;
      if (target?.closest('[role="toolbar"], [role="dialog"], [aria-label="编辑绘图"], [data-drawing]')) return;
      const rect = svg.getBoundingClientRect();
      if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) return;
      down = { x: e.clientX, y: e.clientY, local: { x: e.clientX - rect.left, y: e.clientY - rect.top } };
    }
    function onUp(e: PointerEvent) {
      if (!down) return;
      const d = down;
      down = null;
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) >= 4) return;
      // 从上往下（后画优先）找命中的未锁定图形
      for (let i = items.length - 1; i >= 0; i--) {
        const item = items[i];
        if (item.hidden || item.locked) continue;
        const pts = item.anchors.map(project);
        if (hitTestDrawing(item, pts, d.local, width, seconds, project)) {
          select(item.id);
          return;
        }
      }
    }
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('pointerup', onUp, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('pointerup', onUp, true);
    };
  }, [tool, hidden, items, width, seconds]);

  function pointerDown(e:ReactPointerEvent<SVGSVGElement>) {
    if (e.button!==0 || !e.isPrimary) return;
    const pos = cursor(e);
    if (!pos) return;
    const target = e.target as Element;
    const id = target.closest('[data-drawing]')?.getAttribute('data-drawing');
    const existing = tool ? undefined : items.find(item=>item.id===id && !item.locked);
    const handle = target.getAttribute('data-handle');
    if (!existing && !tool) return;
    e.preventDefault(); e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const item:Drawing = existing ?? {
      id:newId(), shape:tool!, hue: tool==='longPos' ? 'buy' : tool==='shortPos' ? 'sell' : color,
      anchors: [...anchors.current,pos.anchor],
    };
    gesture.current = {
      start:pos.anchor, point:pos.xy, item, dragged:false, create:!existing,
      handle:handle===null?undefined:Number(handle),
    };
    select(existing?.id);
    preview(item);
  }
  function moved(g:Gesture, p:Anchor) {
    if (g.create) {
      if (g.item.shape==='brush') return {...g.item,anchors:[...g.item.anchors,p]};
      return { ...g.item,anchors:anchors.current.length?[...anchors.current,p]:[g.start,p] };
    }
    const next = g.item.anchors.map((a,i)=> g.handle!=null ? i===g.handle?p:a :
      {time:a.time+(p.time-g.start.time),price:a.price+(p.price-g.start.price)});
    return {...g.item,anchors:next};
  }
  function pointerMove(e:ReactPointerEvent<SVGSVGElement>) {
    const g = gesture.current;
    if (!g && (!tool || tool==='brush')) return;
    const pos = cursor(e);
    if (!pos) return;
    if (!g) {
      preview({ id:'preview',shape:tool!,anchors:[...anchors.current,pos.anchor],hue:color });
      return;
    }
    if (!g.dragged && Math.hypot(pos.xy.x-g.point.x,pos.xy.y-g.point.y)<3) return;
    g.dragged = true;
    const next = moved(g,pos.anchor);
    if (g.create && g.item.shape==='brush') g.item = next;
    preview(next);
  }
  function pointerUp(e:ReactPointerEvent<SVGSVGElement>) {
    const g = gesture.current;
    gesture.current = null;
    const pos = cursor(e);
    if (!g || !pos) { preview(undefined); return; }
    const item = g.dragged?moved(g,pos.anchor):g.item;
    if (!g.create) {
      if (g.dragged) commit(item);
      else preview(undefined);
      return;
    }
    if (item.shape==='text') {
      reset(); edit(item); return;
    }
    if (item.shape==='brush' && !g.dragged) { preview(undefined); return; }
    const count = anchorsNeeded(item.shape);
    if (item.anchors.length < count) {
      anchors.current = item.anchors;
      preview(item);
      return;
    }
    const finalAnchors =
      item.shape === 'longPos' || item.shape === 'shortPos'
        ? ensurePositionAnchors(item.shape, item.anchors)
        : item.shape === 'brush'
          ? item.anchors
          : item.anchors.slice(0, count);
    commit({ ...item, anchors: finalAnchors });
  }
  const helper = tool ? toolNames[tool]+' · '+(tool==='brush'?'按住拖动':anchorsNeeded(tool)===1?'点击放置':
    (anchors.current.length ? '点击下一个锚点':'点击起点或拖动'))+' · Esc 取消' : notice;
  const visibleItems = hidden || !latest ? [] : items.filter(item =>
    !item.hidden && draft?.id!==item.id && (!replay || !item.through || item.through<=latest.time));
  if (draft) visibleItems.push(draft);
  const [rrHint, setRrHint] = useState<{ ratio: string; y: number }>();
  const showRatios = !tool && !draft && visibleItems.some(item =>
    item.shape === 'longPos' || item.shape === 'shortPos');
  useEffect(() => {
    const svg = svgRef.current;
    const chartArea = panel.current?.parentElement;
    if (!showRatios || !svg || !chartArea) return;
    // 在图表容器上观察指针，保持未选中的 SVG 标签透传拖动和滚轮事件。
    const clear = () => setRrHint(undefined);
    const hover = (event: PointerEvent) => {
      if (event.buttons || event.pointerType === 'touch') return clear();
      for (const label of svg.querySelectorAll<SVGGElement>('[data-rr]')) {
        const rect = label.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right ||
            event.clientY < rect.top || event.clientY > rect.bottom) continue;
        const ratio = label.dataset.rr!;
        const y = rect.top - svg.getBoundingClientRect().top;
        setRrHint(prev => prev?.ratio === ratio && prev.y === y ? prev : { ratio, y });
        return;
      }
      clear();
    };
    chartArea.addEventListener('pointermove', hover, true);
    chartArea.addEventListener('pointerleave', clear);
    chartArea.addEventListener('pointerdown', clear, true);
    chartArea.addEventListener('wheel', clear, true);
    return () => {
      chartArea.removeEventListener('pointermove', hover, true);
      chartArea.removeEventListener('pointerleave', clear);
      chartArea.removeEventListener('pointerdown', clear, true);
      chartArea.removeEventListener('wheel', clear, true);
      clear();
    };
  }, [showRatios]);
  const labelClipId = useId();
  const horizontalItems = visibleItems.flatMap(item => {
    if (item.shape !== 'horizontal') return [];
    const y = series.priceToCoordinate(item.anchors[0].price);
    return y === null ? [] : [{ id: item.id, y }];
  });
  const positionBands = horizontalItems.length ? positionLabelBands?.(height, width) ?? [] : [];
  const labelCenters = placeDrawingLabels(horizontalItems, height, positionBands);
  const lineClip = positionBands.length ? `url(#${labelClipId})` : undefined;
  return <div ref={panel} className="pointer-events-none absolute inset-0 text-xs">
    <svg ref={svgRef} width={width} height={height} className={cn('absolute top-0 left-0 z-10 overflow-hidden',
      tool && 'pointer-events-auto touch-none cursor-crosshair')}
      aria-label="主图绘图层" onPointerDown={pointerDown} onPointerMove={pointerMove}
      onPointerUp={pointerUp} onPointerLeave={()=>{if(!gesture.current) preview(undefined);}} onPointerCancel={()=>reset()} onContextMenu={e=>{e.preventDefault(); reset();}}>
      {lineClip && <defs>
        <clipPath id={labelClipId}>
          <path clipRule="evenodd" d={`M0 0 H${width} V${height} H0 Z ` + positionBands.map(
            ({ top, bottom, right }) => `M0 ${top} H${right} V${bottom} H0 Z`,
          ).join(' ')} />
        </clipPath>
      </defs>}
      {visibleItems.map(item=><DrawingGlyph key={item.id} item={item}
        selected={chosen===item.id || item===draft} symbol={symbol} seconds={seconds}
        interactive={!tool && item!==draft} width={width} height={height}
        bars={bars} project={project} points={item.anchors.map(project)}
        horizontalLabelY={labelCenters.get(item.id)} horizontalLineClip={lineClip}/>)}
    </svg>
    {showRatios && rrHint && <div role="status"
      className={cn('font-tabular pointer-events-none absolute left-1/2 z-30 w-max max-w-full -translate-x-1/2 rounded-md border border-border bg-popover px-3 py-2 text-foreground shadow-lg',
        rrHint.y >= 72 && '-translate-y-full')}
      style={{ top: rrHint.y >= 72 ? rrHint.y - 6 : rrHint.y + 26 }}>
      {rrHint.ratio === '—' ? '止损价与入场价相同，无法计算盈亏比' : (
        <>盈亏比 R:R · 每承担 1 元风险，达到止盈价可赚约 <strong className="text-buy">{rrHint.ratio}</strong> 元（未计手续费）</>
      )}
    </div>}
    <div role="toolbar" aria-label="绘图工具" aria-orientation="vertical"
      onPointerOver={e=>{if(e.pointerType!=='touch') showToolName(e.target);}}
      onFocus={e=>{if(e.target.matches(':focus-visible')) showToolName(e.target);}}
      onScroll={()=>showTip(undefined)} onBlur={()=>showTip(undefined)}
      onPointerLeave={()=>showTip(undefined)} onPointerDown={()=>showTip(undefined)}
      className="pointer-events-auto absolute inset-y-0 -left-9 z-20 flex w-9 scroll-pb-28 flex-col items-center gap-px overflow-y-auto overscroll-contain border-r border-border/70 bg-card py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      <button aria-label="选择与移动" aria-keyshortcuts="Escape" aria-pressed={!tool}
        onClick={()=>reset()} className={cn(toolButton,!tool && activeTool)}><DrawingIcon name="select"/></button>
      <button aria-label="自动绘制支撑和压力" className={cn(toolButton,'text-ai')}
        onClick={()=>apply({id:Date.now(),action:'levels'})}><DrawingIcon name="levels"/></button>
      <div className="my-1 h-px w-5 shrink-0 bg-border"/>
      {tools.map(name=><button key={name} className={cn(toolButton,tool===name && activeTool)}
        aria-label={toolNames[name]} aria-pressed={tool===name}
        onClick={()=>reset(tool===name?undefined:name)}>
        <DrawingIcon name={name}/>
      </button>)}
      <div className="my-1 h-px w-5 shrink-0 bg-border"/>
      <button onClick={()=>snap(!magnet)} aria-pressed={magnet} aria-label="吸附开高低收"
        className={cn(toolButton,magnet && activeTool)}><DrawingIcon name="magnet"/></button>
      <button onClick={()=>{reset();hide(!hidden);}} aria-label={hidden?'显示所有绘图':'隐藏所有绘图'}
        aria-pressed={hidden} className={cn(toolButton,hidden && activeTool)}><DrawingIcon name={hidden?'hidden':'visible'}/></button>
      <button onClick={()=>apply({id:Date.now(),action:'clear'})} disabled={!items.some(d=>!d.locked)}
        aria-label="清空所有绘图" className={cn(toolButton,'enabled:hover:text-sell')}>
        <Trash2 size={16} strokeWidth={1.7}/>
      </button>
      <div className="sticky bottom-0 mt-auto flex w-full shrink-0 flex-col items-center gap-px border-t border-border bg-card pt-1">
        <button onClick={()=>{reset();dispatch('undo');}} disabled={!journal.past.length} className={toolButton} aria-label="撤销绘图"><DrawingIcon name="undo"/></button>
        <button onClick={()=>{reset();dispatch('redo');}} disabled={!journal.future.length} className={toolButton} aria-label="重做绘图"><DrawingIcon name="redo"/></button>
        <button className={cn(toolButton,manager && activeTool)} onClick={()=>{reset();open(!manager);}}
          aria-label="绘图对象" aria-expanded={manager}><DrawingIcon name="layers"/></button>
      </div>
    </div>
    {tip && <span role="tooltip" style={{top:tip.top}}
      className="absolute left-1.5 z-30 -translate-y-1/2 whitespace-nowrap rounded-md border border-border bg-popover px-2.5 py-1.5 font-medium text-foreground shadow-md">
      {tip.label}
    </span>}
    {helper && !editing && <span role="status" className="absolute bottom-8 left-1/2 z-20 max-w-full -translate-x-1/2 truncate rounded-md border border-border bg-popover px-3 py-1.5 text-foreground shadow-sm">{helper}</span>}
    {editing && <form className="pointer-events-auto absolute top-1/2 left-1/2 z-30 flex w-60 max-w-full -translate-x-1/2 -translate-y-1/2 items-center gap-1 rounded-lg border border-border bg-popover p-2 shadow-lg"
      onSubmit={e=>{
        e.preventDefault();
        const title = String(new FormData(e.currentTarget).get('title') ?? '').trim();
        if (title) commit({...editing,title});
      }}>
      <input className="min-w-0 flex-1 rounded border border-border bg-muted p-2" autoFocus name="title"
        maxLength={26} placeholder="输入标注" aria-label="标注文字" defaultValue={editing.title}/>
      <button aria-label="保存标注" className={button}><Check size={15}/></button>
      <button type="button" aria-label="取消标注" onClick={()=>reset()} className={button}><X size={15}/></button>
    </form>}
    {selected && !editing && !selected.locked && <div aria-label="编辑绘图"
      className="pointer-events-auto absolute bottom-8 left-2 z-30 flex max-w-[calc(100%-16px)] flex-wrap items-center rounded-lg border border-border bg-popover p-1 shadow-lg">
      {hues.map(hue=><button key={hue} title={hueNames[hue]} aria-label={hueNames[hue]}
        className={button} onClick={()=>{setColor(hue);update(selected.id,{hue});}}>
        <span className={cn('size-3 rounded-full bg-current',ink[hue],hue===selected.hue && 'ring-1 ring-current ring-offset-2 ring-offset-popover')}/>
      </button>)}
      {selected.shape==='text' ? <button className={button} title="修改标注" onClick={()=>edit(selected)}><Pencil size={14}/></button> : <>
        <button className={cn(button,selected.dashed && selectedButton)} title="虚线"
          onClick={()=>update(selected.id,{dashed:!selected.dashed})}>┄</button>
        <button className={cn(button,selected.thick && selectedButton)} title="加粗"
          onClick={()=>update(selected.id,{thick:!selected.thick})}><Minus size={14} strokeWidth={4}/></button>
      </>}
      <button title="删除绘图" aria-label="删除绘图" className={cn(button,'hover:text-sell')} onClick={()=>remove(selected.id)}><Trash2 size={14}/></button>
      <button title="完成" aria-label="完成编辑" className={button} onClick={()=>reset()}><Check size={14}/></button>
    </div>}
    {manager && <section role="dialog" aria-label="绘图对象" className="pointer-events-auto absolute top-2 left-2 z-20 flex max-h-[max(110px,calc(100%-104px))] w-[286px] max-w-[calc(100%-16px)] flex-col rounded-xl border border-border bg-popover shadow-xl">
      <header className="flex items-center justify-between border-b border-border p-2 pl-3">
        <strong>绘图对象 · {items.length}</strong>
        <button aria-label="关闭绘图对象" className={button} onClick={()=>open(false)}><X size={14}/></button>
      </header>
      <div className="min-h-0 overflow-auto p-1.5">
        {!items.length && <p className="p-3 text-muted-foreground">使用左侧工具在主图绘制图形</p>}
        {items.slice().reverse().map(item=>{
          const title = item.title ?? toolNames[item.shape];
          return <div key={item.id} className={cn('flex items-center rounded-md px-1 hover:bg-muted',item.id===chosen && 'bg-secondary')}>
            <button title={title} className="flex min-w-0 flex-1 items-center gap-2 px-1.5 py-2.5"
              onClick={()=>{reset();select(item.id);hide(false); if (item.hidden) update(item.id,{hidden:false});}}>
              <DrawingIcon name={item.shape} className={cn('size-4 shrink-0',ink[item.hue])}/><span className="truncate">{title}</span>
              {item.auto && <span className="shrink-0 text-[10px] text-ai">自动</span>}
            </button>
            <button title={item.hidden?'显示':'隐藏'} className={button} onClick={()=>update(item.id,{hidden:!item.hidden})}>{item.hidden?<EyeOff size={14}/>:<Eye size={14}/>}</button>
            <button title={item.locked?'解锁':'锁定'} className={button} onClick={()=>update(item.id,{locked:!item.locked})}>{item.locked?<Lock size={14}/>:<Unlock size={14}/>}</button>
            <button title="删除" disabled={item.locked} className={button} onClick={()=>remove(item.id)}><Trash2 size={14}/></button>
          </div>;
        })}
      </div>
      <footer className="flex justify-between border-t border-border px-3 py-2 text-muted-foreground">
        <span>{symbol} · {interval}</span>
        <button className="hover:text-sell" onClick={()=>apply({id:Date.now(),action:'clear'})}>清除未锁定项</button>
      </footer>
    </section>}
  </div>;
}
