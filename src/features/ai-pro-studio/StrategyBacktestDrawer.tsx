import { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  FlaskConical,
  Loader2,
  Play,
  ShieldAlert,
} from 'lucide-react';
import { useAiProStore } from '@/shared/ai-pro/aiProStore';
import { closedBars, crossAt, ema } from '@/shared/ai-pro/paperSignal';
import type { AiStrategy, StrategyBacktestMetrics, StrategyInterval } from '@/shared/ai-pro/types';
import type { SymbolCode } from '@/shared/binance/types';
import { useLayoutStore } from '@/shared/layout/layoutStore';
import { cn, formatUsd } from '@/shared/lib/cn';

interface SimpleBar {
  time: number;
  close: number;
  high: number;
  low: number;
}

interface TradeRecord {
  id: number;
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  exitPrice: number;
  barsHeld: number;
  reason: '止盈' | '止损' | '反向信号';
  pnlUsd: number;
  returnPct: number;
  feeUsd: number;
}

interface ExtendedBacktestDetail {
  benchmarkCurve: number[];
  calmarRatio: number;
  alphaPct: number;
  longTrades: number;
  longWins: number;
  longPnlUsd: number;
  shortTrades: number;
  shortWins: number;
  shortPnlUsd: number;
  maxConsecutiveWins: number;
  maxConsecutiveLosses: number;
  avgBarsHeld: number;
  totalFeeUsd: number;
  trades: TradeRecord[];
}

const SYMBOLS: SymbolCode[] = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'];
const INTERVALS: StrategyInterval[] = ['15m', '1h', '4h'];
const RANGE_PRESETS = [
  { id: '7d', label: '近 7 天', days: 7 },
  { id: '30d', label: '近 30 天', days: 30 },
  { id: '90d', label: '近 90 天', days: 90 },
  { id: '180d', label: '近 180 天', days: 180 },
] as const;

function calcBarsLimit(interval: StrategyInterval, days: number): number {
  const barsPerDay = interval === '15m' ? 96 : interval === '1h' ? 24 : 6;
  return Math.min(1000, Math.max(120, Math.round(barsPerDay * days)));
}

