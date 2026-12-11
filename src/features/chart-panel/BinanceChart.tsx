import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AreaSeries,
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
import { fetchBinanceCandles, type BinanceChartInterval } from '@/shared/binance/publicRest';
import type { CandleBar, SymbolCode } from '@/shared/binance/types';
import type { ChartColors } from './useTradingViewChart';

export type ChartStyle = 'candles' | 'area';

const POLL_INTERVAL_MS = 30_000;
const BAR_LIMIT = 200;
const candleCache = new Map<string, CandleBar[]>();
const axisTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const axisDay = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit' });
const axisClock = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function BinanceChart({
  symbol, interval, chartStyle, active, colors, refreshNonce, resetNonce, onRetry,
}: {
  symbol: SymbolCode;
  interval: BinanceChartInterval;
  chartStyle: ChartStyle;
  active: boolean;
  colors: ChartColors;
  refreshNonce: number;
  resetNonce: number;
  onRetry: () => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const areaRef = useRef<ISeriesApi<'Area'> | null>(null);
  const volumeRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const shown = useRef<{ symbol: SymbolCode; interval: BinanceChartInterval } | null>(null);
  const [displayed, setDisplayed] = useState(shown.current);
  const key = `${symbol}:${interval}`;
  const requested = useRef(key);
  const [status, setStatus] = useState<'loading' | 'available' | 'stale' | 'unavailable'>('loading');

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const chart = createChart(host, {
      autoSize: true,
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
    return () => {
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
      areaRef.current = null;
      volumeRef.current = null;
      shown.current = null;
    };
  }, []);

  useEffect(() => {
    const showCandles = chartStyle === 'candles';
    seriesRef.current?.applyOptions({
      visible: showCandles,
      lastValueVisible: showCandles,
      priceLineVisible: showCandles,
    });
    areaRef.current?.applyOptions({
      visible: !showCandles,
      lastValueVisible: !showCandles,
      priceLineVisible: !showCandles,
    });
  }, [chartStyle]);

  useEffect(() => {
    chartRef.current?.applyOptions({
      layout: { background: { type: ColorType.Solid, color: colors.background }, textColor: colors.text },
      grid: { vertLines: { color: colors.border }, horzLines: { color: colors.border } },
      rightPriceScale: { borderColor: colors.border },
      timeScale: { borderColor: colors.border },
    });
    seriesRef.current?.applyOptions({
      upColor: colors.buy, wickUpColor: colors.buy,
      downColor: colors.sell, wickDownColor: colors.sell,
    });
    areaRef.current?.applyOptions({
      lineColor: colors.buy,
      topColor: `${colors.buy}42`,
      bottomColor: `${colors.buy}00`,
    });
  }, [colors]);

  useEffect(() => {
    chartRef.current?.timeScale().fitContent();
  }, [resetNonce]);

  function drawBars(bars: CandleBar[]) {
    const precision = symbol === 'BTCUSDT' ? 1 : symbol === 'ETHUSDT' ? 2 : 3;
    const changed = shown.current?.symbol !== symbol || shown.current?.interval !== interval;
    const priceFormat = { type: 'price' as const, precision, minMove: 10 ** -precision };
    seriesRef.current?.applyOptions({ priceFormat });
    areaRef.current?.applyOptions({ priceFormat });
    chartRef.current?.timeScale().applyOptions({ timeVisible: interval !== '1d' });
    seriesRef.current?.setData(bars.map((bar) => ({ ...bar, time: bar.time as UTCTimestamp })));
    areaRef.current?.setData(bars.map((bar) => ({ time: bar.time as UTCTimestamp, value: bar.close })));
    volumeRef.current?.setData(bars.map((bar) => toVolume(bar, colors)));
    if (changed) {
      const current = { symbol, interval };
      shown.current = current;
      setDisplayed(current);
      chartRef.current?.timeScale().fitContent();
    }
  }

  useLayoutEffect(() => {
    requested.current = key;
    const cached = candleCache.get(key);
    if (cached) {
      drawBars(cached);
      setStatus('available');
    } else {
      setStatus('loading');
      if (shown.current && shown.current.symbol !== symbol) {
        seriesRef.current?.setData([]);
        areaRef.current?.setData([]);
        volumeRef.current?.setData([]);
        shown.current = null;
        setDisplayed(null);
      }
    }
  }, [key, colors]);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    let pending = false;
    let socket: WebSocket | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const incoming = new Map<number, CandleBar>();

    function update(event: MessageEvent) {
      if (controller.signal.aborted || requested.current !== key) return;
      try {
        const kline = JSON.parse(event.data)?.k;
        if (kline?.s !== symbol || kline.i !== interval) return;
        const bar: CandleBar = {
          time: Math.floor(Number(kline.t) / 1000),
          open: Number(kline.o), high: Number(kline.h), low: Number(kline.l),
          close: Number(kline.c), volume: Number(kline.v),
        };
        if (!Object.values(bar).every(Number.isFinite)) return;
        if (pending) incoming.set(bar.time, bar);
        const bars = candleCache.get(key);
        const previous = bars?.at(-1);
        if (!bars || !previous || bar.time < previous.time) return;
        if (bar.time === previous.time) bars[bars.length - 1] = bar;
        else {
          bars.push(bar);
          if (bars.length > BAR_LIMIT) bars.shift();
        }
        seriesRef.current?.update({ ...bar, time: bar.time as UTCTimestamp });
        areaRef.current?.update({ time: bar.time as UTCTimestamp, value: bar.close });
        volumeRef.current?.update(toVolume(bar, colors));
        setStatus('available');
      } catch {
        // 忽略无法解析的行情帧。
      }
    }

    function connect() {
      if (document.hidden || !navigator.onLine || socket || controller.signal.aborted) return;
      socket = new WebSocket(`wss://fstream.binance.com/market/ws/${symbol.toLowerCase()}@kline_${interval}`);
      socket.onmessage = update;
      socket.onopen = () => void refresh();
      socket.onerror = () => socket?.close();
      socket.onclose = () => {
        socket = undefined;
        retry = setTimeout(connect, 3000);
      };
    }

    async function refresh() {
      if (pending || document.hidden) return;
      pending = true;
      incoming.clear();
      try {
        const bars = await fetchBinanceCandles(symbol, interval, BAR_LIMIT, controller.signal);
        if (controller.signal.aborted || requested.current !== key) return;
        const merged = new Map(bars.map((bar) => [bar.time, bar]));
        for (const [time, bar] of incoming) merged.set(time, bar);
        const latest = Array.from(merged.values()).sort((a, b) => a.time - b.time).slice(-BAR_LIMIT);
        candleCache.set(key, latest);
        drawBars(latest);
        setStatus('available');
      } catch {
        if (controller.signal.aborted || requested.current !== key) return;
        const market = useMarketStore.getState();
        if (!candleCache.has(key) && interval === '1m' && market.activeSymbol === symbol && market.candles.length > 0) {
          const snapshot = [...market.candles];
          candleCache.set(key, snapshot);
          drawBars(snapshot);
        }
        setStatus(shown.current?.symbol === symbol ? 'stale' : 'unavailable');
      } finally {
        pending = false;
      }
    }

    function resume() {
      clearTimeout(retry);
      connect();
      void refresh();
    }

    resume();
    const timer = setInterval(resume, POLL_INTERVAL_MS);
    window.addEventListener('online', resume);
    document.addEventListener('visibilitychange', resume);
    return () => {
      controller.abort();
      clearInterval(timer);
      clearTimeout(retry);
      if (socket) {
        socket.onclose = null;
        socket.close();
      }
      window.removeEventListener('online', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [active, key, symbol, interval, colors, refreshNonce]);

  const changing = displayed?.symbol === symbol && displayed.interval !== interval;
  return (
    <div className="absolute inset-0 bg-card">
      <div ref={hostRef} className="absolute inset-0" />
      {!displayed && (status === 'loading' || status === 'unavailable') && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-card/90 px-4 text-center text-xs text-muted-foreground">
          <p role="status">{status === 'loading' ? '正在加载币安 K 线…' : '暂时无法获取 K 线数据'}</p>
          {status === 'unavailable' && (
            <button type="button" onClick={onRetry} className="cursor-pointer rounded-md border border-border bg-secondary px-3 py-1.5 text-foreground hover:bg-accent">
              重试图表
            </button>
          )}
        </div>
      )}
      {displayed && (changing || status === 'stale') && (
        <div className="absolute top-2 left-2 flex items-center gap-2 rounded-md border border-border bg-popover px-2 py-1 text-xs text-muted-foreground">
          <span role="status">
            {changing
              ? `显示 ${displayed.interval} · ${status === 'stale' ? `${interval} 加载失败` : `正在切换到 ${interval}…`}`
              : '连接中断 · 显示上次 K 线'}
          </span>
          {status === 'stale' && <button type="button" onClick={onRetry} className="cursor-pointer text-foreground hover:underline">重试</button>}
        </div>
      )}
    </div>
  );
}

function toVolume(bar: CandleBar, colors: ChartColors) {
  return { time: bar.time as UTCTimestamp, value: bar.volume, color: `${bar.close >= bar.open ? colors.buy : colors.sell}73` };
}
