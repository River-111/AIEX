import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { IChartApi, IPanePrimitive, ISeriesApi, MouseEventParams, UTCTimestamp } from 'lightweight-charts';
import type { BinanceChartInterval } from '@/shared/binance/publicRest';
import type { CandleBar } from '@/shared/binance/types';
import { useThemeStore } from '@/shared/theme/themeStore';
import { cn } from '@/shared/lib/cn';
import { computeGravityField, type GravityField } from './gravityModel';
import { quotePrice } from './quotePrice';

interface GravityLayerProps {
  chart: IChartApi;
  series: ISeriesApi<'Candlestick'>;
  symbol: string;
  interval: BinanceChartInterval;
  bars: readonly CandleBar[];
}

function buildGravityPalette() {
  const root = getComputedStyle(document.documentElement);
  const get = (token: string) => root.getPropertyValue('--' + token).trim();
  const ai = get('ai');
  const warning = get('warning');
  const fg = get('foreground');
  const card = get('card');
  const dark = document.documentElement.classList.contains('dark');

  const mix = (left: string, right: string, ratio: number) =>
    `color-mix(in oklch, ${left}, ${right} ${Math.round(ratio * 100)}%)`;

  // 正值（多头承接引力带）：完全避开 K 线绿色，采用冷色调主题蓝 -> 冰白亮核
  const bullColors = Array.from({ length: 101 }, (_, score) => {
    const core = score < 75 ? ai : mix(ai, fg, ((score - 75) / 25) * 0.35);
    const alpha = (dark ? 0.35 : 0.18) * Math.pow(score / 100, 1.75) + 0.02;
    return mix(card, core, alpha);
  });

  // 负值（空头压盘引力带）：完全避开 K 线红色，采用低饱和琥珀金 -> 浅金亮核
  const bearColors = Array.from({ length: 101 }, (_, score) => {
    const core = score < 75 ? warning : mix(warning, fg, ((score - 75) / 25) * 0.3);
    const alpha = (dark ? 0.33 : 0.16) * Math.pow(score / 100, 1.75) + 0.02;
    return mix(card, core, alpha);
  });

  return { bullColors, bearColors, ai, warning, card };
}

type GravityPalette = ReturnType<typeof buildGravityPalette>;

