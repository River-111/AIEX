import { PanelSkeleton } from '@/shared/ui/PanelSkeleton';
import { useMemo, useRef, useState } from 'react';
import { BrainCircuit, CheckCircle2, CircleDot, Crosshair, Sparkles, Square, X } from 'lucide-react';
import { GlassButton, GlassTabs } from '@/components/liquid-glass';
import { AssistantMarkdown } from '@/features/ai-copilot';
import { useAiProStore } from '@/shared/ai-pro/aiProStore';
import { useMarketStore } from '@/shared/binance/marketStore';
import { cn, formatPrice, formatSignedUsd } from '@/shared/lib/cn';
import { useDeepSeekStore } from '@/shared/llm/deepseekStore';
import { calcPositionMetrics, TAKER_FEE_RATE, usePaperStore } from '@/shared/paper-engine/paperStore';
import {
  buildSniperBlueprint,
  computeLiquidityPools,
  computeMicroAbsorption,
  detectSweepEvents,
  priceDecimals,
  useSniperCandleSync,
  useSniperStore,
} from '@/shared/sniper/sniperQuant';

const RISK_PRESETS = [100, 250, 500, 1000] as const;
const LEV_PRESETS = [5, 10, 15, 25] as const;

export function SniperConsolePanel() {
  useSniperCandleSync();
  const connecting = useMarketStore((s) => s.status === 'connecting');

  const activeSymbol = useMarketStore((s) => s.activeSymbol);
  const ticker = useMarketStore((s) => s.tickers[s.activeSymbol]);
  const bids = useMarketStore((s) => s.bids);
  const asks = useMarketStore((s) => s.asks);
  const recentTrades = useMarketStore((s) => s.recentTrades);

  const bars = useSniperStore((s) => s.bars);
  const interval = useSniperStore((s) => s.interval);
  const riskUsd = useSniperStore((s) => s.riskUsd);
  const limits = useAiProStore(s => s.guardrails);
  const maxLeverage = Math.min(useSniperStore(s => s.maxLeverage), limits.maxLeverage);
  const leverages = [...LEV_PRESETS.filter(l => l < limits.maxLeverage), limits.maxLeverage];
  const setRiskUsd = useSniperStore((s) => s.setRiskUsd);
  const setMaxLeverage = useSniperStore((s) => s.setMaxLeverage);

  const availableBalance = usePaperStore((s) => s.availableBalance);
  const positions = usePaperStore((s) => s.positions);
  const openOrders = usePaperStore((s) => s.openOrders);
  const placeOrder = usePaperStore((s) => s.placeOrder);
  const closePosition = usePaperStore((s) => s.closePosition);
  const cancelOrder = usePaperStore((s) => s.cancelOrder);

  const modelReady = useDeepSeekStore((s) => s.enabled && !!s.apiKey.trim());

  const [execOverride, setExecOverride] = useState<'AUTO' | 'LIMIT' | 'MARKET'>('AUTO');
  const [orderError, setOrderError] = useState<string | null>(null);
  const [aiBrief, setAiBrief] = useState('');
  const [aiStreaming, setAiStreaming] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const livePrice = Number.isFinite(ticker?.lastPrice) ? ticker.lastPrice : (bars.at(-1)?.close ?? 0);

  const pools = useMemo(
    () => computeLiquidityPools(bars, livePrice, ticker?.volume24hUsd ?? 0),
    [bars, livePrice, ticker?.volume24hUsd],
  );
  const sweeps = useMemo(() => detectSweepEvents(bars), [bars]);
  const micro = useMemo(
    () => computeMicroAbsorption(bars, bids, asks, recentTrades),
    [bars, bids, asks, recentTrades],
  );
  const blueprint = useMemo(
    () => buildSniperBlueprint(activeSymbol, bars, livePrice, pools, sweeps, micro),
    [activeSymbol, bars, livePrice, pools, sweeps, micro],
  );

  const sizing = useMemo(() => {
    if (!blueprint || livePrice <= 0) return null;
    const effectiveType = execOverride === 'AUTO' ? blueprint.orderType : execOverride;
    const execPrice = effectiveType === 'MARKET' ? livePrice : blueprint.entryPrice;
    const slDist = Math.max(execPrice * 0.0025, Math.abs(execPrice - blueprint.stopLoss));
    const feePerUnit = execPrice * TAKER_FEE_RATE * 2;
    const rawQty = riskUsd / (slDist + feePerUnit);
    const stepDecimals = activeSymbol === 'BTCUSDT' ? 3 : activeSymbol === 'ETHUSDT' ? 2 : 1;
    const factor = 10 ** stepDecimals;
    const maxAffordableNotional = Math.min(limits.maxSingleOrderUsd, availableBalance * 0.92 * maxLeverage);
    const cappedQty = Math.min(rawQty, maxAffordableNotional / execPrice);
    const size = Math.max(1 / factor, Math.floor(cappedQty * factor) / factor);
    const notional = size * execPrice;
    const margin = notional / maxLeverage;
    return {
      effectiveType,
      execPrice: +execPrice.toFixed(priceDecimals(activeSymbol)),
      size,
      notional,
      margin,
    };
  }, [blueprint, execOverride, livePrice, riskUsd, activeSymbol, availableBalance, maxLeverage, limits.maxSingleOrderUsd]);

  async function runDeepSeekSniperBrief() {
    if (aiStreaming) {
      abortRef.current?.abort();
      abortRef.current = null;
      setAiStreaming(false);
      return;
    }
    if (!blueprint) return;
    if (!modelReady) {
      setAiBrief(
        `**量化推演**：${blueprint.rationale}\n\n- **狙击方向**：${blueprint.direction === 'LONG' ? '反手做多' : '反手做空'}（置信度 \`${blueprint.confidence}%\`）\n- **核心价位**：入场 \`${formatPrice(blueprint.entryPrice, activeSymbol)}\` · 止损 \`${formatPrice(blueprint.stopLoss, activeSymbol)}\` · 1R 保本 \`${formatPrice(blueprint.partialTpPrice, activeSymbol)}\` · 目标 \`${formatPrice(blueprint.takeProfit, activeSymbol)}\``,
      );
      return;
    }

    const { apiKey, model } = useDeepSeekStore.getState();
    const controller = new AbortController();
    abortRef.current = controller;
    setAiBrief('');
    setAiStreaming(true);

    try {
      const response = await fetch('/proxy-deepseek/chat/completions', {
        method: 'POST',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(45_000)]),
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey.trim()}` },
        body: JSON.stringify({
          model,
          stream: true,
          max_tokens: model === 'deepseek-reasoner' ? 1800 : 550,
          messages: [
            {
              role: 'system',
              content:
                '你是机构级加密合约「流动性猎杀与清算反转」AI战术官。根据给定的上下方杠杆强平池、扫损插针事件和订单流吸收评分，用精炼中文 Markdown（不超过 180 字，加粗核心价位）给出：1) 主力优先猎杀哪一侧止损池及原因；2) 诱多/诱空真假突破判定；3) 接针入场与失效止损纪律。',
            },
            {
              role: 'user',
              content: JSON.stringify({
                symbol: activeSymbol,
                interval,
                livePrice,
                pools: pools.map((p) => ({
                  side: p.side,
                  lev: p.leverage,
                  price: +p.price.toFixed(2),
                  distPct: +p.distancePct.toFixed(2),
                  intensity: p.intensity,
                })),
                recentSweeps: sweeps.slice(-2),
                micro: {
                  absorptionScore: micro.absorptionScore,
                  buyRatioPct: +micro.buyRatioPct.toFixed(1),
                  bookImbalancePct: +micro.bookImbalancePct.toFixed(1),
                  cvdDivergence: micro.cvdDivergence,
                },
                blueprint: {
                  mode: blueprint.mode,
                  direction: blueprint.direction,
                  entry: blueprint.entryPrice,
                  sl: blueprint.stopLoss,
                  tp: blueprint.takeProfit,
                  rr: blueprint.rrRatio,
                },
              }),
            },
          ],
        }),
      });

      if (!response.ok || !response.body) throw new Error('DeepSeek failed');
      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buf = '';
      let acc = '';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split(/\r?\n/);
        buf = lines.pop() ?? '';
        for (const raw of lines) {
          const line = raw.trim();
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;
          try {
            const parsed = JSON.parse(payload) as { choices?: { delta?: { content?: string } }[] };
            const token = parsed.choices?.[0]?.delta?.content;
            if (token) {
              acc += token;
              setAiBrief(acc);
            }
          } catch {
            /* ignore */
          }
        }
      }
      reader.releaseLock();
    } catch {
      if (!controller.signal.aborted) {
        setAiBrief(`**本地量化回退**：${blueprint.rationale}`);
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setAiStreaming(false);
      }
    }
  }

  function executeSniperOrder() {
    if (!blueprint || !sizing) return;
    setOrderError(null);
    const res = placeOrder({
      symbol: activeSymbol,
      side: blueprint.direction,
      type: sizing.effectiveType,
      size: sizing.size,
      leverage: maxLeverage,
      executionPrice: sizing.execPrice,
      stopLoss: blueprint.stopLoss,
      takeProfit: blueprint.takeProfit,
      partialTpPrice: blueprint.partialTpPrice,
      source: 'AI_AGENT',
      triggerTitle: `🎯 清算猎杀 · ${blueprint.modeLabel}`,
      aiReason: blueprint.rationale,
    });
    if (!res.ok) {
      setOrderError(res.error ?? '下单未通过风控校验');
    }
  }

  const symbolPositions = positions.filter((p) => p.symbol === activeSymbol);
  const symbolOrders = openOrders.filter((o) => o.symbol === activeSymbol);

  return (
    <section className="flex h-full min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-3 text-xs text-foreground [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {!blueprint || !sizing ? (
        connecting && !bars.length ? <PanelSkeleton shape="form" label="正在加载 AI 狙击舱" />
          : <div className="py-6 text-center text-muted-foreground">正在计算 ATR 猎杀轨道…</div>
      ) : (
        <>
          {/* 1. 委托模式切换（与 AI 策略面板一致的 Liquid Glass 分段胶囊） */}
          <GlassTabs
            size="sm"
            aria-label="狙击委托模式"
            value={execOverride}
            options={[
              { value: 'AUTO', label: <span>智能 ({blueprint.orderType === 'MARKET' ? '市价' : '埋伏'})</span> },
              { value: 'LIMIT', label: <span>限价接针</span> },
              { value: 'MARKET', label: <span>市价直击</span> },
            ]}
            onValueChange={(val) => setExecOverride(val as 'AUTO' | 'LIMIT' | 'MARKET')}
            className="w-full [&_button]:min-w-0 [&_button]:flex-1 [&_button]:overflow-hidden [&_button]:px-1!"
            highlightClassName="bg-ai/25"
          />

          {/* 2. 主战术详情卡（完全对齐 AiCopilotPanel 卡片排版与字号体系） */}
          <div className="rounded-lg border border-border bg-muted/75 p-3">
            <div className="mb-2 flex items-center justify-between gap-1.5">
              <div className="flex items-center gap-1.5">
                <span
                  className={cn(
                    'rounded px-2 py-0.5 text-[11px] font-semibold',
                    blueprint.direction === 'LONG'
                      ? 'bg-buy/15 text-buy ring-1 ring-buy/30'
                      : 'bg-sell/15 text-sell ring-1 ring-sell/30',
                  )}
                >
                  {sizing.effectiveType === 'LIMIT' ? '限价' : '市价'}
                  {blueprint.direction === 'LONG' ? '做多' : '做空'} · {maxLeverage}x
                </span>
                <span className="inline-flex items-center gap-0.5 rounded bg-ai/15 px-1.5 py-0.5 text-[10px] font-medium text-ai font-tabular">
                  R:R 1:{blueprint.rrRatio}
                </span>
              </div>
              <span className="text-[11px] font-medium text-ai font-tabular">
                置信度 {blueprint.confidence}%
              </span>
            </div>

            <p className="mb-2 text-xs leading-relaxed text-foreground">{blueprint.rationale}</p>

            {/* 三项共振校验清单 */}
            <ul className="mb-2.5 space-y-1 text-[11px] text-muted-foreground">
              {blueprint.triggerChecklist.map((item) => (
                <li key={item.label} className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-foreground/90">
                    {item.passed ? (
                      <CheckCircle2 className="size-3 shrink-0 text-ai" />
                    ) : (
                      <CircleDot className="size-3 shrink-0 text-warning" />
                    )}
                    <span>{item.label}</span>
                  </span>
                  <span className="truncate font-tabular text-muted-foreground">{item.detail}</span>
                </li>
              ))}
            </ul>

            {/* 4 列核心价格锚点（与 AiCopilotPanel 完全一致） */}
            <div className="mb-2.5 grid grid-cols-4 gap-1.5 rounded-md bg-background/75 p-2 text-[11px] font-tabular">
              <div>
                <div className="text-[10px] text-muted-foreground/80">
                  {sizing.effectiveType === 'LIMIT' ? '挂单价' : '参考价'}
                </div>
                <div className="font-medium text-foreground">{formatPrice(sizing.execPrice, activeSymbol)}</div>
              </div>
              <div>
                <div className="text-[10px] text-muted-foreground/80">1R 保本</div>
                <div className="font-medium text-ai">{formatPrice(blueprint.partialTpPrice, activeSymbol)}</div>
              </div>
              <div>
                <div className="text-[10px] text-muted-foreground/80">止盈 (TP)</div>
                <div className="font-medium text-buy">{formatPrice(blueprint.takeProfit, activeSymbol)}</div>
              </div>
              <div>
                <div className="text-[10px] text-muted-foreground/80">止损 (SL)</div>
                <div className="font-medium text-sell">{formatPrice(blueprint.stopLoss, activeSymbol)}</div>
              </div>
            </div>

            {/* 以损定仓预算与杠杆选择 */}
            <div className="mb-2.5 space-y-1.5 rounded-md bg-background/55 p-2 text-[11px] font-tabular">
              <div className="flex items-center justify-between">
                <span className="text-[10px] text-muted-foreground">单笔止损预算</span>
                <div className="flex gap-1">
                  {RISK_PRESETS.map((u) => (
                    <button
                      key={u}
                      type="button"
                      onClick={() => setRiskUsd(u)}
                      className={cn(
                        'cursor-pointer rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors',
                        riskUsd === u
                          ? 'bg-ai/20 text-ai ring-1 ring-ai/35'
                          : 'bg-secondary text-muted-foreground hover:text-foreground',
                      )}
                    >
                      ${u}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[10px] text-muted-foreground">杠杆上限</span>
                <div className="flex gap-1">
                  {leverages.map((lv) => (
                    <button
                      key={lv}
                      type="button"
                      onClick={() => setMaxLeverage(lv)}
                      className={cn(
                        'cursor-pointer rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors',
                        maxLeverage === lv
                          ? 'bg-secondary text-foreground ring-1 ring-border'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {lv}x
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-center justify-between border-t border-border/50 pt-1.5 text-[10px] text-muted-foreground">
                <span>
                  数量 <strong className="font-medium text-foreground">{sizing.size}</strong>{' '}
                  {activeSymbol.replace('USDT', '')}
                </span>
                <span>
                  保证金 <strong className="font-medium text-foreground">${sizing.margin.toFixed(1)}</strong>
                </span>
              </div>
            </div>

            {orderError && <p className="mb-2 text-[11px] text-sell">{orderError}</p>}

            {/* 执行与 AI 流式战术推演按钮（复用 GlassButton） */}
            <div className="flex gap-2">
              <GlassButton
                size="sm"
                material="tinted"
                type="button"
                onClick={executeSniperOrder}
                className="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-ai py-2 text-xs font-semibold text-foreground shadow-sm transition-colors hover:bg-ai"
              >
                <Crosshair className="size-3.5" />
                <span>
                  {sizing.effectiveType === 'MARKET'
                    ? `一键狙击${blueprint.direction === 'LONG' ? '做多' : '做空'}`
                    : `埋伏接针${blueprint.direction === 'LONG' ? '多单' : '空单'}`}
                </span>
              </GlassButton>

              <GlassButton
                size="sm"
                material="tinted"
                type="button"
                onClick={() => void runDeepSeekSniperBrief()}
                title="调用 DeepSeek 流式推演当前清算热力路径"
                className="flex cursor-pointer items-center justify-center gap-1 rounded-lg bg-secondary px-2.5 text-[11px] font-medium text-foreground/85 transition-colors hover:bg-accent"
              >
                {aiStreaming ? <Square className="size-3 fill-current text-ai" /> : <Sparkles className="size-3.5 text-ai" />}
                <span>{aiStreaming ? '停止' : 'AI 推演'}</span>
              </GlassButton>
            </div>
          </div>

          {/* 3. DeepSeek 流式战术推演展开卡 */}
          {(aiBrief || aiStreaming) && (
            <div className="relative rounded-lg border border-border bg-muted/75 p-3 text-xs">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="inline-flex items-center gap-1 rounded bg-ai/15 px-1.5 py-0.5 text-[10px] font-medium text-ai">
                  <BrainCircuit className="size-3" />
                  {modelReady ? 'DeepSeek 热力战术推演' : '本地量化推演'}
                </span>
                <button
                  type="button"
                  aria-label="关闭战术推演"
                  onClick={() => setAiBrief('')}
                  className="cursor-pointer rounded p-0.5 text-muted-foreground hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              </div>
              <AssistantMarkdown content={aiBrief || '正在推演清算热力路径…'} streaming={aiStreaming} />
            </div>
          )}

          {/* 4. 当前标的活跃持仓与埋伏挂单 */}
          {(symbolPositions.length > 0 || symbolOrders.length > 0) && (
            <div className="space-y-1.5 rounded-lg border border-border bg-muted/75 p-3 font-tabular">
              <div className="text-[11px] font-semibold text-foreground">当前标的持仓与挂单</div>
              {symbolPositions.map((pos) => {
                const metrics = calcPositionMetrics(pos, livePrice);
                return (
                  <div
                    key={pos.id}
                    className="flex items-center justify-between rounded-md bg-background/75 px-2 py-1.5 text-[11px]"
                  >
                    <div>
                      <span className={cn('font-semibold', pos.side === 'LONG' ? 'text-buy' : 'text-sell')}>
                        {pos.side === 'LONG' ? '多' : '空'} {pos.leverage}x
                      </span>
                      <span className="ml-1.5 text-muted-foreground">@{formatPrice(pos.entryPrice, pos.symbol)}</span>
                    </div>
                    <span className={cn('font-medium', metrics.unrealizedPnl >= 0 ? 'text-buy' : 'text-sell')}>
                      {formatSignedUsd(metrics.unrealizedPnl)}
                    </span>
                    <button
                      type="button"
                      onClick={() => closePosition(pos.id, livePrice, '狙击舱手动平仓')}
                      className="cursor-pointer rounded bg-secondary px-1.5 py-0.5 text-[10px] text-foreground hover:bg-sell/20 hover:text-sell"
                    >
                      平仓
                    </button>
                  </div>
                );
              })}
              {symbolOrders.map((ord) => (
                <div
                  key={ord.id}
                  className="flex items-center justify-between rounded-md bg-background/75 px-2 py-1.5 text-[11px]"
                >
                  <div>
                    <span className={cn('font-medium', ord.side === 'LONG' ? 'text-buy' : 'text-sell')}>
                      限价{ord.side === 'LONG' ? '多' : '空'}
                    </span>
                    <span className="ml-1.5 text-foreground">@{formatPrice(ord.price, ord.symbol)}</span>
                  </div>
                  <span className="text-[10px] text-muted-foreground">数量 {ord.size}</span>
                  <button
                    type="button"
                    onClick={() => cancelOrder(ord.id)}
                    className="cursor-pointer rounded bg-secondary px-1.5 py-0.5 text-[10px] text-muted-foreground hover:text-sell"
                  >
                    撤单
                  </button>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
