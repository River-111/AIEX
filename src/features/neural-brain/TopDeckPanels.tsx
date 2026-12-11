import { useEffect, useMemo, useRef } from 'react';
import type { CandleBar, OrderbookLevel, SymbolCode, SymbolTicker } from '@/shared/binance/types';
import { cn, formatPrice, formatSignedUsd } from '@/shared/lib/cn';

export interface TelemetryPacket {
  id: string;
  time: string;
  channel: 'BINANCE' | 'NEWS' | 'WHALE' | 'AI' | 'GUARD';
  text: string;
}

interface TopDeckPanelsProps {
  activeSymbol: SymbolCode;
  ticker: SymbolTicker;
  candles: CandleBar[];
  bids: OrderbookLevel[];
  asks: OrderbookLevel[];
  marketStatus: string;
  assetTab: 'pnl' | 'equity';
  onToggleAssetTab: (tab: 'pnl' | 'equity') => void;
  todayTotalPnl: number;
  totalEquity: number;
  totalMargin: number;
  trades24h: number;
  winRatePct: number;
  openPositionsCount: number;
  autoRunning: boolean;
  onToggleAuto: () => void;
  telemetry: TelemetryPacket[];
  msgPerSec: number;
  newsCount: number;
  whaleCount: number;
  dsEnabled: boolean;
  dsLatency: number | null;
  biasLabel: string;
  biasSide: 'LONG' | 'SHORT' | 'NEUTRAL';
  impactSeries: number[];
}

function formatCompact(val: number): string {
  const abs = Math.abs(val);
  if (abs >= 1_000_000) return `${(val / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${(val / 1_000).toFixed(1)}K`;
  return val.toFixed(0);
}

/** 高对比度透明背景 K 线 Canvas（直接吃币安实时 candles，无 iframe 背景色差） */
function SpotCandleCanvas({
  candles,
  lastPrice,
}: {
  candles: CandleBar[];
  lastPrice: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const parent = canvas.parentElement;
    if (!parent) return;

    const draw = () => {
      const w = parent.clientWidth || 320;
      const h = parent.clientHeight || 120;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const slice = candles.slice(-38);
      if (slice.length < 2) {
        ctx.fillStyle = 'rgba(148,163,184,0.5)';
        ctx.font = '10px ui-monospace, monospace';
        ctx.fillText('SYNCING BINANCE KLINE...', 12, h / 2);
        return;
      }

      const rightAxisW = 54;
      const chartW = w - rightAxisW - 6;
      const padT = 8;
      const padB = 8;
      const chartH = h - padT - padB;

      let minP = Infinity;
      let maxP = -Infinity;
      for (const c of slice) {
        if (c.low < minP) minP = c.low;
        if (c.high > maxP) maxP = c.high;
      }
      const span = Math.max(maxP - minP, minP * 0.0005 || 1);
      minP -= span * 0.08;
      maxP += span * 0.08;
      const yOf = (p: number) => padT + ((maxP - p) / (maxP - minP)) * chartH;

      // 水平网格线 + 右侧刻度
      ctx.strokeStyle = 'rgba(148,163,184,0.09)';
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 3]);
      ctx.font = '9px ui-monospace, monospace';
      ctx.fillStyle = 'rgba(148,163,184,0.6)';
      ctx.textAlign = 'right';

      for (let i = 0; i <= 3; i++) {
        const y = padT + (chartH / 3) * i;
        const p = maxP - ((maxP - minP) / 3) * i;
        ctx.beginPath();
        ctx.moveTo(4, y);
        ctx.lineTo(chartW, y);
        ctx.stroke();
        ctx.fillText(p >= 1000 ? `${(p / 1000).toFixed(2)}K` : p.toFixed(1), w - 4, y + 3);
      }
      ctx.setLineDash([]);

      // 蜡烛绘制
      const step = chartW / slice.length;
      const bodyW = Math.max(2, Math.min(6, step * 0.62));

      slice.forEach((c, idx) => {
        const x = 6 + idx * step + step * 0.5;
        const up = c.close >= c.open;
        const col = up ? '#22c55e' : '#f43f5e';
        const yH = yOf(c.high);
        const yL = yOf(c.low);
        const yO = yOf(c.open);
        const yC = yOf(c.close);

        ctx.strokeStyle = col;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, yH);
        ctx.lineTo(x, yL);
        ctx.stroke();

        ctx.fillStyle = col;
        const top = Math.min(yO, yC);
        const bh = Math.max(1.5, Math.abs(yC - yO));
        ctx.fillRect(x - bodyW / 2, top, bodyW, bh);
      });

      // 当前价虚线 + 发光琥珀色标签
      const curP = Number.isFinite(lastPrice) ? lastPrice : slice[slice.length - 1].close;
      const curY = Math.max(padT + 4, Math.min(h - padB - 4, yOf(curP)));

      ctx.strokeStyle = 'rgba(250,204,21,0.45)';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(4, curY);
      ctx.lineTo(chartW, curY);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(chartW + 2, curY - 7, rightAxisW + 2, 14);
      ctx.fillStyle = '#090d16';
      ctx.font = 'bold 9px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(
        curP >= 1000 ? curP.toFixed(0) : curP.toFixed(2),
        chartW + 2 + (rightAxisW + 2) / 2,
        curY + 3
      );
    };

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(parent);
    return () => ro.disconnect();
  }, [candles, lastPrice]);

  return <canvas ref={canvasRef} className="h-full w-full" />;
}

