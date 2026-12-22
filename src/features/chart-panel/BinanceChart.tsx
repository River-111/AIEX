import { PanelSkeleton } from '@/shared/ui/PanelSkeleton';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import { OpenPaneMenu } from './PaneContextMenu';
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AreaSeries,
  BarSeries,
  CandlestickSeries,
  ColorType,
  createChart,
  HistogramSeries,
  LineType,
  TickMarkType,
  type IChartApi,
  type ISeriesApi,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import { useMarketStore } from '@/shared/binance/marketStore';
import { subscribeChartCandles as subscribeCandles } from './chartCache';
import type { BinanceChartInterval } from '@/shared/binance/publicRest';
import type { CandleBar } from '@/shared/binance/types';
import { BTC_DISPLAY_DIGITS, cn } from '@/shared/lib/cn';
import type { ChartColors } from './useTradingViewChart';

import { usePaperStore } from '@/shared/paper-engine/paperStore';
import { useMarkSettings } from './markSettings';
import { positionPrimitive } from './positionLevels';
import type { LabelBand } from './priceLabelLayout';

export type ChartStyle = 'candles' | 'area' | 'line' | 'hollow' | 'bars' | 'step' | 'smooth';

export interface Surface {
  chart: IChartApi;
  series: ISeriesApi<'Candlestick'>;
  positionLabelBands?: (height: number, width: number) => (LabelBand & { right: number })[];
}
interface StudioSource {
  bars: readonly CandleBar[];
  replay: boolean;
  volume: boolean;
  overlay: (surface: Surface) => ReactNode;
}

const axisTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const axisDay = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit' });
const axisClock = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function getPricePrecision(symbol: string, lastClose?: number): number {
  if (symbol === 'BTCUSDT') return BTC_DISPLAY_DIGITS;
  if (symbol === 'ETHUSDT' || symbol === 'BNBUSDT' || symbol === 'SOLUSDT' || symbol === 'AVAXUSDT') {
    return 2;
  }
  if (symbol === 'LINKUSDT' || symbol === 'SUIUSDT' || symbol === 'UNIUSDT') return 3;
  if (symbol === 'XRPUSDT' || symbol === 'ADAUSDT' || symbol === 'DOGEUSDT') return 4;
  if (lastClose !== undefined && lastClose > 0) {
    if (lastClose >= 1000) return 1;
    if (lastClose >= 10) return 2;
    if (lastClose >= 1) return 3;
    return 4;
  }
  return 2;
}

