import { useState } from 'react';
import {
  AlertTriangle,
  BarChart2,
  BrainCircuit,
  FlaskConical,
  Loader2,
  Play,
  ShieldCheck,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type { SymbolCode } from '@/shared/binance/types';
import { cn, formatPrice, formatSignedUsd } from '@/shared/lib/cn';
import { isDeepSeekReady, useDeepSeekStore } from '@/shared/llm/deepseekStore';
import {
  BACKTEST_STRATEGIES,
  type BacktestConfig,
  type BacktestSummary,
  DEFAULT_BACKTEST_CONFIG,
  type OptimizerCandidate,
  runBacktest,
  runWalkForwardOptimizer,
  type StrategyId,
} from './backtestEngine';
import {
  type BacktestInterval,
  fetchBinanceHistoricalDataset,
  type HistoricalDataset,
} from './binanceHistory';
import { EquityCurveChart } from './EquityCurveChart';

const SYMBOLS: SymbolCode[] = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'];
const INTERVALS: Array<{ value: BacktestInterval; label: string }> = [
  { value: '15m', label: '15m' },
  { value: '1h', label: '1h' },
  { value: '4h', label: '4h' },
];
const DAY_OPTIONS = [
  { value: 30, label: '近 30 天' },
  { value: 90, label: '近 90 天' },
  { value: 180, label: '近 180 天' },
];

async function requestDeepSeekQuantAudit(
  summary: BacktestSummary,
  cfg: BacktestConfig
): Promise<string> {
  const ds = useDeepSeekStore.getState();
  const strat = BACKTEST_STRATEGIES.find((s) => s.id === summary.strategyId);
  const worst5 = [...summary.trades]
    .sort((a, b) => a.netPnl - b.netPnl)
    .slice(0, 5)
    .map((t) => `${t.side} 盈亏 ${t.netPnl.toFixed(0)}U (${t.rMultiple.toFixed(2)}R, ${t.exitReason}, ${t.signalNote})`);
  const best3 = [...summary.trades]
    .sort((a, b) => b.netPnl - a.netPnl)
    .slice(0, 3)
    .map((t) => `${t.side} 盈亏 +${t.netPnl.toFixed(0)}U (${t.rMultiple.toFixed(2)}R, ${t.exitReason})`);

  const prompt = `你是一名极其挑剔、实事求是的量化基金风控总监。请直接犀利地诊断以下币安真实历史回测报告（不要客套、不要夸奖、直接指出盈利或亏损的真正原因和下一步参数/策略改进建议）：

标的：${summary.symbol} | 策略：${strat?.name ?? summary.strategyId}
回测 K 线数：${summary.barsCount} 根 | 总交易次数：${summary.totalTrades} 笔
净收益率：${summary.netReturnPct.toFixed(2)}%（同期现货买入持有：${summary.benchmarkReturnPct.toFixed(2)}%）
真实胜率：${summary.winRatePct.toFixed(1)}%（多头 ${summary.longCount}笔 胜率${summary.longWinRatePct.toFixed(0)}% / 空头 ${summary.shortCount}笔 胜率${summary.shortWinRatePct.toFixed(0)}%）
盈亏比 (Payoff)：${summary.payoffRatio.toFixed(2)} | 盈利因子 (Profit Factor)：${summary.profitFactor.toFixed(2)}
单笔数学期望：${summary.expectancyUsd.toFixed(1)} USDT (${summary.expectancyR.toFixed(2)}R)
最大回撤：-${summary.maxDrawdownPct.toFixed(2)}% | 夏普比率：${summary.sharpeRatio.toFixed(2)}
总手续费损耗：$${summary.totalFeesUsd.toFixed(0)}
当前参数：ATR止损 ${cfg.atrStopMult}x | 止盈 ${cfg.tpRewardRatio}R | 单笔风险 ${cfg.riskPerTradePct}% | 1R落袋保本=${cfg.enablePartialTp ? '开启' : '关闭'} | 冷却 ${cfg.cooldownBars} 根

最大亏损 5 笔：${worst5.join('；') || '无'}
最大盈利 3 笔：${best3.join('；') || '无'}

请按 3 点输出（总字数控制在 260 字以内，直击要害）：
1. 【核心结论】这套参数能不能上实盘？（看期望值、Profit Factor 和是否跑赢买入持有）
2. 【失血点诊断】主要亏在胜率、盈亏比、手续费损耗，还是多空不平衡？
3. 【具体调参建议】给出 2~3 条可直接在这里修改参数验证的动作。`;

  const res = await fetch('/proxy-deepseek/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${ds.apiKey.trim()}`,
    },
    body: JSON.stringify({
      model: ds.model,
      temperature: 0.2,
      messages: [{ role: 'user', content: prompt }],
    }),
  });
  if (!res.ok) throw new Error(`DeepSeek HTTP ${res.status}`);
  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return data.choices?.[0]?.message?.content?.trim() || 'DeepSeek 未返回有效诊断内容。';
}