function paintGravityField(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  chart: IChartApi,
  series: ISeriesApi<'Candlestick'>,
  bars: readonly CandleBar[],
  field: GravityField,
  palette: GravityPalette,
) {
  if (!bars.length || width <= 0 || height <= 0) return;
  const time = chart.timeScale();
  const spacing = time.options().barSpacing;
  const centers = bars.map((b) => time.timeToCoordinate(b.time as UTCTimestamp) ?? NaN);
  const yFor = (price: number) => series.priceToCoordinate(price) ?? NaN;

  const rowYs = Array.from({ length: field.rows + 1 }, (_, r) =>
    Math.round(yFor((field.firstRow + r - 0.5) * field.step)),
  );
  const edges = centers.map((x) => Math.round(x - spacing / 2));
  edges.push(Math.round((centers[centers.length - 1] ?? 0) + spacing / 2));

  ctx.save();

  // 1. 绘制 2D 双极资金引力势能云（底层 Canvas，零锯齿、60fps）
  for (const [from, to, r, signedScore] of field.segments) {
    const yTop = rowYs[r + 1];
    const yBot = rowYs[r];
    const xLeft = edges[from];
    const xRight = edges[to];
    if (
      !Number.isFinite(yTop) ||
      !Number.isFinite(yBot) ||
      !Number.isFinite(xLeft) ||
      !Number.isFinite(xRight) ||
      yBot <= 0 ||
      yTop >= height ||
      xRight <= 0 ||
      xLeft >= width ||
      yTop === yBot
    ) {
      continue;
    }
    const mag = Math.min(100, Math.abs(signedScore));
    ctx.fillStyle = signedScore > 0 ? palette.bullColors[mag] : palette.bearColors[mag];
    ctx.fillRect(xLeft, yTop, Math.max(1, xRight - xLeft), Math.max(1, yBot - yTop));
  }

  // 2. 绘制发光的 AI 筹码引力中枢脊线（Gravity Center Ridge）
  ctx.beginPath();
  let started = false;
  for (let i = 0; i < bars.length; i++) {
    const x = centers[i];
    const y = yFor(field.ridge[i]);
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < -spacing || x > width + spacing) continue;
    if (!started) {
      ctx.moveTo(x, y);
      started = true;
    } else {
      ctx.lineTo(x, y);
    }
  }
  if (started) {
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    // 轻量外光晕，不抢 K 线主体视觉
    ctx.strokeStyle = palette.ai;
    ctx.globalAlpha = 0.14;
    ctx.lineWidth = 3.5;
    ctx.stroke();
    ctx.globalAlpha = 0.62;
    ctx.lineWidth = 1.1;
    ctx.setLineDash([4, 3]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.restore();
}

type HoverProbe = {
  x: number;
  y: number;
  width: number;
  height: number;
  price: number;
  score: number;
  ridgePrice: number;
  deviationPct: number;
};

export function GravityLayer({ chart, series, symbol, bars }: GravityLayerProps) {
  const tokens = useThemeStore((s) => s.tokens);
  const palette = useMemo(() => buildGravityPalette(), [tokens]);
  const field = useMemo(() => computeGravityField(bars), [bars]);

  const stateRef = useRef({ bars, field, palette });
  stateRef.current = { bars, field, palette };
  const redrawRef = useRef<(() => void) | undefined>(undefined);
  const [probe, setProbe] = useState<HoverProbe | null>(null);

  useLayoutEffect(() => {
    const pane = chart.panes()[0];
    const primitive: IPanePrimitive = {
      attached({ requestUpdate }) {
        redrawRef.current = requestUpdate;
      },
      paneViews: () => [
        {
          zOrder: () => 'bottom',
          renderer: () => ({
            draw(target) {
              target.useMediaCoordinateSpace(({ context, mediaSize }) => {
                const cur = stateRef.current;
                if (!cur.field) return;
                paintGravityField(
                  context,
                  mediaSize.width,
                  mediaSize.height,
                  chart,
                  series,
                  cur.bars,
                  cur.field,
                  cur.palette,
                );
              });
            },
          }),
        },
      ],
    };

    pane.attachPrimitive(primitive);
    redrawRef.current?.();

    const onMove = (e: MouseEventParams) => {
      const cur = stateRef.current;
      if (!cur.field || !e.point || typeof e.time !== 'number') {
        setProbe(null);
        return;
      }
      const size = chart.paneSize(0);
      if (e.point.x < 0 || e.point.x > size.width || e.point.y < 0 || e.point.y > size.height) {
        setProbe(null);
        return;
      }
      const price = series.coordinateToPrice(e.point.y);
      if (price === null || !Number.isFinite(price)) {
        setProbe(null);
        return;
      }
      const idx = cur.bars.findIndex((b) => b.time === e.time);
      if (idx < 0) {
        setProbe(null);
        return;
      }
      const row = Math.round(price / cur.field.step) - cur.field.firstRow;
      if (row < 0 || row >= cur.field.rows) {
        setProbe(null);
        return;
      }
      const score = cur.field.columns[idx]?.[row] ?? 0;
      if (Math.abs(score) < 12) {
        setProbe(null);
        return;
      }
      const ridgePrice = cur.field.ridge[idx] ?? price;
      const deviationPct = ridgePrice > 0 ? ((price - ridgePrice) / ridgePrice) * 100 : 0;
      setProbe({
        x: e.point.x,
        y: e.point.y,
        width: size.width,
        height: size.height,
        price,
        score,
        ridgePrice,
        deviationPct,
      });
    };

    chart.subscribeCrosshairMove(onMove);
    return () => {
      chart.unsubscribeCrosshairMove(onMove);
      pane.detachPrimitive(primitive);
    };
  }, [chart, series]);

  useLayoutEffect(() => {
    redrawRef.current?.();
  }, [bars, field, palette]);

  if (!probe) return null;

  const isBull = probe.score > 0;
  const w = 186;
  const h = 68;
  const left = probe.x + w + 18 <= probe.width ? probe.x + 14 : Math.max(6, probe.x - w - 14);
  const top = Math.max(6, Math.min(probe.height - h - 6, probe.y - h / 2));

  return (
    <div
      role="tooltip"
      style={{ transform: `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`, width: w }}
      className="pointer-events-none absolute top-0 left-0 z-[7] rounded-lg border border-border bg-popover/95 p-2 text-[11px] text-popover-foreground shadow-lg font-tabular"
    >
      <div className="flex items-center justify-between gap-2">
        <span className={cn('font-semibold', isBull ? 'text-ai' : 'text-warning')}>
          {isBull ? '多头引力带' : '空头压盘带'}
        </span>
        <span className="font-medium text-foreground">{quotePrice(symbol, probe.price)}</span>
      </div>
      <div className="mt-1 flex items-center justify-between text-[10.5px]">
        <span className="text-muted-foreground">势能密度</span>
        <span className={cn('font-semibold', isBull ? 'text-ai' : 'text-warning')}>
          {Math.abs(probe.score)} / 100
        </span>
      </div>
      <div className="mt-0.5 flex items-center justify-between text-[10px] text-muted-foreground">
        <span>中枢 {quotePrice(symbol, probe.ridgePrice)}</span>
        <span>
          偏离 {probe.deviationPct >= 0 ? '+' : ''}
          {probe.deviationPct.toFixed(2)}%
        </span>
      </div>
    </div>
  );
}
