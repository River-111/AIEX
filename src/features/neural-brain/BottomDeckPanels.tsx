import { useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { CandleBar, SymbolCode } from '@/shared/binance/types';
import { cn, formatPrice, formatSignedUsd } from '@/shared/lib/cn';
import type { TradeRecord } from '@/shared/paper-engine/paperStore';
import type { SmartMoneyTrader, SymbolConsensus } from '@/shared/smart-money/smartMoneyStore';

interface BottomDeckPanelsProps {
  activeSymbol: SymbolCode;
  candles: CandleBar[];
  lastPrice: number;
  traders: SmartMoneyTrader[];
  consensus: Record<SymbolCode, SymbolConsensus>;
  smLoading: boolean;
  onRefreshSmartMoney: () => void;
  tradeHistory: TradeRecord[];
  winRatePct: number;
  riskPerTradeUsd: number;
  lossBudgetLeft: number;
  dailyLossLimit: number;
  atrStopPct: number;
  autoRunning: boolean;
}

function formatCompactUsd(val: number): string {
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(1)}K`;
  return `${sign}$${abs.toFixed(0)}`;
}

/** 复刻视频右下角「RESOLUTION FUNNEL 3D」：3D 透视波动率漏斗与利润守护轨迹 */
function VolatilityFunnelCanvas({
  candles,
  lastPrice,
  atrStopPct,
}: {
  candles: CandleBar[];
  lastPrice: number;
  atrStopPct: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dataRef = useRef({ candles, lastPrice, atrStopPct });
  dataRef.current = { candles, lastPrice, atrStopPct };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const parent = canvas.parentElement;
    if (!parent) return;

    let rafId = 0;
    let phase = 0;
    let lastDrawTs = 0;

    const render = (now: number) => {
      rafId = requestAnimationFrame(render);
      // 限制在 ~24fps，足够丝滑且大幅降低 CPU 占用
      if (now - lastDrawTs < 40) return;
      lastDrawTs = now;
      phase += 0.04;

      const { candles: curCandles, lastPrice: curLastPrice, atrStopPct: curAtr } = dataRef.current;

      const w = parent.clientWidth || 420;
      const h = parent.clientHeight || 155;
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        canvas.style.width = `${w}px`;
        canvas.style.height = `${h}px`;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const leftX = 28;
      const rightX = w - 68;
      const midY = h * 0.52;
      const spanX = rightX - leftX;

      // 1. 透视漏斗包络线（由宽向右侧止盈/结算环收敛）
      const rStartY = h * 0.4;
      const rEndY = h * 0.14;

      ctx.strokeStyle = 'rgba(148,163,184,0.16)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(leftX, midY - rStartY);
      ctx.lineTo(rightX, midY - rEndY);
      ctx.moveTo(leftX, midY + rStartY);
      ctx.lineTo(rightX, midY + rEndY);
      ctx.stroke();

      // 中心基准虚线
      ctx.strokeStyle = 'rgba(148,163,184,0.14)';
      ctx.setLineDash([3, 4]);
      ctx.beginPath();
      ctx.moveTo(leftX, midY);
      ctx.lineTo(rightX, midY);
      ctx.stroke();
      ctx.setLineDash([]);

      // 2. 3D 透视椭圆环（4 道沿时间轴收缩的环）
      const ringPositions = [0.22, 0.52, 0.78, 1.0];
      ringPositions.forEach((ratio, idx) => {
        const x = leftX + spanX * ratio;
        const ry = rStartY + (rEndY - rStartY) * ratio;
        const rx = ry * 0.34;
        ctx.beginPath();
        ctx.ellipse(x, midY, rx, ry, 0, 0, Math.PI * 2);
        ctx.strokeStyle =
          idx === ringPositions.length - 1
            ? 'rgba(226, 232, 240, 0.58)'
            : 'rgba(148, 163, 184, 0.15)';
        ctx.lineWidth = idx === ringPositions.length - 1 ? 1.4 : 1;
        ctx.stroke();
      });

      // 3. 实时价格轨迹曲线（双层描边代替高开销 shadowBlur）
      const slice = curCandles.slice(-34);
      const refPrice = slice.length > 0 ? slice[0].close : curLastPrice || 1;
      const prices =
        slice.length >= 2
          ? slice.map((c) => c.close)
          : Array.from({ length: 24 }, (_, i) => refPrice * (1 + Math.sin(i * 0.35 + phase) * 0.002));

      const maxDev = Math.max(
        refPrice * (curAtr / 100),
        ...prices.map((p) => Math.abs(p - refPrice)),
        1e-6
      );

      let lastPtX = leftX;
      let lastPtY = midY;

      for (let i = 1; i < prices.length; i++) {
        const t0 = (i - 1) / (prices.length - 1);
        const t1 = i / (prices.length - 1);
        const x0 = leftX + spanX * t0 * 0.94;
        const x1 = leftX + spanX * t1 * 0.94;

        const r0 = rStartY + (rEndY - rStartY) * t0 * 0.94;
        const r1 = rStartY + (rEndY - rStartY) * t1 * 0.94;

        const y0 = midY - ((prices[i - 1] - refPrice) / maxDev) * r0 * 0.78;
        const y1 = midY - ((prices[i] - refPrice) / maxDev) * r1 * 0.78;

        const above = prices[i] >= refPrice;
        // 底层半透明辉光
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.strokeStyle = above ? 'rgba(52,211,153,0.28)' : 'rgba(251,113,133,0.28)';
        ctx.lineWidth = 5;
        ctx.stroke();
        // 顶层锐利主线
        ctx.strokeStyle = above ? '#34d399' : '#fb7185';
        ctx.lineWidth = 1.8;
        ctx.stroke();

        lastPtX = x1;
        lastPtY = y1;
      }

      // 4. 当前轨迹前端发光脉冲球（无 shadowBlur）
      const pulseR = 3.8 + Math.sin(phase * 2.2) * 1.2;
      ctx.beginPath();
      ctx.arc(lastPtX, lastPtY, pulseR * 2.4, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(52,211,153,0.28)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(lastPtX, lastPtY, pulseR, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();

      // 5. 右侧 TP / MARK / SL 标注
      ctx.font = 'bold 9px ui-monospace, monospace';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#34d399';
      ctx.fillText('▲ TP 1.8R', rightX + 10, midY - rEndY + 2);

      ctx.fillStyle = '#facc15';
      ctx.fillText('● GUARD', rightX + 10, midY + 3);

      ctx.fillStyle = '#fb7185';
      ctx.fillText(`▼ SL -${curAtr.toFixed(2)}%`, rightX + 10, midY + rEndY + 5);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, []);

  return <canvas ref={canvasRef} className="h-full w-full" />;
}

export function BottomDeckPanels({
  activeSymbol,
  candles,
  lastPrice,
  traders,
  consensus,
  smLoading,
  onRefreshSmartMoney,
  tradeHistory,
  winRatePct,
  riskPerTradeUsd,
  lossBudgetLeft,
  dailyLossLimit,
  atrStopPct,
  autoRunning,
}: BottomDeckPanelsProps) {
  const [tapeTab, setTapeTab] = useState<'whale' | 'fills'>('whale');

  const whaleRows = useMemo(() => {
    const out: Array<{
      id: string;
      trader: string;
      coin: string;
      side: 'LONG' | 'SHORT';
      entryPrice: number;
      notionalUsd: number;
      leverage: number;
      unrealizedPnl: number;
    }> = [];
    traders.forEach((t) => {
      t.positions.forEach((p, idx) => {
        out.push({
          id: `${t.address}-${p.coin}-${idx}`,
          trader: t.displayName,
          coin: p.coin,
          side: p.side,
          entryPrice: p.entryPrice,
          notionalUsd: p.notionalUsd,
          leverage: p.leverage,
          unrealizedPnl: p.unrealizedPnl,
        });
      });
    });
    return out.sort((a, b) => b.notionalUsd - a.notionalUsd).slice(0, 9);
  }, [traders]);

  const activeCons = consensus[activeSymbol];
  const lastFill = tradeHistory[0];

  return (
    <div className="grid grid-cols-1 gap-1.5 lg:grid-cols-12">
      {/* ─── BOTTOM-LEFT: ◆ HYPERLIQUID SMART MONEY & EXECUTION TAPE (6 cols) ─── */}
      <section className="flex flex-col justify-between rounded border border-border/80 bg-[#060911]/95 px-2.5 py-2 lg:col-span-6">
        <div>
          <div className="flex items-center justify-between border-b border-border/50 pb-1">
            <div className="flex items-center gap-2 font-mono text-[10px] font-bold tracking-wider text-slate-200">
              <span className="text-sky-400">◆</span>
              <span>HYPERLIQUID WHALES &amp; EXECUTION TAPE</span>
            </div>
            <div className="flex items-center gap-1.5 font-mono text-[9px]">
              <button
                type="button"
                onClick={() => setTapeTab('whale')}
                className={cn(
                  'rounded px-1.5 py-0.5 transition',
                  tapeTab === 'whale'
                    ? 'bg-sky-500/20 text-sky-300'
                    : 'text-slate-400 hover:text-slate-200'
                )}
              >
                WHALE POS ({whaleRows.length})
              </button>
              <button
                type="button"
                onClick={() => setTapeTab('fills')}
                className={cn(
                  'rounded px-1.5 py-0.5 transition',
                  tapeTab === 'fills'
                    ? 'bg-amber-500/20 text-amber-300'
                    : 'text-slate-400 hover:text-slate-200'
                )}
              >
                FILLS ({tradeHistory.length})
              </button>
              <button
                type="button"
                onClick={onRefreshSmartMoney}
                title="刷新 Hyperliquid 聪明钱"
                className="rounded p-0.5 text-slate-400 hover:bg-white/5 hover:text-slate-200"
              >
                <RefreshCw className={cn('h-3 w-3', smLoading && 'animate-spin')} />
              </button>
            </div>
          </div>

          <div className="mt-1.5 grid grid-cols-12 gap-2">
            {/* 左 8 列：密集等宽流水表 */}
            <div className="col-span-8 max-h-[148px] overflow-y-auto font-mono text-[9px] tabular-nums">
              {tapeTab === 'whale' ? (
                <table className="w-full border-collapse text-left">
                  <thead className="sticky top-0 bg-[#060911] text-[8px] text-slate-500">
                    <tr>
                      <th className="py-0.5">COIN</th>
                      <th className="py-0.5">SIDE</th>
                      <th className="py-0.5">WHALE</th>
                      <th className="py-0.5 text-right">NOTIONAL</th>
                      <th className="py-0.5 text-right">PNL</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.03]">
                    {whaleRows.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-slate-500">
                          {smLoading ? 'SYNCING HYPERLIQUID WHALES...' : 'NO WHALE POSITIONS'}
                        </td>
                      </tr>
                    ) : (
                      whaleRows.map((row) => (
                        <tr key={row.id} className="hover:bg-white/[0.02]">
                          <td className="py-0.5 font-bold text-slate-200">
                            {row.coin}
                            <span className="ml-1 text-[8px] text-slate-500">{row.leverage}x</span>
                          </td>
                          <td className="py-0.5">
                            <span
                              className={cn(
                                'rounded px-1 py-0.2 text-[8px] font-bold',
                                row.side === 'LONG'
                                  ? 'bg-emerald-500/15 text-emerald-400'
                                  : 'bg-rose-500/15 text-rose-400'
                              )}
                            >
                              {row.side}
                            </span>
                          </td>
                          <td className="max-w-[76px] truncate py-0.5 text-slate-400">
                            {row.trader}
                          </td>
                          <td className="py-0.5 text-right text-amber-300">
                            {formatCompactUsd(row.notionalUsd)}
                          </td>
                          <td
                            className={cn(
                              'py-0.5 text-right font-semibold',
                              row.unrealizedPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                            )}
                          >
                            {formatCompactUsd(row.unrealizedPnl)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              ) : (
                <table className="w-full border-collapse text-left">
                  <thead className="sticky top-0 bg-[#060911] text-[8px] text-slate-500">
                    <tr>
                      <th className="py-0.5">TIME</th>
                      <th className="py-0.5">SYM</th>
                      <th className="py-0.5">ACT</th>
                      <th className="py-0.5 text-right">PX</th>
                      <th className="py-0.5 text-right">PNL</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.03]">
                    {tradeHistory.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-slate-500">
                          NO EXECUTION FILLS YET
                        </td>
                      </tr>
                    ) : (
                      tradeHistory.slice(0, 10).map((r) => {
                        const isLong = r.action.includes('LONG');
                        return (
                          <tr key={r.id} className="hover:bg-white/[0.02]">
                            <td className="py-0.5 text-slate-500">
                              {new Date(r.timestamp).toLocaleTimeString('zh-CN', { hour12: false })}
                            </td>
                            <td className="py-0.5 font-bold text-slate-200">
                              {r.symbol.replace('USDT', '')}
                            </td>
                            <td className="py-0.5">
                              <span
                                className={cn(
                                  'rounded px-1 text-[8px] font-bold',
                                  isLong
                                    ? 'bg-emerald-500/15 text-emerald-400'
                                    : 'bg-rose-500/15 text-rose-400'
                                )}
                              >
                                {r.action.replace('_', ' ')}
                              </span>
                            </td>
                            <td className="py-0.5 text-right text-slate-300">
                              {formatPrice(r.price)}
                            </td>
                            <td
                              className={cn(
                                'py-0.5 text-right font-semibold',
                                (r.realizedPnl ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                              )}
                            >
                              {r.realizedPnl !== undefined ? formatSignedUsd(r.realizedPnl) : '--'}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              )}
            </div>

            {/* 右 4 列：BTC / ETH / SOL 聪明钱多空共识深度条 */}
            <div className="col-span-4 flex flex-col justify-between border-l border-border/50 pl-2 font-mono">
              <div className="text-[8px] tracking-wider text-slate-500">WHALE CONSENSUS DEPTH</div>
              <div className="my-1 space-y-2">
                {(['BTCUSDT', 'ETHUSDT', 'SOLUSDT'] as SymbolCode[]).map((sym) => {
                  const c = consensus[sym];
                  const tot = (c?.longNotionalUsd ?? 0) + (c?.shortNotionalUsd ?? 0);
                  const longPct = tot > 0 ? ((c?.longNotionalUsd ?? 0) / tot) * 100 : 50;
                  return (
                    <div key={sym}>
                      <div className="flex items-center justify-between text-[9px]">
                        <span className="font-bold text-slate-200">{sym.replace('USDT', '')}</span>
                        <span
                          className={cn(
                            'text-[8px] font-bold',
                            c?.dominantSide === 'LONG'
                              ? 'text-emerald-400'
                              : c?.dominantSide === 'SHORT'
                                ? 'text-rose-400'
                                : 'text-slate-400'
                          )}
                        >
                          {c?.dominantSide ?? 'NEUTRAL'} {c?.consensusPct ?? 50}%
                        </span>
                      </div>
                      <div className="mt-0.5 flex h-2 w-full overflow-hidden rounded-sm bg-slate-800">
                        <div
                          className="h-full bg-emerald-500/80 transition-all"
                          style={{ width: `${longPct}%` }}
                        />
                        <div
                          className="h-full bg-rose-500/80 transition-all"
                          style={{ width: `${100 - longPct}%` }}
                        />
                      </div>
                      <div className="mt-0.5 flex justify-between text-[8px] text-slate-500">
                        <span>L {formatCompactUsd(c?.longNotionalUsd ?? 0)}</span>
                        <span>S {formatCompactUsd(c?.shortNotionalUsd ?? 0)}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="text-[8px] text-slate-500">
                TOP 18 MONTHLY PROFITABLE WALLETS
              </div>
            </div>
          </div>
        </div>

        {/* 底部 4 格霓虹边框 KPI 条（复刻视频底栏） */}
        <div className="mt-2 grid grid-cols-4 gap-1.5 font-mono">
          <div className="rounded border border-emerald-500/60 bg-emerald-500/[0.06] px-2 py-1">
            <div className="text-[8px] text-slate-400">LAST FILL</div>
            <div className="truncate text-[11px] font-bold text-emerald-300 tabular-nums">
              {lastFill
                ? `${lastFill.action.includes('LONG') ? 'LONG' : 'SHORT'} ${lastFill.symbol.replace('USDT', '')}`
                : 'STANDBY'}
            </div>
          </div>
          <div className="rounded border border-sky-500/60 bg-sky-500/[0.06] px-2 py-1">
            <div className="text-[8px] text-slate-400">WHALE BIAS</div>
            <div className="truncate text-[11px] font-bold text-sky-300 tabular-nums">
              {activeCons?.dominantSide ?? 'NEUTRAL'} {activeCons?.consensusPct ?? 50}%
            </div>
          </div>
          <div className="rounded border border-amber-500/60 bg-amber-500/[0.06] px-2 py-1">
            <div className="text-[8px] text-slate-400">WIN RATE</div>
            <div className="text-[11px] font-bold text-amber-300 tabular-nums">
              {winRatePct.toFixed(1)}%
            </div>
          </div>
          <div className="rounded border border-cyan-500/60 bg-cyan-500/[0.06] px-2 py-1">
            <div className="text-[8px] text-slate-400">ACTIVE WHALES</div>
            <div className="text-[11px] font-bold text-cyan-300 tabular-nums">
              {traders.length} TRACKED
            </div>
          </div>
        </div>
      </section>

      {/* ─── BOTTOM-RIGHT: ◆ RISK GUARDIAN · 3D VOLATILITY CONE (6 cols) ─── */}
      <section className="flex flex-col justify-between rounded border border-border/80 bg-[#060911]/95 px-2.5 py-2 lg:col-span-6">
        <div>
          <div className="flex items-center justify-between border-b border-border/50 pb-1">
            <div className="flex items-center gap-1.5 font-mono text-[10px] font-bold tracking-wider text-slate-200">
              <span className="text-emerald-400">◆</span>
              <span>RISK GUARDIAN 3D · ATR VOLATILITY CONE &amp; TP FUNNEL</span>
            </div>
            <span className="font-mono text-[8px] text-slate-400">
              1R PARTIAL 50% · BREAKEVEN LOCK
            </span>
          </div>

          <div className="mt-1 h-[148px] w-full">
            <VolatilityFunnelCanvas
              candles={candles}
              lastPrice={lastPrice}
              atrStopPct={atrStopPct}
            />
          </div>
        </div>

        {/* 底部 4 格霓虹边框 KPI 条 */}
        <div className="mt-2 grid grid-cols-4 gap-1.5 font-mono">
          <div className="rounded border border-sky-500/60 bg-sky-500/[0.06] px-2 py-1">
            <div className="text-[8px] text-slate-400">ATR STOP</div>
            <div className="text-[11px] font-bold text-sky-300 tabular-nums">
              ±{atrStopPct.toFixed(2)}%
            </div>
          </div>
          <div className="rounded border border-indigo-500/60 bg-indigo-500/[0.06] px-2 py-1">
            <div className="text-[8px] text-slate-400">RISK / TRADE</div>
            <div className="text-[11px] font-bold text-indigo-300 tabular-nums">
              ${riskPerTradeUsd}
            </div>
          </div>
          <div className="rounded border border-emerald-500/60 bg-emerald-500/[0.06] px-2 py-1">
            <div className="text-[8px] text-slate-400">LOSS BUDGET</div>
            <div className="text-[11px] font-bold text-emerald-300 tabular-nums">
              ${lossBudgetLeft.toFixed(0)} / ${dailyLossLimit}
            </div>
          </div>
          <div className="rounded border border-amber-500/60 bg-amber-500/[0.06] px-2 py-1">
            <div className="text-[8px] text-slate-400">GUARDIAN</div>
            <div className="text-[11px] font-bold text-amber-300">
              {autoRunning ? 'ARMED' : 'MANUAL'}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