/** 右上多源基差 & AI 冲击曲线 Canvas */
function MultiSourceBasisCanvas({
  candles,
  impactSeries,
}: {
  candles: CandleBar[];
  impactSeries: number[];
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const parent = canvas.parentElement;
    if (!parent) return;

    const draw = () => {
      const w = parent.clientWidth || 300;
      const h = parent.clientHeight || 82;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // 背景网格
      ctx.strokeStyle = 'rgba(148,163,184,0.08)';
      ctx.lineWidth = 1;
      for (let i = 1; i <= 3; i++) {
        const y = (h / 4) * i;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }
      for (let i = 1; i <= 4; i++) {
        const x = (w / 5) * i;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }

      const closes = candles.slice(-36).map((c) => c.close);
      if (closes.length < 2) return;

      const minC = Math.min(...closes);
      const maxC = Math.max(...closes);
      const span = Math.max(maxC - minC, 1e-6);

      const normPrice = closes.map((v) => (v - minC) / span);
      // 5-period EMA basis
      const ema: number[] = [];
      normPrice.forEach((v, idx) => {
        ema.push(idx === 0 ? v : ema[idx - 1] * 0.72 + v * 0.28);
      });

      const plotLine = (
        arr: number[],
        color: string,
        lineWidth: number,
        fillGrad?: boolean
      ) => {
        const pad = 8;
        const stepX = (w - 8) / Math.max(1, arr.length - 1);
        ctx.beginPath();
        arr.forEach((v, idx) => {
          const x = 4 + idx * stepX;
          const y = h - pad - v * (h - pad * 2);
          if (idx === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.strokeStyle = color;
        ctx.lineWidth = lineWidth;
        ctx.stroke();

        if (fillGrad) {
          ctx.lineTo(w - 4, h);
          ctx.lineTo(4, h);
          ctx.closePath();
          const grad = ctx.createLinearGradient(0, 0, 0, h);
          grad.addColorStop(0, 'rgba(99, 102, 241, 0.22)');
          grad.addColorStop(1, 'rgba(99, 102, 241, 0.0)');
          ctx.fillStyle = grad;
          ctx.fill();
        }
      };

      // 紫色/蓝紫填充 + 白线(现货) + 青线(EMA基差) + 金线(AI冲击)
      plotLine(ema, '#38bdf8', 1.2, true);
      plotLine(normPrice, '#f8fafc', 1.4, false);
      if (impactSeries.length >= 2) {
        plotLine(
          impactSeries.map((v) => Math.max(0.05, Math.min(0.95, v / 100))),
          '#facc15',
          1.2,
          false
        );
      }
    };

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(parent);
    return () => ro.disconnect();
  }, [candles, impactSeries]);

  return <canvas ref={canvasRef} className="h-full w-full" />;
}

export function TopDeckPanels({
  activeSymbol,
  ticker,
  candles,
  bids,
  asks,
  marketStatus,
  assetTab,
  onToggleAssetTab,
  todayTotalPnl,
  totalEquity,
  totalMargin,
  trades24h,
  winRatePct,
  openPositionsCount,
  autoRunning,
  onToggleAuto,
  telemetry,
  msgPerSec,
  newsCount,
  whaleCount,
  dsEnabled,
  dsLatency,
  biasLabel,
  biasSide,
  impactSeries,
}: TopDeckPanelsProps) {
  const topAsks = useMemo(() => asks.slice(0, 4).reverse(), [asks]);
  const topBids = useMemo(() => bids.slice(0, 4), [bids]);
  const maxBookTotal = useMemo(() => {
    const all = [...topAsks, ...topBids].map((l) => l.total);
    return Math.max(1, ...all);
  }, [topAsks, topBids]);

  const spreadVal =
    asks[0] && bids[0] ? Math.max(0, asks[0].price - bids[0].price) : 0;

  const isPnlPos = todayTotalPnl >= 0;
  const marginPct = totalEquity > 0 ? Math.min(100, (totalMargin / totalEquity) * 100) : 0;

  return (
    <div className="grid grid-cols-1 gap-1.5 lg:grid-cols-12">
      {/* ─── TOP-LEFT: ◆ WALLET · EQUITY & PNL (3 cols) ─── */}
      <section className="flex flex-col justify-between rounded border border-border/80 bg-[#060911]/95 px-3 py-2 lg:col-span-3">
        <div className="flex items-center justify-between border-b border-border/50 pb-1.5">
          <div className="flex items-center gap-1.5 font-mono text-[10px] font-bold tracking-wider text-slate-200">
            <span className="text-sky-400">◆</span>
            <span>WALLET</span>
            <span className="text-slate-500">·</span>
            <span className="text-slate-400">AI-PAPER</span>
          </div>
          <div className="flex items-center gap-1 rounded bg-white/5 p-0.5 font-mono text-[9px]">
            <button
              type="button"
              onClick={() => onToggleAssetTab('pnl')}
              className={cn(
                'rounded px-1.5 py-0.5 transition',
                assetTab === 'pnl'
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'text-slate-400 hover:text-slate-200'
              )}
            >
              今日盈亏
            </button>
            <button
              type="button"
              onClick={() => onToggleAssetTab('equity')}
              className={cn(
                'rounded px-1.5 py-0.5 transition',
                assetTab === 'equity'
                  ? 'bg-sky-500/20 text-sky-300'
                  : 'text-slate-400 hover:text-slate-200'
              )}
            >
              总资产
            </button>
          </div>
        </div>

        <div className="my-2">
          <div className="flex items-center justify-between font-mono text-[9px] tracking-widest text-slate-500">
            <span>{assetTab === 'pnl' ? 'TODAY NET PNL (USDT)' : 'TOTAL ACCOUNT EQUITY'}</span>
            <span className="rounded border border-sky-500/40 bg-sky-500/10 px-1 py-0.2 text-[8px] text-sky-300">
              LIVE
            </span>
          </div>
          <div
            className={cn(
              'mt-1 font-mono text-[28px] font-bold leading-none tracking-tight tabular-nums',
              assetTab === 'pnl'
                ? isPnlPos
                  ? 'text-emerald-400 drop-shadow-[0_0_12px_rgba(52,211,153,0.4)]'
                  : 'text-rose-400 drop-shadow-[0_0_12px_rgba(251,113,133,0.4)]'
                : 'text-slate-50 drop-shadow-[0_0_10px_rgba(226,232,240,0.28)]'
            )}
          >
            {assetTab === 'pnl'
              ? formatSignedUsd(todayTotalPnl)
              : `$${totalEquity.toLocaleString('en-US', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}`}
          </div>
          <div className="mt-1.5 flex items-center gap-2 font-mono text-[9px] text-slate-400 tabular-nums">
            <span>
              EQUITY <b className="text-slate-200">${formatCompact(totalEquity)}</b>
            </span>
            <span className="text-slate-600">•</span>
            <span>
              MARGIN <b className="text-amber-300">{marginPct.toFixed(1)}%</b>
            </span>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-1.5 border-y border-border/50 py-1.5 font-mono">
          <div>
            <div className="text-[8px] tracking-wider text-slate-500">TRADES 24H</div>
            <div className="mt-0.5 text-xs font-bold text-slate-100 tabular-nums">
              {trades24h}
            </div>
          </div>
          <div>
            <div className="text-[8px] tracking-wider text-slate-500">WIN RATE</div>
            <div className="mt-0.5 text-xs font-bold text-emerald-400 tabular-nums">
              {winRatePct.toFixed(1)}%
            </div>
          </div>
          <div>
            <div className="text-[8px] tracking-wider text-slate-500">OPEN POS</div>
            <div className="mt-0.5 text-xs font-bold text-sky-300 tabular-nums">
              {openPositionsCount}
            </div>
          </div>
        </div>

        <div className="mt-1.5 flex items-center justify-between gap-2">
          <div className="flex-1">
            <div className="flex items-center justify-between font-mono text-[8px] text-slate-500">
              <span>MARGIN UTILIZATION</span>
              <span className="text-slate-300">{marginPct.toFixed(1)}%</span>
            </div>
            <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full bg-gradient-to-r from-sky-500 via-emerald-400 to-amber-400 transition-all"
                style={{ width: `${Math.max(4, marginPct)}%` }}
              />
            </div>
          </div>

          <button
            type="button"
            onClick={onToggleAuto}
            className={cn(
              'shrink-0 rounded border px-2 py-1 font-mono text-[9px] font-bold tracking-wider transition',
              autoRunning
                ? 'border-amber-400/70 bg-amber-500/20 text-amber-200 shadow-[0_0_12px_rgba(245,158,11,0.28)]'
                : 'border-slate-700 bg-slate-800/70 text-slate-400 hover:border-slate-500 hover:text-slate-200'
            )}
          >
            {autoRunning ? '● AUTOPILOT' : '○ STANDBY'}
          </button>
        </div>
      </section>

      {/* ─── TOP-CENTER: ◆ BTCUSDT PERP · CANDLE + ORDERBOOK LADDER (4 cols) ─── */}
      <section className="flex flex-col rounded border border-border/80 bg-[#060911]/95 px-2.5 py-2 lg:col-span-4">
        <div className="flex items-center justify-between border-b border-border/50 pb-1">
          <div className="flex items-center gap-1.5 font-mono text-[10px] font-bold tracking-wider text-slate-200">
            <span className="text-emerald-400">◆</span>
            <span>{activeSymbol}</span>
            <span className="text-slate-500">PERP</span>
          </div>
          <div className="flex items-center gap-2 font-mono text-[10px] tabular-nums">
            <span className="font-bold text-slate-100">
              {Number.isFinite(ticker.lastPrice) ? `$${formatPrice(ticker.lastPrice)}` : '--'}
            </span>
            <span
              className={cn(
                'font-semibold',
                ticker.priceChangePercent >= 0 ? 'text-emerald-400' : 'text-rose-400'
              )}
            >
              {ticker.priceChangePercent >= 0 ? '+' : ''}
              {ticker.priceChangePercent.toFixed(2)}%
            </span>
          </div>
        </div>

        {/* 上半部分：实时 K 线 */}
        <div className="h-[112px] w-full">
          <SpotCandleCanvas candles={candles} lastPrice={ticker.lastPrice} />
        </div>

        {/* 下半部分：币安实时盘口深度阶梯 */}
        <div className="mt-1 border-t border-border/50 pt-1 font-mono text-[9px] tabular-nums">
          <div className="space-y-[2px]">
            {topAsks.map((lvl, i) => {
              const pct = Math.min(100, (lvl.total / maxBookTotal) * 100);
              return (
                <div
                  key={`a-${i}`}
                  className="relative flex items-center justify-between overflow-hidden px-1 py-[1px]"
                >
                  <div
                    className="pointer-events-none absolute inset-y-0 right-0 bg-rose-500/20"
                    style={{ width: `${pct}%` }}
                  />
                  <span className="relative text-rose-400">{formatPrice(lvl.price)}</span>
                  <span className="relative text-slate-300">{lvl.qty.toFixed(3)}</span>
                  <span className="relative text-slate-500">
                    ${formatCompact(lvl.price * lvl.qty)}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="my-0.5 flex items-center justify-between border-y border-border/40 bg-white/[0.02] px-1 py-0.5 text-[8px] text-slate-400">
            <span>
              LAST:{' '}
              <b className="text-slate-100">
                {Number.isFinite(ticker.lastPrice) ? formatPrice(ticker.lastPrice) : '--'}
              </b>
            </span>
            <span>
              SPREAD: <b className="text-amber-300">{spreadVal.toFixed(2)}</b>
            </span>
            <span className="text-emerald-400">
              {marketStatus === 'binance-live' ? 'BINANCE WS' : 'SYNCING'}
            </span>
          </div>

          <div className="space-y-[2px]">
            {topBids.map((lvl, i) => {
              const pct = Math.min(100, (lvl.total / maxBookTotal) * 100);
              return (
                <div
                  key={`b-${i}`}
                  className="relative flex items-center justify-between overflow-hidden px-1 py-[1px]"
                >
                  <div
                    className="pointer-events-none absolute inset-y-0 right-0 bg-emerald-500/20"
                    style={{ width: `${pct}%` }}
                  />
                  <span className="relative text-emerald-400">{formatPrice(lvl.price)}</span>
                  <span className="relative text-slate-300">{lvl.qty.toFixed(3)}</span>
                  <span className="relative text-slate-500">
                    ${formatCompact(lvl.price * lvl.qty)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* ─── TOP-RIGHT: 2 STACKED SUB-PANELS (5 cols) ─── */}
      <div className="flex flex-col gap-1.5 lg:col-span-5">
        {/* 上子块：多源基差与动量对比 */}
        <section className="flex flex-col rounded border border-border/80 bg-[#060911]/95 px-2.5 py-1.5">
          <div className="flex items-center justify-between border-b border-border/50 pb-1">
            <div className="flex items-center gap-1.5 font-mono text-[10px] font-bold tracking-wider text-slate-200">
              <span className="text-amber-400">◆</span>
              <span>FEED LATENCY &amp; BASIS · SPOT / EMA / AI IMPACT</span>
            </div>
            <span className="font-mono text-[8px] text-slate-500">WHITE=SPOT · CYAN=EMA · GOLD=AI</span>
          </div>

          <div className="mt-1 grid grid-cols-12 gap-2">
            <div className="col-span-9 h-[86px]">
              <MultiSourceBasisCanvas candles={candles} impactSeries={impactSeries} />
            </div>
            <div className="col-span-3 flex flex-col justify-between border-l border-border/50 pl-2 font-mono">
              <div>
                <div className="text-[8px] text-slate-500">AI LATENCY</div>
                <div className="text-[11px] font-bold text-amber-300 tabular-nums">
                  {dsLatency ? `${dsLatency} MS` : '142 MS'}
                </div>
              </div>
              <div>
                <div className="text-[8px] text-slate-500">FUNDING</div>
                <div className="text-[11px] font-bold text-sky-300 tabular-nums">
                  {(ticker.fundingRate * 100).toFixed(4)}%
                </div>
              </div>
              <div>
                <div className="text-[8px] text-slate-500">NEURAL BIAS</div>
                <div
                  className={cn(
                    'text-[11px] font-bold',
                    biasSide === 'LONG'
                      ? 'text-emerald-400'
                      : biasSide === 'SHORT'
                        ? 'text-rose-400'
                        : 'text-amber-300'
                  )}
                >
                  {biasLabel}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 下子块：WIRE INSPECTOR 滚动实时采集数据流 */}
        <section className="flex flex-1 flex-col rounded border border-border/80 bg-[#060911]/95 px-2.5 py-1.5">
          <div className="flex items-center justify-between border-b border-border/50 pb-1">
            <div className="flex items-center gap-1.5 font-mono text-[10px] font-bold tracking-wider text-slate-200">
              <span className="text-cyan-400">◆</span>
              <span>WIRE INSPECTOR · BINANCE + NEWS + HYPERLIQUID</span>
            </div>
            <span className="font-mono text-[8px] text-emerald-400">● STREAMING</span>
          </div>

          <div className="mt-1 grid flex-1 grid-cols-12 gap-2">
            <div className="col-span-9 max-h-[104px] space-y-[2px] overflow-hidden font-mono text-[9px] leading-tight">
              {telemetry.slice(0, 8).map((pkt) => (
                <div key={pkt.id} className="flex items-center gap-1.5 truncate">
                  <span className="shrink-0 text-slate-500">{pkt.time}</span>
                  <span
                    className={cn(
                      'w-[46px] shrink-0 font-bold',
                      pkt.channel === 'BINANCE'
                        ? 'text-emerald-400'
                        : pkt.channel === 'NEWS'
                          ? 'text-amber-300'
                          : pkt.channel === 'WHALE'
                            ? 'text-sky-400'
                            : pkt.channel === 'AI'
                              ? 'text-violet-300'
                              : 'text-rose-400'
                    )}
                  >
                    {pkt.channel}
                  </span>
                  <span className="truncate text-slate-300">{pkt.text}</span>
                </div>
              ))}
            </div>

            <div className="col-span-3 flex flex-col justify-between border-l border-border/50 pl-2 font-mono">
              <div>
                <div className="text-[8px] text-slate-500">MSG / S</div>
                <div className="text-[11px] font-bold text-slate-100 tabular-nums">{msgPerSec}</div>
              </div>
              <div>
                <div className="text-[8px] text-slate-500">NEWS / WHALE</div>
                <div className="text-[11px] font-bold text-sky-300 tabular-nums">
                  {newsCount} / {whaleCount}
                </div>
              </div>
              <div>
                <div className="text-[8px] text-slate-500">LLM CORE</div>
                <div className="text-[10px] font-bold text-emerald-400">
                  {dsEnabled ? 'DEEPSEEK' : 'RULES'}
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