export function BacktestLabPage() {
  const [symbol, setSymbol] = useState<SymbolCode>('BTCUSDT');
  const [interval, setInterval] = useState<BacktestInterval>('1h');
  const [days, setDays] = useState<number>(90);
  const [config, setConfig] = useState<BacktestConfig>(DEFAULT_BACKTEST_CONFIG);

  const [datasetCache, setDatasetCache] = useState<HistoricalDataset | null>(null);
  const [datasetKey, setDatasetKey] = useState<string>('');

  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState({ pct: 0, label: '' });
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<BacktestSummary | null>(null);
  const [tradeFilter, setTradeFilter] = useState<'ALL' | 'WIN' | 'LOSS'>('ALL');

  const [auditing, setAuditing] = useState(false);
  const [auditText, setAuditText] = useState<string | null>(null);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [optimizing, setOptimizing] = useState(false);
  const [optResults, setOptResults] = useState<OptimizerCandidate[] | null>(null);

  const dsReady = isDeepSeekReady();
  const activeStrategy = BACKTEST_STRATEGIES.find((s) => s.id === config.strategyId)!;

  const ensureDataset = async (): Promise<HistoricalDataset> => {
    const nextKey = `${symbol}-${interval}-${days}`;
    if (datasetCache && datasetKey === nextKey) {
      return datasetCache;
    }
    const ds = await fetchBinanceHistoricalDataset(symbol, interval, days, (pct, label) => {
      setProgress({ pct, label });
    });
    setDatasetCache(ds);
    setDatasetKey(nextKey);
    return ds;
  };

  const handleRunBacktest = async (overrideCfg?: BacktestConfig) => {
    const runCfg = overrideCfg ?? config;
    setError(null);
    setAuditText(null);
    setAuditError(null);
    setLoading(true);
    try {
      const ds = await ensureDataset();
      if (ds.candles.length < 80) {
        throw new Error(`历史 K 线数量不足（仅 ${ds.candles.length} 根），无法回测`);
      }

      const result = runBacktest(symbol, ds.candles, ds.fundingRates, runCfg);
      setSummary(result);
      setProgress({ pct: 100, label: '回测完成' });
    } catch (e) {
      setError(e instanceof Error ? e.message : '回测执行失败');
    } finally {
      setLoading(false);
    }
  };

  const handleAutoOptimize = async () => {
    setError(null);
    setAuditText(null);
    setOptimizing(true);
    try {
      const ds = await ensureDataset();
      if (ds.candles.length < 180) {
        throw new Error(
          `当前 K 线仅 ${ds.candles.length} 根，建议选择「近 90 天」或「1h / 15m」周期以便做 70%/30% 样本外盲测`
        );
      }
      setProgress({ pct: 95, label: '正在遍历 5 大策略 × 参数组合并做 30% 盲测...' });
      const candidates = runWalkForwardOptimizer(symbol, ds.candles, ds.fundingRates, config);
      setOptResults(candidates);
      if (candidates[0]) {
        setConfig(candidates[0].config);
        const full = runBacktest(symbol, ds.candles, ds.fundingRates, candidates[0].config);
        setSummary(full);
      }
      setProgress({ pct: 100, label: '自动寻优与盲测完成' });
    } catch (e) {
      setError(e instanceof Error ? e.message : '自动寻优失败');
    } finally {
      setOptimizing(false);
    }
  };

  const handleRunAudit = async () => {
    if (!summary) return;
    if (!dsReady) {
      setAuditError('请先在交易台右上角配置 DeepSeek API Key，再来使用 AI 量化诊断。');
      return;
    }
    setAuditing(true);
    setAuditError(null);
    try {
      const text = await requestDeepSeekQuantAudit(summary, config);
      setAuditText(text);
    } catch (e) {
      setAuditError(e instanceof Error ? e.message : 'DeepSeek 诊断失败');
    } finally {
      setAuditing(false);
    }
  };

  const filteredTrades = (summary?.trades ?? []).filter((t) => {
    if (tradeFilter === 'WIN') return t.netPnl > 0;
    if (tradeFilter === 'LOSS') return t.netPnl <= 0;
    return true;
  });

  return (
    <div className="mx-auto flex min-h-0 w-full max-w-[1920px] flex-1 gap-3 overflow-hidden p-3">
      {/* ─── 左侧：策略与参数配置面板 ─── */}
      <aside className="flex w-[320px] shrink-0 flex-col gap-3 overflow-y-auto rounded-xl border border-border bg-card p-3.5">
        <div className="flex items-center justify-between border-b border-border pb-2.5">
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-ai/15 text-ai ring-1 ring-ai/30">
              <FlaskConical className="h-4 w-4" />
            </div>
            <div>
              <h1 className="text-xs font-semibold text-foreground">策略回测实验室</h1>
              <p className="text-[10px] text-muted-foreground">币安真实历史 K 线 · 无未来函数</p>
            </div>
          </div>
        </div>

        {/* 标的 + 周期 + 时间范围 */}
        <div className="space-y-2.5">
          <div>
            <div className="mb-1 text-[10px] font-medium text-muted-foreground">回测标的</div>
            <div className="grid grid-cols-3 gap-1 rounded-lg bg-muted/80 p-1 ring-1 ring-border">
              {SYMBOLS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSymbol(s)}
                  className={cn(
                    'rounded-md py-1 text-[11px] font-medium transition-colors cursor-pointer',
                    symbol === s
                      ? 'bg-secondary text-foreground ring-1 ring-input'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {s.replace('USDT', '')}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <div className="mb-1 text-[10px] font-medium text-muted-foreground">K 线周期</div>
              <div className="grid grid-cols-3 gap-1 rounded-lg bg-muted/80 p-1 ring-1 ring-border">
                {INTERVALS.map((iv) => (
                  <button
                    key={iv.value}
                    type="button"
                    onClick={() => setInterval(iv.value)}
                    className={cn(
                      'rounded py-1 text-[11px] font-medium transition-colors cursor-pointer',
                      interval === iv.value
                        ? 'bg-secondary text-buy'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {iv.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="mb-1 text-[10px] font-medium text-muted-foreground">历史回看</div>
              <select
                value={days}
                onChange={(e) => setDays(Number(e.target.value))}
                className="w-full rounded-lg bg-muted/80 px-2.5 py-1.5 text-[11px] text-foreground ring-1 ring-border focus:outline-none"
              >
                {DAY_OPTIONS.map((d) => (
                  <option key={d.value} value={d.value}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* 策略选择 */}
        <div className="space-y-1.5">
          <div className="text-[10px] font-medium text-muted-foreground">基准策略模板</div>
          <div className="space-y-1.5">
            {BACKTEST_STRATEGIES.map((s) => {
              const active = config.strategyId === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() =>
                    setConfig((prev) => ({ ...prev, strategyId: s.id as StrategyId }))
                  }
                  className={cn(
                    'w-full rounded-lg border p-2.5 text-left transition-colors cursor-pointer',
                    active
                      ? 'border-ai/60 bg-ai/10'
                      : 'border-border bg-muted/40 hover:bg-muted/80'
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-foreground">{s.name}</span>
                    <span className="shrink-0 rounded bg-secondary px-1.5 py-0.5 text-[9px] text-muted-foreground">
                      {s.style}
                    </span>
                  </div>
                  <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">
                    {s.targetProfile}
                  </p>
                </button>
              );
            })}
          </div>
          <p className="rounded-md bg-muted/50 p-2 text-[10px] leading-relaxed text-muted-foreground">
            {activeStrategy.description}
          </p>
        </div>

        {/* 风控与交易成本参数 */}
        <div className="space-y-2 border-t border-border pt-2.5">
          <div className="text-[10px] font-medium text-muted-foreground">
            风控与真实成本参数（可实时调参重跑）
          </div>
          <div className="grid grid-cols-2 gap-2 text-[11px]">
            <label className="flex flex-col gap-1">
              <span className="text-[10px] text-muted-foreground">ATR 止损倍数</span>
              <input
                type="number"
                step={0.1}
                min={0.8}
                max={4}
                value={config.atrStopMult}
                onChange={(e) =>
                  setConfig((p) => ({ ...p, atrStopMult: parseFloat(e.target.value) || 1.8 }))
                }
                className="rounded-md bg-background/80 px-2 py-1 text-foreground ring-1 ring-border font-tabular"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[10px] text-muted-foreground">止盈盈亏比 (R)</span>
              <input
                type="number"
                step={0.1}
                min={1}
                max={6}
                value={config.tpRewardRatio}
                onChange={(e) =>
                  setConfig((p) => ({ ...p, tpRewardRatio: parseFloat(e.target.value) || 2.2 }))
                }
                className="rounded-md bg-background/80 px-2 py-1 text-foreground ring-1 ring-border font-tabular"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[10px] text-muted-foreground">单笔最大风险 (%)</span>
              <input
                type="number"
                step={0.5}
                min={0.2}
                max={5}
                value={config.riskPerTradePct}
                onChange={(e) =>
                  setConfig((p) => ({ ...p, riskPerTradePct: parseFloat(e.target.value) || 1.5 }))
                }
                className="rounded-md bg-background/80 px-2 py-1 text-foreground ring-1 ring-border font-tabular"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[10px] text-muted-foreground">平仓冷却 (根 K 线)</span>
              <input
                type="number"
                step={1}
                min={0}
                max={48}
                value={config.cooldownBars}
                onChange={(e) =>
                  setConfig((p) => ({ ...p, cooldownBars: parseInt(e.target.value, 10) || 0 }))
                }
                className="rounded-md bg-background/80 px-2 py-1 text-foreground ring-1 ring-border font-tabular"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[10px] text-muted-foreground">单边手续费 (%)</span>
              <input
                type="number"
                step={0.01}
                min={0}
                max={0.2}
                value={config.feeRatePct}
                onChange={(e) =>
                  setConfig((p) => ({ ...p, feeRatePct: parseFloat(e.target.value) || 0 }))
                }
                className="rounded-md bg-background/80 px-2 py-1 text-foreground ring-1 ring-border font-tabular"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[10px] text-muted-foreground">单边滑点 (%)</span>
              <input
                type="number"
                step={0.01}
                min={0}
                max={0.2}
                value={config.slippagePct}
                onChange={(e) =>
                  setConfig((p) => ({ ...p, slippagePct: parseFloat(e.target.value) || 0 }))
                }
                className="rounded-md bg-background/80 px-2 py-1 text-foreground ring-1 ring-border font-tabular"
              />
            </label>
          </div>

          <div className="flex items-center justify-between pt-1">
            <span className="text-[10px] text-muted-foreground">撮合方式预设</span>
            <div className="flex gap-1 text-[10px]">
              <button
                type="button"
                onClick={() => setConfig((p) => ({ ...p, feeRatePct: 0.02, slippagePct: 0 }))}
                className={cn(
                  'rounded px-1.5 py-0.5 ring-1 transition cursor-pointer',
                  config.feeRatePct <= 0.02 && config.slippagePct === 0
                    ? 'bg-buy/15 text-buy ring-buy/40'
                    : 'bg-muted/60 text-muted-foreground ring-border'
                )}
              >
                Maker 挂单 (0.02%)
              </button>
              <button
                type="button"
                onClick={() => setConfig((p) => ({ ...p, feeRatePct: 0.04, slippagePct: 0.02 }))}
                className={cn(
                  'rounded px-1.5 py-0.5 ring-1 transition cursor-pointer',
                  config.feeRatePct >= 0.04
                    ? 'bg-warning/15 text-warning ring-warning/40'
                    : 'bg-muted/60 text-muted-foreground ring-border'
                )}
              >
                Taker 市价 (0.06%)
              </button>
            </div>
          </div>

          <label className="flex items-center gap-2 pt-1 text-[11px] text-buy cursor-pointer">
            <input
              type="checkbox"
              checked={config.enablePartialTp}
              onChange={(e) => setConfig((p) => ({ ...p, enablePartialTp: e.target.checked }))}
              className="accent-buy"
            />
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>开启 1R 落袋 50% + 移动保本止损</span>
          </label>
        </div>

        {/* 一键自动寻优 + 单次运行 */}
        <div className="mt-auto space-y-2">
          <button
            type="button"
            onClick={() => void handleAutoOptimize()}
            disabled={loading || optimizing}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-ai/20 py-2.5 text-xs font-semibold text-ai ring-1 ring-ai/45 transition hover:bg-ai/30 disabled:opacity-60 cursor-pointer"
          >
            {optimizing ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>自动寻优 + 30% 盲测中...</span>
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5" />
                <span>一键自动寻优 + 盲测防过拟合</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => void handleRunBacktest()}
            disabled={loading || optimizing}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-primary py-2 text-xs font-semibold text-primary-foreground transition hover:bg-primary/90 disabled:opacity-60 cursor-pointer"
          >
            {loading ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>
                  {progress.label || '回测中...'} ({progress.pct}%)
                </span>
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5" />
                <span>按当前参数运行回测</span>
              </>
            )}
          </button>
        </div>

        {error && (
          <div className="flex items-start gap-1.5 rounded-lg border border-sell/40 bg-sell/10 p-2 text-[11px] text-sell">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </aside>

      {/* ─── 右侧主区：量化指标 + 权益曲线 + DeepSeek 诊断 + 逐笔账单 ─── */}
      <main className="flex min-w-0 flex-1 flex-col gap-3 overflow-y-auto pr-0.5">
        {/* 6 大核心量化 KPI */}
        <div className="grid grid-cols-2 gap-2.5 xl:grid-cols-6">
          <div className="rounded-xl border border-border bg-card p-3">
            <div className="text-[10px] text-muted-foreground">净收益率 / 基准</div>
            <div
              className={cn(
                'mt-1 text-lg font-bold font-tabular',
                !summary
                  ? 'text-muted-foreground'
                  : summary.netReturnPct >= 0
                    ? 'text-buy'
                    : 'text-sell'
              )}
            >
              {summary
                ? `${summary.netReturnPct >= 0 ? '+' : ''}${summary.netReturnPct.toFixed(2)}%`
                : '--'}
            </div>
            <div className="mt-0.5 text-[10px] text-muted-foreground font-tabular">
              持有现货：
              {summary
                ? `${summary.benchmarkReturnPct >= 0 ? '+' : ''}${summary.benchmarkReturnPct.toFixed(1)}%`
                : '--'}
            </div>
          </div>

          <div className="rounded-xl border border-border bg-card p-3">
            <div className="text-[10px] text-muted-foreground">真实胜率 / 盈亏比</div>
            <div className="mt-1 flex items-baseline gap-1.5 font-tabular">
              <span className="text-lg font-bold text-foreground">
                {summary ? `${summary.winRatePct.toFixed(1)}%` : '--'}
              </span>
              <span className="text-xs font-semibold text-ai">
                {summary ? `${summary.payoffRatio.toFixed(2)}:1` : ''}
              </span>
            </div>
            <div className="mt-0.5 text-[10px] text-muted-foreground font-tabular">
              {summary ? `${summary.winTrades} 胜 / ${summary.lossTrades} 负` : '等待回测'}
            </div>
          </div>

          <div className="rounded-xl border border-border bg-card p-3">
            <div className="text-[10px] text-muted-foreground">盈利因子 (Profit Factor)</div>
            <div
              className={cn(
                'mt-1 text-lg font-bold font-tabular',
                !summary
                  ? 'text-muted-foreground'
                  : summary.profitFactor >= 1.4
                    ? 'text-buy'
                    : summary.profitFactor >= 1
                      ? 'text-warning'
                      : 'text-sell'
              )}
            >
              {summary ? summary.profitFactor.toFixed(2) : '--'}
            </div>
            <div className="mt-0.5 text-[10px] text-muted-foreground">
              {summary
                ? summary.profitFactor >= 1.5
                  ? '优秀（具备实盘研究价值）'
                  : summary.profitFactor >= 1
                    ? '勉强打平，需优化'
                    : '负期望（实盘必亏）'
                : '> 1.5 才算靠谱'}
            </div>
          </div>

          <div className="rounded-xl border border-border bg-card p-3">
            <div className="text-[10px] text-muted-foreground">单笔数学期望</div>
            <div
              className={cn(
                'mt-1 text-lg font-bold font-tabular',
                !summary
                  ? 'text-muted-foreground'
                  : summary.expectancyUsd >= 0
                    ? 'text-buy'
                    : 'text-sell'
              )}
            >
              {summary ? formatSignedUsd(summary.expectancyUsd) : '--'}
            </div>
            <div className="mt-0.5 text-[10px] text-muted-foreground font-tabular">
              {summary ? `每笔平均 ${summary.expectancyR >= 0 ? '+' : ''}${summary.expectancyR.toFixed(2)}R` : 'E = 胜率×均盈 - 败率×均亏'}
            </div>
          </div>

          <div className="rounded-xl border border-border bg-card p-3">
            <div className="text-[10px] text-muted-foreground">最大回撤 (Max DD)</div>
            <div className="mt-1 text-lg font-bold text-sell font-tabular">
              {summary ? `-${summary.maxDrawdownPct.toFixed(2)}%` : '--'}
            </div>
            <div className="mt-0.5 text-[10px] text-muted-foreground font-tabular">
              夏普比率：{summary ? summary.sharpeRatio.toFixed(2) : '--'}
            </div>
          </div>

          <div className="rounded-xl border border-border bg-card p-3">
            <div className="text-[10px] text-muted-foreground">手续费损耗 / 交易频次</div>
            <div className="mt-1 text-lg font-bold text-warning font-tabular">
              {summary ? `-$${summary.totalFeesUsd.toFixed(0)}` : '--'}
            </div>
            <div className="mt-0.5 text-[10px] text-muted-foreground font-tabular">
              {summary ? `共 ${summary.totalTrades} 笔 · ${summary.barsCount} 根 K 线` : '含双边 Taker 费'}
            </div>
          </div>
        </div>

        {/* 一键自动寻优 + 样本外盲测排行榜 */}
        {optResults && (
          <section className="rounded-xl border border-ai/35 bg-card p-3.5">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                <Sparkles className="h-4 w-4 text-ai" />
                <span>
                  自动寻优结果（前 70% 训练集寻优 → 后 30% 样本外盲测防过拟合）
                </span>
              </div>
              <span className="text-[10px] text-muted-foreground">
                {optResults.some((r) => r.passedOos)
                  ? `找到 ${optResults.filter((r) => r.passedOos).length} 组通过盲测的组合，点右侧「应用」查看曲线`
                  : '当前周期下所有组合均未通过盲测（说明该周期偏随机震荡，建议切 4h 或近 90~180 天）'}
              </span>
            </div>

            <div className="overflow-x-auto font-tabular">
              <table className="w-full border-collapse text-left text-[11px]">
                <thead className="border-b border-border text-[10px] text-muted-foreground">
                  <tr>
                    <th className="py-1.5 pr-2">策略 &amp; 参数</th>
                    <th className="py-1.5 pr-2 text-right">训练集(70%)</th>
                    <th className="py-1.5 pr-2 text-right">盲测集(30%)</th>
                    <th className="py-1.5 pr-2 text-right">盲测胜率 / PF</th>
                    <th className="py-1.5 pr-2 text-right">全周期净收益</th>
                    <th className="py-1.5 pr-2 text-center">盲测判定</th>
                    <th className="py-1.5 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50">
                  {optResults.map((cand) => (
                    <tr key={cand.rank} className="hover:bg-muted/40">
                      <td className="py-1.5 pr-2">
                        <div className="font-medium text-foreground">{cand.strategyName}</div>
                        <div className="text-[10px] text-muted-foreground">
                          ATR {cand.config.atrStopMult}x · 止盈 {cand.config.tpRewardRatio}R ·{' '}
                          {cand.config.enablePartialTp ? '1R落袋保本' : '全仓持盈'}
                        </div>
                      </td>
                      <td
                        className={cn(
                          'py-1.5 pr-2 text-right',
                          cand.inSampleReturnPct >= 0 ? 'text-buy' : 'text-sell'
                        )}
                      >
                        {cand.inSampleReturnPct >= 0 ? '+' : ''}
                        {cand.inSampleReturnPct.toFixed(1)}% ({cand.inSampleTrades}笔)
                      </td>
                      <td
                        className={cn(
                          'py-1.5 pr-2 text-right font-semibold',
                          cand.oosReturnPct >= 0 ? 'text-buy' : 'text-sell'
                        )}
                      >
                        {cand.oosReturnPct >= 0 ? '+' : ''}
                        {cand.oosReturnPct.toFixed(1)}% ({cand.oosTrades}笔)
                      </td>
                      <td className="py-1.5 pr-2 text-right text-foreground">
                        {cand.oosWinRatePct.toFixed(0)}% / {cand.oosPF.toFixed(2)}
                      </td>
                      <td
                        className={cn(
                          'py-1.5 pr-2 text-right font-semibold',
                          cand.fullReturnPct >= 0 ? 'text-buy' : 'text-sell'
                        )}
                      >
                        {cand.fullReturnPct >= 0 ? '+' : ''}
                        {cand.fullReturnPct.toFixed(1)}%
                      </td>
                      <td className="py-1.5 pr-2 text-center">
                        <span
                          className={cn(
                            'rounded px-1.5 py-0.5 text-[10px] font-medium',
                            cand.passedOos
                              ? 'bg-buy/15 text-buy'
                              : 'bg-sell/15 text-sell'
                          )}
                        >
                          {cand.passedOos ? '通过盲测' : '盲测未过'}
                        </span>
                      </td>
                      <td className="py-1.5 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setConfig(cand.config);
                            void handleRunBacktest(cand.config);
                          }}
                          className="rounded bg-secondary px-2 py-0.5 text-[10px] font-medium text-foreground hover:bg-ai/20 hover:text-ai cursor-pointer"
                        >
                          应用
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* 权益曲线与水下回撤图 */}
        <section className="flex flex-col rounded-xl border border-border bg-card p-3.5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
              <BarChart2 className="h-4 w-4 text-buy" />
              <span>权益曲线 &amp; 水下回撤（绿/红实线 = 策略净值 · 灰虚线 = 现货买入持有）</span>
            </div>
            {summary && (
              <div className="flex items-center gap-3 text-[11px] text-muted-foreground font-tabular">
                <span className="inline-flex items-center gap-1 text-buy">
                  <TrendingUp className="h-3.5 w-3.5" />
                  多头 {summary.longCount} 笔 ({summary.longWinRatePct.toFixed(0)}%)
                </span>
                <span className="inline-flex items-center gap-1 text-sell">
                  <TrendingDown className="h-3.5 w-3.5" />
                  空头 {summary.shortCount} 笔 ({summary.shortWinRatePct.toFixed(0)}%)
                </span>
              </div>
            )}
          </div>
          <div className="h-[260px] w-full">
            <EquityCurveChart
              points={summary?.equityCurve ?? []}
              initialCapital={config.initialCapital}
            />
          </div>
        </section>

        {/* DeepSeek 量化风控总监犀利诊断 */}
        <section className="rounded-xl border border-border bg-card p-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
              <BrainCircuit className="h-4 w-4 text-ai" />
              <span>DeepSeek 量化风控诊断（挑刺与调参建议）</span>
            </div>
            <button
              type="button"
              onClick={() => void handleRunAudit()}
              disabled={!summary || auditing}
              className="flex items-center gap-1.5 rounded-lg bg-ai/15 px-3 py-1.5 text-[11px] font-semibold text-ai ring-1 ring-ai/35 transition hover:bg-ai/25 disabled:opacity-50 cursor-pointer"
            >
              {auditing ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>DeepSeek 正在复盘...</span>
                </>
              ) : (
                <span>让 DeepSeek 诊断这份回测</span>
              )}
            </button>
          </div>

          {auditError && <p className="mt-2 text-xs text-sell">{auditError}</p>}
          {auditText ? (
            <div className="mt-2.5 whitespace-pre-wrap rounded-lg border border-ai/25 bg-ai/[0.06] p-3 text-xs leading-relaxed text-foreground">
              {auditText}
            </div>
          ) : (
            <p className="mt-1.5 text-[11px] text-muted-foreground">
              跑完一次回测后，点击右侧按钮把真实胜率、盈亏比、最大亏损单和手续费损耗交给 DeepSeek，直接指出能不能上实盘、亏在哪里、该调哪个参数。
            </p>
          )}
        </section>

        {/* 完整逐笔历史成交审计表 */}
        <section className="flex min-h-[240px] flex-1 flex-col rounded-xl border border-border bg-card p-3.5">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-foreground">
              逐笔回测成交记录 ({filteredTrades.length})
            </span>
            <div className="flex items-center gap-1 rounded-md bg-muted/80 p-0.5 text-[10px]">
              {(['ALL', 'WIN', 'LOSS'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setTradeFilter(tab)}
                  className={cn(
                    'rounded px-2 py-0.5 font-medium transition cursor-pointer',
                    tradeFilter === tab
                      ? 'bg-secondary text-foreground'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {tab === 'ALL' ? '全部' : tab === 'WIN' ? '盈利单' : '亏损单'}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-auto font-tabular">
            <table className="w-full border-collapse text-left text-[11px]">
              <thead className="sticky top-0 bg-card text-[10px] text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="py-1.5 pr-2">#</th>
                  <th className="py-1.5 pr-2">方向</th>
                  <th className="py-1.5 pr-2">入场时间</th>
                  <th className="py-1.5 pr-2">入场 / 出场价</th>
                  <th className="py-1.5 pr-2">离场原因</th>
                  <th className="py-1.5 pr-2 text-right">净盈亏</th>
                  <th className="py-1.5 pr-2 text-right">R 倍数</th>
                  <th className="py-1.5 text-right">手续费</th>
                  <th className="py-1.5 pl-3">信号依据</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50">
                {filteredTrades.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-10 text-center text-muted-foreground">
                      {summary ? '该筛选下暂无记录' : '尚未运行回测'}
                    </td>
                  </tr>
                ) : (
                  filteredTrades.map((t) => (
                    <tr key={t.id} className="hover:bg-muted/40">
                      <td className="py-1.5 pr-2 text-muted-foreground">{t.id}</td>
                      <td className="py-1.5 pr-2">
                        <span
                          className={cn(
                            'rounded px-1.5 py-0.5 text-[10px] font-semibold',
                            t.side === 'LONG'
                              ? 'bg-buy/15 text-buy'
                              : 'bg-sell/15 text-sell'
                          )}
                        >
                          {t.side === 'LONG' ? '做多' : '做空'}
                        </span>
                      </td>
                      <td className="py-1.5 pr-2 text-muted-foreground whitespace-nowrap">
                        {new Date(t.entryTime * 1000).toLocaleString('zh-CN', {
                          month: '2-digit',
                          day: '2-digit',
                          hour: '2-digit',
                          minute: '2-digit',
                          hour12: false,
                        })}
                      </td>
                      <td className="py-1.5 pr-2 whitespace-nowrap text-foreground">
                        {formatPrice(t.entryPrice, symbol)} → {formatPrice(t.exitPrice, symbol)}
                      </td>
                      <td className="py-1.5 pr-2">
                        <span
                          className={cn(
                            'rounded px-1.5 py-0.5 text-[10px]',
                            t.exitReason === 'TP' || t.exitReason === 'TRAIL'
                              ? 'bg-buy/15 text-buy'
                              : t.exitReason === 'BREAKEVEN'
                                ? 'bg-ai/15 text-ai'
                                : t.exitReason === 'SL'
                                  ? 'bg-sell/15 text-sell'
                                  : 'bg-secondary text-muted-foreground'
                          )}
                        >
                          {t.exitReason === 'TP'
                            ? '止盈'
                            : t.exitReason === 'TRAIL'
                              ? '移动追踪止盈'
                              : t.exitReason === 'BREAKEVEN'
                                ? '1R落袋+保本'
                                : t.exitReason === 'SL'
                                  ? '止损'
                                  : '期末平仓'}
                        </span>
                      </td>
                      <td
                        className={cn(
                          'py-1.5 pr-2 text-right font-semibold whitespace-nowrap',
                          t.netPnl >= 0 ? 'text-buy' : 'text-sell'
                        )}
                      >
                        {formatSignedUsd(t.netPnl)}
                      </td>
                      <td
                        className={cn(
                          'py-1.5 pr-2 text-right whitespace-nowrap',
                          t.rMultiple >= 0 ? 'text-buy' : 'text-sell'
                        )}
                      >
                        {t.rMultiple >= 0 ? '+' : ''}
                        {t.rMultiple.toFixed(2)}R
                      </td>
                      <td className="py-1.5 pr-2 text-right text-muted-foreground whitespace-nowrap">
                        -${t.feePaid.toFixed(1)}
                      </td>
                      <td className="max-w-[240px] truncate py-1.5 pl-3 text-muted-foreground">
                        {t.signalNote}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
}