async function fetchCustomBars(
  symbol: string,
  interval: StrategyInterval,
  days: number
): Promise<{ bars: SimpleBar[]; real: boolean }> {
  const limit = calcBarsLimit(interval, days);
  try {
    const res = await fetch(
      `/binance-fapi/fapi/v1/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const raw = (await res.json()) as Array<[number, string, string, string, string]>;
    if (!Array.isArray(raw) || raw.length < 60) throw new Error('insufficient bars');
    return {
      bars: closedBars(
        raw.map((r) => ({
          time: Math.floor(r[0] / 1000),
          high: Number(r[2]),
          low: Number(r[3]),
          close: Number(r[4]),
        })),
        interval,
        Date.now()
      ),
      real: true,
    };
  } catch {
    const base = symbol === 'BTCUSDT' ? 88000 : symbol === 'ETHUSDT' ? 3100 : 185;
    const bars: SimpleBar[] = [];
    let price = base;
    let seed = symbol.charCodeAt(0) * 97 + interval.charCodeAt(0) * 31 + days * 13;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296 - 0.492;
    };
    const nowSec = Math.floor(Date.now() / 1000);
    const stepSec = interval === '15m' ? 900 : interval === '1h' ? 3600 : 14400;
    for (let i = 0; i < limit; i++) {
      const delta = rand() * 0.018;
      price = Math.max(base * 0.6, price * (1 + delta));
      bars.push({
        time: nowSec - (limit - i) * stepSec,
        close: price,
        high: price * 1.006,
        low: price * 0.994,
      });
    }
    return { bars, real: false };
  }
}

function simulateDetailedBacktest(
  strategy: AiStrategy,
  bars: SimpleBar[],
  real: boolean,
  initialCapital: number,
  feeRatePct: number
): { metrics: StrategyBacktestMetrics; detail: ExtendedBacktestDetail } {
  const sigNode = strategy.nodes.find((n) => n.id === 'node-signal');
  const execNode = strategy.nodes.find((n) => n.id === 'node-exec');
  const exitNode = strategy.nodes.find((n) => n.id === 'node-exit');

  const emaFastP = Number(sigNode?.params.find((p) => p.key === 'emaFast')?.value ?? 20);
  const emaSlowP = Number(sigNode?.params.find((p) => p.key === 'emaSlow')?.value ?? 50);
  const lev = Math.min(20, Math.max(1, Number(execNode?.params.find((p) => p.key === 'leverage')?.value ?? 5)));
  const slPct = Number(exitNode?.params.find((p) => p.key === 'stopLossPct')?.value ?? 2.0) / 100;
  const tpPct = Number(exitNode?.params.find((p) => p.key === 'takeProfitPct')?.value ?? 5.0) / 100;

  const closes = bars.map((b) => b.close);
  const fast = ema(closes, emaFastP);
  const slow = ema(closes, emaSlowP);

  let equity = initialCapital;
  let peak = equity;
  let maxDd = 0;
  let wins = 0;
  let losses = 0;
  let grossWin = 0;
  let grossLoss = 0;
  let longTrades = 0;
  let longWins = 0;
  let longPnlUsd = 0;
  let shortTrades = 0;
  let shortWins = 0;
  let shortPnlUsd = 0;
  let curWinStreak = 0;
  let curLossStreak = 0;
  let maxConsecutiveWins = 0;
  let maxConsecutiveLosses = 0;
  let totalBarsHeld = 0;
  let totalFeeUsd = 0;

  const curve: number[] = [equity];
  const benchmarkCurve: number[] = [initialCapital];
  const returns: number[] = [];
  const trades: TradeRecord[] = [];

  const startIdx = Math.max(emaSlowP, 20);
  const startPrice = bars[startIdx]?.close ?? bars[0]?.close ?? 1;
  const feeRoundtrip = (feeRatePct / 100) * 2;

  let inPos: { entry: number; side: 'LONG' | 'SHORT'; entryIdx: number } | null = null;

  for (let i = startIdx; i < bars.length; i++) {
    const bar = bars[i];
    const cross = crossAt(fast, slow, i);
    if (inPos) {
      const dir = inPos.side === 'LONG' ? 1 : -1;
      const move = ((bar.close - inPos.entry) / inPos.entry) * dir;
      const hitTp = move >= tpPct;
      const hitSl = move <= -slPct;
      const crossExit = cross !== null && cross !== inPos.side;

      if (hitTp || hitSl || crossExit) {
        const grossMove = hitTp ? tpPct : hitSl ? -slPct : move;
        const posNotional = Math.min(equity * 0.25 * lev, equity * lev * 0.6);
        const feeUsd = posNotional * feeRoundtrip;
        const pnl = posNotional * grossMove - feeUsd;
        const prevEq = equity;
        equity = Math.max(initialCapital * 0.05, equity + pnl);
        totalFeeUsd += feeUsd;
        returns.push(pnl / Math.max(prevEq, 1));

        const barsHeld = i - inPos.entryIdx;
        totalBarsHeld += barsHeld;

        if (pnl >= 0) {
          wins++;
          grossWin += pnl;
          curWinStreak++;
          curLossStreak = 0;
          if (curWinStreak > maxConsecutiveWins) maxConsecutiveWins = curWinStreak;
        } else {
          losses++;
          grossLoss += Math.abs(pnl);
          curLossStreak++;
          curWinStreak = 0;
          if (curLossStreak > maxConsecutiveLosses) maxConsecutiveLosses = curLossStreak;
        }

        if (inPos.side === 'LONG') {
          longTrades++;
          if (pnl >= 0) longWins++;
          longPnlUsd += pnl;
        } else {
          shortTrades++;
          if (pnl >= 0) shortWins++;
          shortPnlUsd += pnl;
        }

        trades.push({
          id: trades.length + 1,
          side: inPos.side,
          entryPrice: inPos.entry,
          exitPrice: bar.close,
          barsHeld,
          reason: hitTp ? '止盈' : hitSl ? '止损' : '反向信号',
          pnlUsd: pnl,
          returnPct: (grossMove - feeRoundtrip) * 100,
          feeUsd,
        });
        inPos = null;
      }
    } else if (cross) {
      inPos = { entry: bar.close, side: cross, entryIdx: i };
    }

    peak = Math.max(peak, equity);
    const dd = ((peak - equity) / peak) * 100;
    if (dd > maxDd) maxDd = dd;
    curve.push(equity);
    benchmarkCurve.push(initialCapital * (bar.close / startPrice));
  }

  const totalTrades = wins + losses;
  const netReturnPct = ((equity - initialCapital) / initialCapital) * 100;
  const benchmarkReturnPct =
    bars.length > startIdx ? ((bars[bars.length - 1].close - startPrice) / startPrice) * 100 : 0;
  const winRatePct = totalTrades > 0 ? (wins / totalTrades) * 100 : 0;
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 3.5 : 0;
  const avgR = returns.length > 0 ? returns.reduce((a, b) => a + b, 0) / returns.length : 0;
  const stdR =
    returns.length > 1
      ? Math.sqrt(returns.reduce((a, r) => a + (r - avgR) ** 2, 0) / returns.length)
      : 1;
  const sharpeRatio = stdR > 0 ? (avgR / stdR) * Math.sqrt(Math.max(totalTrades, 1)) : 0;
  const calmarRatio = maxDd > 0.1 ? netReturnPct / maxDd : netReturnPct;

  return {
    metrics: {
      netReturnPct,
      benchmarkReturnPct,
      winRatePct,
      maxDrawdownPct: maxDd,
      profitFactor,
      sharpeRatio,
      totalTrades,
      barsCount: bars.length,
      equityCurve: curve,
      dataSource: real ? 'BINANCE_REAL' : 'SIMULATED_FALLBACK',
      ranAt: Date.now(),
    },
    detail: {
      benchmarkCurve,
      calmarRatio,
      alphaPct: netReturnPct - benchmarkReturnPct,
      longTrades,
      longWins,
      longPnlUsd,
      shortTrades,
      shortWins,
      shortPnlUsd,
      maxConsecutiveWins,
      maxConsecutiveLosses,
      avgBarsHeld: totalTrades > 0 ? totalBarsHeld / totalTrades : 0,
      totalFeeUsd,
      trades: trades.reverse(),
    },
  };
}

interface StrategyBacktestDrawerProps {
  strategy: AiStrategy;
  marked?: boolean;
  onBackToCanvas?: () => void;
  onProceedToDeploy?: () => void;
}

export function StrategyBacktestDrawer({
  strategy,
  onBackToCanvas,
  onProceedToDeploy,
}: StrategyBacktestDrawerProps) {
  const saveBacktestMetrics = useAiProStore((s) => s.saveBacktestMetrics);
  const setActivePage = useLayoutStore((s) => s.setActivePage);

  const [symbol, setSymbol] = useState<SymbolCode>(strategy.symbol);
  const [interval, setInterval] = useState<StrategyInterval>(strategy.interval);
  const [rangeDays, setRangeDays] = useState<number>(30);
  const [initialCapital, setInitialCapital] = useState<number>(10_000);
  const [feeRatePct, setFeeRatePct] = useState<number>(0.04);
  const [running, setRunning] = useState(false);
  const [detail, setDetail] = useState<ExtendedBacktestDetail | null>(null);

  const metrics = strategy.backtestMetrics;

  async function handleRun() {
    setRunning(true);
    try {
      const { bars, real } = await fetchCustomBars(symbol, interval, rangeDays);
      const res = simulateDetailedBacktest(strategy, bars, real, initialCapital, feeRatePct);
      setDetail(res.detail);
      if (
        useAiProStore.getState().strategies.find((s) => s.id === strategy.id)?.version ===
        strategy.version
      ) {
        saveBacktestMetrics(strategy.id, res.metrics);
      }
    } finally {
      setRunning(false);
    }
  }

  // 生成净值与基准双折线
  let strategyLine = '';
  let benchmarkLine = '';
  if (metrics && metrics.equityCurve.length > 1) {
    const bench = detail?.benchmarkCurve ?? [];
    const allVals = [...metrics.equityCurve, ...bench];
    const min = Math.min(...allVals);
    const max = Math.max(...allVals);
    const range = Math.max(max - min, 1);

    strategyLine = metrics.equityCurve
      .map((val, idx) => {
        const x = (idx / (metrics.equityCurve.length - 1)) * 600;
        const y = 130 - ((val - min) / range) * 110;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');

    if (bench.length > 1) {
      benchmarkLine = bench
        .map((val, idx) => {
          const x = (idx / (bench.length - 1)) * 600;
          const y = 130 - ((val - min) / range) * 110;
          return `${x.toFixed(1)},${y.toFixed(1)}`;
        })
        .join(' ');
    }
  }

  return (
    <div className="flex min-h-full flex-col rounded-xl border border-border bg-card">
      {/* 顶部自定义回测参数条 */}
      <div className="border-b border-border bg-muted/20 px-4 py-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap items-end gap-2.5 text-xs">
            <label className="space-y-1">
              <span className="block text-[10px] text-muted-foreground">回测币种</span>
              <select
                value={symbol}
                onChange={(e) => setSymbol(e.target.value as SymbolCode)}
                className="rounded-lg border border-input bg-card px-2.5 py-1.5 text-xs text-foreground font-tabular"
              >
                {SYMBOLS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="block text-[10px] text-muted-foreground">K 线周期</span>
              <select
                value={interval}
                onChange={(e) => setInterval(e.target.value as StrategyInterval)}
                className="rounded-lg border border-input bg-card px-2.5 py-1.5 text-xs text-foreground font-tabular"
              >
                {INTERVALS.map((iv) => (
                  <option key={iv} value={iv}>
                    {iv}
                  </option>
                ))}
              </select>
            </label>

            <div className="space-y-1">
              <span className="block text-[10px] text-muted-foreground">回测时间范围</span>
              <div className="flex rounded-lg border border-input bg-card p-0.5">
                {RANGE_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setRangeDays(p.days)}
                    className={cn(
                      'rounded-md px-2 py-1 text-[11px] transition-colors cursor-pointer',
                      rangeDays === p.days
                        ? 'bg-secondary font-medium text-foreground'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <label className="space-y-1">
              <span className="block text-[10px] text-muted-foreground">初始资金 (U)</span>
              <input
                type="number"
                min={1000}
                step={1000}
                value={initialCapital}
                onChange={(e) => setInitialCapital(Math.max(1000, Number(e.target.value)))}
                className="w-24 rounded-lg border border-input bg-card px-2.5 py-1.5 text-xs text-foreground font-tabular"
              />
            </label>

            <label className="space-y-1">
              <span className="block text-[10px] text-muted-foreground">单边费率 (%)</span>
              <input
                type="number"
                min={0}
                max={0.2}
                step={0.01}
                value={feeRatePct}
                onChange={(e) => setFeeRatePct(Math.max(0, Number(e.target.value)))}
                className="w-20 rounded-lg border border-input bg-card px-2 py-1.5 text-xs text-foreground font-tabular"
              />
            </label>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActivePage('backtest')}
              className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs text-muted-foreground hover:text-foreground cursor-pointer"
            >
              完整实验室
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void handleRun()}
              disabled={running}
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-1.5 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50 cursor-pointer"
            >
              {running ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
              {running ? '计算中...' : '运行自定义回测'}
            </button>
          </div>
        </div>
      </div>

      {/* 主体结果区 */}
      <div className="flex-1 space-y-3.5 overflow-y-auto p-4">
        {!metrics ? (
          <div className="flex h-full min-h-[260px] flex-col items-center justify-center rounded-xl border border-dashed border-border p-8 text-center">
            <FlaskConical className="mb-2 h-8 w-8 text-muted-foreground/50" />
            <p className="text-xs font-medium text-foreground">
              选择上方回测币种与时间范围，立即验证当前策略 ({strategy.version})
            </p>
            <p className="mt-1 max-w-md text-[11px] text-muted-foreground">
              将输出净值与现货基准对比、多空拆分、最大回撤、夏普/卡尔玛比率以及逐笔成交明细。
            </p>
            <button
              type="button"
              onClick={() => void handleRun()}
              className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-1.5 text-xs font-semibold text-primary-foreground hover:opacity-90 cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" />
              立即运行历史回测
            </button>
          </div>
        ) : (
          <>
            {/* 6 大核心指标卡 */}
            <div className="grid grid-cols-2 gap-2.5 @[560px]/studio:grid-cols-3 @[920px]/studio:grid-cols-6 font-tabular">
              <div className="rounded-lg border border-border bg-muted/20 p-2.5">
                <div className="text-[11px] text-muted-foreground">策略净收益率</div>
                <div
                  className={cn(
                    'mt-1 text-base font-bold',
                    metrics.netReturnPct >= 0 ? 'text-buy' : 'text-sell'
                  )}
                >
                  {metrics.netReturnPct >= 0 ? '+' : ''}
                  {metrics.netReturnPct.toFixed(2)}%
                </div>
                <div className="text-[10px] text-muted-foreground">
                  超额 Alpha{' '}
                  <span
                    className={
                      (detail?.alphaPct ?? metrics.netReturnPct - metrics.benchmarkReturnPct) >= 0
                        ? 'text-buy'
                        : 'text-sell'
                    }
                  >
                    {(detail?.alphaPct ?? metrics.netReturnPct - metrics.benchmarkReturnPct) >= 0
                      ? '+'
                      : ''}
                    {(detail?.alphaPct ?? metrics.netReturnPct - metrics.benchmarkReturnPct).toFixed(
                      1
                    )}
                    %
                  </span>
                </div>
              </div>

              <div className="rounded-lg border border-border bg-muted/20 p-2.5">
                <div className="text-[11px] text-muted-foreground">真实胜率</div>
                <div className="mt-1 text-base font-bold text-foreground">
                  {metrics.winRatePct.toFixed(1)}%
                </div>
                <div className="text-[10px] text-muted-foreground">共 {metrics.totalTrades} 笔成交</div>
              </div>

              <div className="rounded-lg border border-border bg-muted/20 p-2.5">
                <div className="text-[11px] text-muted-foreground">最大回撤</div>
                <div className="mt-1 text-base font-bold text-sell">
                  -{metrics.maxDrawdownPct.toFixed(2)}%
                </div>
                <div className="text-[10px] text-muted-foreground">
                  卡尔玛 {(detail?.calmarRatio ?? 0).toFixed(2)}
                </div>
              </div>

              <div className="rounded-lg border border-border bg-muted/20 p-2.5">
                <div className="text-[11px] text-muted-foreground">盈利因子 (PF)</div>
                <div className="mt-1 text-base font-bold text-foreground">
                  {metrics.profitFactor.toFixed(2)}
                </div>
                <div className="text-[10px] text-muted-foreground">
                  {metrics.profitFactor >= 1.2 ? '正期望' : '偏弱'}
                </div>
              </div>

              <div className="rounded-lg border border-border bg-muted/20 p-2.5">
                <div className="text-[11px] text-muted-foreground">夏普比率</div>
                <div className="mt-1 text-base font-bold text-foreground">
                  {metrics.sharpeRatio.toFixed(2)}
                </div>
                <div className="text-[10px] text-muted-foreground">风险调整收益</div>
              </div>

              <div className="rounded-lg border border-border bg-muted/20 p-2.5">
                <div className="text-[11px] text-muted-foreground">行情样本</div>
                <div className="mt-1 text-xs font-semibold text-buy">
                  {metrics.dataSource === 'BINANCE_REAL' ? '币安真实历史' : '离线仿真数据'}
                </div>
                <div className="text-[10px] text-muted-foreground">
                  {symbol} · {metrics.barsCount} 根 K 线
                </div>
              </div>
            </div>

            {/* 净值 vs 现货基准对比曲线 */}
            <div className="rounded-xl border border-border bg-background/50 p-3.5">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-3">
                  <span className="font-medium text-foreground">
                    策略净值曲线 vs 同期现货持有（初始 {formatUsd(initialCapital)} U）
                  </span>
                  <span className="inline-flex items-center gap-1 text-[10px] text-buy">
                    <span className="h-0.5 w-3 bg-buy" /> 策略净值
                  </span>
                  {benchmarkLine && (
                    <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
                      <span className="h-0.5 w-3 border-t border-dashed border-muted-foreground" />{' '}
                      Buy & Hold ({metrics.benchmarkReturnPct >= 0 ? '+' : ''}
                      {metrics.benchmarkReturnPct.toFixed(1)}%)
                    </span>
                  )}
                </div>
              </div>
              <svg viewBox="0 0 600 140" className="h-36 w-full overflow-visible">
                <line x1="0" y1="70" x2="600" y2="70" stroke="var(--border)" strokeDasharray="4 4" />
                {benchmarkLine && (
                  <polyline
                    fill="none"
                    stroke="var(--muted-foreground)"
                    strokeWidth="1.4"
                    strokeDasharray="4 3"
                    opacity="0.7"
                    points={benchmarkLine}
                  />
                )}
                <polyline
                  fill="none"
                  stroke={metrics.netReturnPct >= 0 ? 'var(--buy)' : 'var(--sell)'}
                  strokeWidth="2.2"
                  points={strategyLine}
                />
              </svg>
            </div>

            {/* 多空拆分 & 极端统计 */}
            {detail && (
              <div className="grid grid-cols-1 gap-3 @[720px]/studio:grid-cols-2 font-tabular">
                <div className="rounded-xl border border-border bg-muted/20 p-3 text-xs">
                  <div className="mb-2 font-semibold text-foreground">多空方向拆分表现</div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="rounded-lg border border-border bg-card p-2.5">
                      <div className="text-[11px] text-buy">做多 (LONG)</div>
                      <div className="mt-1 text-sm font-bold text-foreground">
                        {detail.longTrades > 0
                          ? `${((detail.longWins / detail.longTrades) * 100).toFixed(1)}% 胜率`
                          : '无开仓'}
                      </div>
                      <div className="mt-0.5 text-[10px] text-muted-foreground">
                        {detail.longTrades} 笔 · 盈亏{' '}
                        <span className={detail.longPnlUsd >= 0 ? 'text-buy' : 'text-sell'}>
                          {detail.longPnlUsd >= 0 ? '+' : ''}
                          {formatUsd(detail.longPnlUsd)} U
                        </span>
                      </div>
                    </div>
                    <div className="rounded-lg border border-border bg-card p-2.5">
                      <div className="text-[11px] text-sell">做空 (SHORT)</div>
                      <div className="mt-1 text-sm font-bold text-foreground">
                        {detail.shortTrades > 0
                          ? `${((detail.shortWins / detail.shortTrades) * 100).toFixed(1)}% 胜率`
                          : '无开仓'}
                      </div>
                      <div className="mt-0.5 text-[10px] text-muted-foreground">
                        {detail.shortTrades} 笔 · 盈亏{' '}
                        <span className={detail.shortPnlUsd >= 0 ? 'text-buy' : 'text-sell'}>
                          {detail.shortPnlUsd >= 0 ? '+' : ''}
                          {formatUsd(detail.shortPnlUsd)} U
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-border bg-muted/20 p-3 text-xs">
                  <div className="mb-2 font-semibold text-foreground">交易效率与极端风险</div>
                  <div className="grid grid-cols-2 gap-2 text-[11px]">
                    <div className="flex justify-between rounded-lg bg-card px-2.5 py-2 ring-1 ring-border">
                      <span className="text-muted-foreground">最大连胜</span>
                      <span className="font-semibold text-buy">{detail.maxConsecutiveWins} 次</span>
                    </div>
                    <div className="flex justify-between rounded-lg bg-card px-2.5 py-2 ring-1 ring-border">
                      <span className="text-muted-foreground">最大连亏</span>
                      <span className="font-semibold text-sell">{detail.maxConsecutiveLosses} 次</span>
                    </div>
                    <div className="flex justify-between rounded-lg bg-card px-2.5 py-2 ring-1 ring-border">
                      <span className="text-muted-foreground">平均持仓时长</span>
                      <span className="font-semibold text-foreground">
                        {detail.avgBarsHeld.toFixed(1)} 根 K 线
                      </span>
                    </div>
                    <div className="flex justify-between rounded-lg bg-card px-2.5 py-2 ring-1 ring-border">
                      <span className="text-muted-foreground">手续费总损耗</span>
                      <span className="font-semibold text-warning">
                        -{formatUsd(detail.totalFeeUsd)} U
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* 逐笔成交明细 */}
            {detail && detail.trades.length > 0 && (
              <div className="rounded-xl border border-border bg-card overflow-hidden">
                <div className="border-b border-border bg-muted/30 px-3 py-2 text-xs font-semibold text-foreground">
                  最近成交明细（显示最新 {Math.min(10, detail.trades.length)} 笔）
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[11px] font-tabular">
                    <thead className="border-b border-border bg-muted/10 text-muted-foreground">
                      <tr>
                        <th className="px-3 py-1.5">#</th>
                        <th className="px-3 py-1.5">方向</th>
                        <th className="px-3 py-1.5">开仓价</th>
                        <th className="px-3 py-1.5">平仓价</th>
                        <th className="px-3 py-1.5">持仓周期</th>
                        <th className="px-3 py-1.5">平仓原因</th>
                        <th className="px-3 py-1.5 text-right">净盈亏 (USDT)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {detail.trades.slice(0, 10).map((t) => (
                        <tr key={t.id} className="hover:bg-muted/20">
                          <td className="px-3 py-1.5 text-muted-foreground">#{t.id}</td>
                          <td className={cn('px-3 py-1.5 font-medium', t.side === 'LONG' ? 'text-buy' : 'text-sell')}>
                            {t.side === 'LONG' ? '做多' : '做空'}
                          </td>
                          <td className="px-3 py-1.5">{t.entryPrice.toFixed(2)}</td>
                          <td className="px-3 py-1.5">{t.exitPrice.toFixed(2)}</td>
                          <td className="px-3 py-1.5 text-muted-foreground">{t.barsHeld} 根</td>
                          <td className="px-3 py-1.5">{t.reason}</td>
                          <td className={cn('px-3 py-1.5 text-right font-semibold', t.pnlUsd >= 0 ? 'text-buy' : 'text-sell')}>
                            {t.pnlUsd >= 0 ? '+' : ''}
                            {formatUsd(t.pnlUsd)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/5 px-3 py-2 text-[11px] text-warning">
              <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                历史回测基于 K 线收盘价与设定手续费估算，不代表未来实际收益；建议先进入第 4 步开启模拟盘验证实时盘口表现。
              </span>
            </div>
          </>
        )}
      </div>

      {/* 底部步骤条 */}
      {(onBackToCanvas || onProceedToDeploy) && (
        <div className="flex items-center justify-between border-t border-border bg-muted/30 px-4 py-2.5">
          {onBackToCanvas ? (
            <button
              type="button"
              onClick={onBackToCanvas}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-secondary cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              上一步：修改策略画布
            </button>
          ) : (
            <div />
          )}
          {onProceedToDeploy && (
            <button
              type="button"
              onClick={onProceedToDeploy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-buy px-4 py-1.5 text-xs font-semibold text-buy-foreground hover:opacity-90 cursor-pointer"
            >
              下一步：批准并运行策略
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