export function BinanceChart({
  symbol, interval, chartStyle, active, colors, studio,
}: {
  symbol: string;
  interval: BinanceChartInterval;
  chartStyle: ChartStyle;
  active: boolean;
  colors: ChartColors;
  studio?: StudioSource;
}) {
  const managed = !!studio;
  const external = studio?.bars;
  const replay = !!studio?.replay;
  const volume = studio?.volume ?? true;
  const [surface, setSurface] = useState<Surface>();
  const colorsRef = useRef(colors);
  const currentBars = useRef<readonly CandleBar[]>([]);
  const hostRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const barRef = useRef<ISeriesApi<'Bar'> | null>(null);
  const areaRef = useRef<ISeriesApi<'Area'> | null>(null);
  const volumeRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const shown = useRef<{ symbol: string; interval: BinanceChartInterval } | null>(null);
  const [displayed, setDisplayed] = useState(shown.current);
  const [retryNonce, setRetryNonce] = useState(0);
  const [status, setStatus] = useState<'loading' | 'available' | 'stale' | 'unavailable'>('loading');

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const chart = createChart(host, {
      autoSize: true,
      ...(managed && { crosshair: { mode: 0 } }),
      layout: { attributionLogo: true },
      timeScale: {
        timeVisible: true,
        secondsVisible: false,
        tickMarkFormatter: (time: Time, type: TickMarkType) => {
          if (typeof time !== 'number') return null;
          return (type >= TickMarkType.Time ? axisClock : axisDay).format(time * 1000);
        },
      },
      localization: {
        timeFormatter: (time: Time) => typeof time === 'number' ? axisTime.format(time * 1000) : String(time),
      },
    });
    chartRef.current = chart;
    seriesRef.current = chart.addSeries(CandlestickSeries, {
      borderVisible: false,
    });
    barRef.current = chart.addSeries(BarSeries, { visible:false, thinBars:false });
    areaRef.current = chart.addSeries(AreaSeries, {
      lineType: LineType.Curved,
      lineWidth: 2,
      crosshairMarkerRadius: 4,
      visible: false,
      lastValueVisible: false,
      priceLineVisible: false,
    });
    volumeRef.current = chart.addSeries(HistogramSeries, { priceScaleId: '', priceFormat: { type: 'volume' } });
    volumeRef.current.priceScale().applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
    seriesRef.current.priceScale().applyOptions({ scaleMargins: { top: 0.06, bottom: 0.23 } });
    areaRef.current.priceScale().applyOptions({ scaleMargins: { top: 0.06, bottom: 0.23 } });
    if (managed) setSurface({ chart, series: seriesRef.current });
    return () => {
      // Let descendant drawings detach before Lightweight Charts tears down its panes.
      if (managed) queueMicrotask(() => chart.remove());
      else chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
      barRef.current = null;
      areaRef.current = null;
      volumeRef.current = null;
      shown.current = null;
    };
  }, [managed]);

  useLayoutEffect(() => {
    volumeRef.current?.applyOptions({ visible: volume, lastValueVisible: false, priceLineVisible: false });
    seriesRef.current?.priceScale().applyOptions({ scaleMargins: { top: managed ? 0.14 : 0.06, bottom: volume ? 0.23 : 0.08 } });
  }, [managed, volume]);

  useEffect(() => {
    const showBars = chartStyle === 'bars';
    barRef.current?.applyOptions({ visible: showBars, lastValueVisible: showBars, priceLineVisible: showBars });
    const showCandles = chartStyle === 'candles' || chartStyle === 'hollow';
    seriesRef.current?.applyOptions({
      visible: showCandles,
      lastValueVisible: showCandles,
      priceLineVisible: showCandles,
    });
    areaRef.current?.applyOptions({
      visible: !showCandles && !showBars,
      lastValueVisible: !showCandles && !showBars,
      priceLineVisible: !showCandles && !showBars,
    });
  }, [chartStyle]);

  useLayoutEffect(() => {
    colorsRef.current = colors;
    chartRef.current?.applyOptions({
      layout: {
        background: { type: ColorType.Solid, color: colors.background }, textColor: colors.text,
        panes: { enableResize: true, separatorColor: colors.border, separatorHoverColor: `${colors.text}24` },
      },
      grid: { vertLines: { color: managed ? colors.border+'48' : colors.border }, horzLines: { color: managed ? colors.border+'75' : colors.border } },
      rightPriceScale: { borderColor: colors.border },
      timeScale: { borderColor: colors.border },
    });
    seriesRef.current?.applyOptions({
      upColor: chartStyle==='hollow'?'transparent':colors.buy, wickUpColor: colors.buy,
      borderVisible:chartStyle==='hollow', borderUpColor:colors.buy, borderDownColor:colors.sell,
      downColor: colors.sell, wickDownColor: colors.sell,
    });
    areaRef.current?.applyOptions({
      lineColor: managed ? colors.ai : colors.buy, lineType: chartStyle === 'step' ? LineType.WithSteps : chartStyle === 'line' ? LineType.Simple : LineType.Curved,
      topColor: (managed ? colors.ai : colors.buy) + (chartStyle === 'area' ? '42' : '00'),
      bottomColor: `${colors.buy}00`,
    });
    barRef.current?.applyOptions({upColor:colors.buy,downColor:colors.sell});
    volumeRef.current?.setData(currentBars.current.map(bar => toVolume(bar, colorsRef.current)));
  }, [colors, chartStyle, managed]);

  const lines=useMarkSettings(s=>s.lines);
  const positions=usePaperStore(s=>s.positions);

  const positionSeries = chartStyle === 'bars' ? barRef.current
    : chartStyle === 'candles' || chartStyle === 'hollow' ? seriesRef.current : areaRef.current;
  const positionsOverlay = useMemo(() => {
    if (!positionSeries || replay || displayed?.symbol !== symbol || !Object.values(lines).some(Boolean)) return;
    const matching = positions.filter(pos => pos.symbol === symbol);
    if (matching.length) return positionPrimitive(matching, lines, colors, price => positionSeries.priceToCoordinate(price));
  }, [positions, lines, displayed?.symbol, symbol, colors, positionSeries, replay]);

  useLayoutEffect(() => {
    if (!positionsOverlay || !positionSeries) return;
    const series = positionSeries;
    const primitive = positionsOverlay;
    series.attachPrimitive(primitive);
    return () => {
      if (chartRef.current) series.detachPrimitive(primitive);
    };
  }, [positionsOverlay, positionSeries]);

  const openPaneMenu = useContext(OpenPaneMenu);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const menuRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!menu) return;
    menuRef.current?.focus({ preventScroll: true });
    function dismiss(event: PointerEvent) {
      if (!menuRef.current?.contains(event.target as Node)) setMenu(null);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setMenu(null);
    }
    window.addEventListener('pointerdown', dismiss, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', dismiss, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [menu]);

  function restoreView() {
    const chart = chartRef.current;
    if (!chart) return;
    chart.priceScale('right').setAutoScale(true);
    const count = currentBars.current.length;
    if (count < 40) {
      chart.timeScale().setVisibleLogicalRange({ from: count - 45, to: count + 3 });
    } else if (managed) {
      const width = chart.timeScale().width() || hostRef.current?.clientWidth || 700;
      const visible = Math.max(40,Math.min(count, Math.round(width/5)));
      chart.timeScale().setVisibleLogicalRange({ from: count-visible, to: count+4 });
    } else {
      chart.timeScale().fitContent();
    }
  }

  const waitingForHistory = useRef(false);
  function drawBars(bars: readonly CandleBar[]) {
    const precision = getPricePrecision(symbol, bars.at(-1)?.close);
    const changed = shown.current?.symbol !== symbol || shown.current?.interval !== interval;
    const priceFormat = { type: 'price' as const, precision, minMove: 10 ** -precision };
    seriesRef.current?.applyOptions({ priceFormat });
    barRef.current?.applyOptions({ priceFormat });
    areaRef.current?.applyOptions({ priceFormat });
    chartRef.current?.timeScale().applyOptions({ timeVisible: interval !== '1d' });
    const ohlc = bars.map((bar) => ({ ...bar, time: bar.time as UTCTimestamp }));
    seriesRef.current?.setData(ohlc);
    barRef.current?.setData(ohlc);
    areaRef.current?.setData(bars.map((bar) => ({ time: bar.time as UTCTimestamp, value: bar.close })));
    volumeRef.current?.setData(bars.map((bar) => toVolume(bar, colorsRef.current)));
    if (changed || (waitingForHistory.current && bars.length >= 40)) {
      waitingForHistory.current = bars.length < 40;
      const current = { symbol, interval };
      shown.current = current;
      setDisplayed(current);
      restoreView();
    }
  }

  const wasReplay = useRef(false);
  useLayoutEffect(() => {
    if (!external || !external.length) return;
    const previous = currentBars.current;
    if (previous === external) return;
    currentBars.current = external;
    const last = external[external.length-1];
    // Historical corrections and seeks require a full snapshot. Live ticks share earlier bars.
    if (previous.length === external.length && last.time === previous.at(-1)?.time &&
      previous[0] === external[0] && shown.current?.symbol === symbol && shown.current.interval === interval) {
      seriesRef.current?.update({ ...last, time: last.time as UTCTimestamp });
      barRef.current?.update({ ...last, time: last.time as UTCTimestamp });
      areaRef.current?.update({ time: last.time as UTCTimestamp, value: last.close });
      volumeRef.current?.update(toVolume(last, colorsRef.current));
    } else {
      drawBars(external);
      if (wasReplay.current !== replay || (replay && external.length !== previous.length+1)) restoreView();
    }
    wasReplay.current = replay;
  }, [external, replay, interval, symbol]);

  useLayoutEffect(() => {
    setMenu(null);
    if (managed) return;
    if (!active) return;
    setStatus('loading');
    // 切换周期时暂留同币种的旧图。切换币种时先清空，避免错配持仓线。
    if (shown.current && shown.current.symbol !== symbol) {
      currentBars.current = [];
      seriesRef.current?.setData([]);
      barRef.current?.setData([]);
      areaRef.current?.setData([]);
      volumeRef.current?.setData([]);
      shown.current = null;
      setDisplayed(null);
    }

    let disposed = false;
    let frame: number | undefined;
    let pending: readonly CandleBar[] | undefined;
    let pendingTime: number | undefined;
    let redraw = false;
    function paint() {
      frame = undefined;
      const bars = pending;
      pending = undefined;
      const bar = bars?.at(-1);
      if (disposed || !bars || !bar) return;
      try {
        if (redraw || shown.current?.symbol !== symbol || shown.current.interval !== interval) {
          drawBars(bars);
          redraw = false;
        } else {
          seriesRef.current?.update({ ...bar, time: bar.time as UTCTimestamp });
          barRef.current?.update({ ...bar, time: bar.time as UTCTimestamp });
          areaRef.current?.update({ time: bar.time as UTCTimestamp, value: bar.close });
          volumeRef.current?.update(toVolume(bar, colorsRef.current));
        }
      } catch {
        redraw = true;
        setStatus(shown.current ? 'stale' : 'unavailable');
      }
    }

    const unsubscribe = subscribeCandles(symbol, interval, (bars, kind) => {
      if (disposed) return;
      currentBars.current = bars;
      if (kind !== 'update') {
        setStatus(kind === 'snapshot' ? 'available' : kind);
        if (bars.length) {
          if (frame !== undefined) cancelAnimationFrame(frame);
          pending = bars;
          redraw = true;
          paint();
        }
        return;
      }

      // 仅合并绘制，撮合逐笔执行。若两帧间跨过多根 K 线，重绘整个序列。
      const time = bars.at(-1)?.time;
      if (pending && pendingTime !== time) redraw = true;
      pendingTime = time;
      pending = bars;
      if (frame === undefined) frame = requestAnimationFrame(paint);
    });
    return () => {
      disposed = true;
      unsubscribe();
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [active, symbol, interval, retryNonce, managed]);

  function retry() {
    useMarketStore.getState().triggerReconnect();
    setRetryNonce((nonce) => nonce + 1);
  }

  const changing = displayed?.symbol === symbol && displayed.interval !== interval;
  const failed = status === 'unavailable' || status === 'stale';
  let notice = '';
  if (failed) notice = displayed ? '行情暂不可用，显示上次 K 线' : '暂时无法获取 K 线数据';
  else if (!displayed) notice = '正在加载币安 K 线…';
  else if (changing) notice = `正在切换到 ${interval}…`;

  return (
    <div className="absolute inset-0 bg-card">
      <div ref={hostRef} className="absolute inset-0" onContextMenu={event => {
        event.preventDefault();
        if (openPaneMenu) {
          openPaneMenu({ id: 'chart', x: event.clientX, y: event.clientY, restore: displayed ? restoreView : undefined });
          return;
        }
        if (!displayed) return;
        const rect = event.currentTarget.getBoundingClientRect();
        setMenu({
          x: Math.max(0, Math.min(event.clientX - rect.left, rect.width - 144)),
          y: Math.max(0, Math.min(event.clientY - rect.top, rect.height - 40)),
        });
      }} />
      {surface && studio?.overlay({ ...surface, positionLabelBands: positionsOverlay?.labelBands })}
      {menu && (
        <GlassButton size="sm" pull={false}
          type="button"
          ref={menuRef}
          style={{ left: menu.x, top: menu.y }}
          className="absolute z-10 h-10 w-36 cursor-pointer rounded-md border border-border bg-popover px-3 text-left text-xs text-foreground shadow-lg hover:bg-accent"
          onClick={() => { restoreView(); setMenu(null); }}
        >
          恢复默认缩放
        </GlassButton>
      )}
      {!managed && !displayed && !failed && <PanelSkeleton shape="chart" label="正在加载 K 线" className="absolute inset-0 z-[9] bg-card" />}
      {!managed && notice && (
        <div className={cn(
          'absolute z-10 flex items-center gap-2 text-xs text-muted-foreground',
          displayed
            ? 'bottom-7 right-16 max-w-[80%] rounded-md border border-border bg-popover px-2 py-1'
            : 'inset-0 flex-col justify-center bg-card/90 px-4 text-center',
        )}>
          <span role="status">{changing && '显示 ' + displayed.interval + ' · '}{notice}</span>
          {failed && (
            <GlassButton size="sm" pull={false} type="button" onClick={retry} className="shrink-0 cursor-pointer rounded-md border border-border bg-secondary px-3 py-1.5 text-foreground hover:bg-accent">
              重试
            </GlassButton>
          )}
        </div>
      )}
    </div>
  );
}

function toVolume(bar: CandleBar, colors: ChartColors) {
  return { time: bar.time as UTCTimestamp, value: bar.volume, color: `${bar.close >= bar.open ? colors.buy : colors.sell}73` };
}
