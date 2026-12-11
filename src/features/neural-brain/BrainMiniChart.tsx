import { useEffect, useRef } from 'react';
import {
  CandlestickSeries,
  ColorType,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts';
import { useMarketStore } from '@/shared/binance/marketStore';
import { useThemeStore } from '@/shared/theme/themeStore';

function resolveCssHex(varName: string, fallback: string): string {
  if (typeof document === 'undefined') return fallback;
  const raw = getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
  if (!raw) return fallback;
  const c = document.createElement('canvas');
  c.width = 1;
  c.height = 1;
  const ctx = c.getContext('2d');
  if (!ctx) return fallback;
  ctx.fillStyle = raw;
  ctx.fillRect(0, 0, 1, 1);
  const d = ctx.getImageData(0, 0, 1, 1).data;
  return `#${[d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

export function BrainMiniChart() {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const appliedVerRef = useRef<number>(-1);

  const candles = useMarketStore((s) => s.candles);
  const candlesVersion = useMarketStore((s) => s.candlesVersion);
  const themeTokens = useThemeStore((s) => s.tokens);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;

    const bgHex = resolveCssHex('--card', '#131519');
    const borderHex = resolveCssHex('--border', '#22262c');
    const mutedHex = resolveCssHex('--muted-foreground', '#848e9c');
    const buyHex = resolveCssHex('--buy', '#0ecb81');
    const sellHex = resolveCssHex('--sell', '#f6465d');

    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: bgHex },
        textColor: mutedHex,
        fontSize: 10,
      },
      grid: {
        vertLines: { color: `${borderHex}66` },
        horzLines: { color: `${borderHex}66` },
      },
      rightPriceScale: {
        borderColor: borderHex,
        scaleMargins: { top: 0.1, bottom: 0.1 },
      },
      timeScale: {
        borderColor: borderHex,
        timeVisible: true,
        secondsVisible: false,
      },
    });

    const series = chart.addSeries(CandlestickSeries, {
      upColor: buyHex,
      downColor: sellHex,
      borderVisible: false,
      wickUpColor: buyHex,
      wickDownColor: sellHex,
    });

    chartRef.current = chart;
    seriesRef.current = series;
    appliedVerRef.current = -1;

    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        chart.applyOptions({ width: rect.width, height: rect.height });
      }
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
    };
  }, []);

  // 主题变化时平滑同步图表颜色
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const t = setTimeout(() => {
      const bgHex = resolveCssHex('--card', '#131519');
      const borderHex = resolveCssHex('--border', '#22262c');
      const mutedHex = resolveCssHex('--muted-foreground', '#848e9c');
      chart.applyOptions({
        layout: {
          background: { type: ColorType.Solid, color: bgHex },
          textColor: mutedHex,
        },
        grid: {
          vertLines: { color: `${borderHex}66` },
          horzLines: { color: `${borderHex}66` },
        },
        rightPriceScale: { borderColor: borderHex },
        timeScale: { borderColor: borderHex },
      });
    }, 80);
    return () => clearTimeout(t);
  }, [themeTokens]);

  useEffect(() => {
    const series = seriesRef.current;
    if (!series || candles.length === 0) return;

    if (appliedVerRef.current !== candlesVersion) {
      series.setData(
        candles.slice(-80).map((c) => ({
          time: c.time as UTCTimestamp,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        }))
      );
      chartRef.current?.timeScale().fitContent();
      appliedVerRef.current = candlesVersion;
    } else {
      const latest = candles[candles.length - 1];
      series.update({
        time: latest.time as UTCTimestamp,
        open: latest.open,
        high: latest.high,
        low: latest.low,
        close: latest.close,
      });
    }
  }, [candles, candlesVersion]);

  return <div ref={hostRef} className="h-full w-full" />;
}
