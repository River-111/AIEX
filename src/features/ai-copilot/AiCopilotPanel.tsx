import { GlassTabs, GlassButton } from '@/components/liquid-glass';
import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  BrainCircuit,
  CheckCircle2,
  Newspaper,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Zap,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useAiProStore } from '@/shared/ai-pro/aiProStore';
import { useMarketStore } from '@/shared/binance/marketStore';
import { cn, formatPrice } from '@/shared/lib/cn';
import {
  analyzeWithDeepSeek,
  isDeepSeekReady,
  useDeepSeekStore,
} from '@/shared/llm/deepseekStore';
import { springGentle } from '@/shared/motion/presets';
import { getDisplayTitle, useNewsStore } from '@/shared/news-feed/newsStore';
import { usePaperStore } from '@/shared/paper-engine/paperStore';
import { useSmartMoneyStore } from '@/shared/smart-money/smartMoneyStore';
import { type AiStrategySuite, cappedOrderSize, generateStrategySuite, measureAtr } from './aiSignalEngine';
import { modelMarket } from './signalSnapshot';
import { AutoTraderCard } from './AutoTraderCard';
import { useAutoTraderStore } from './autoTraderStore';
import { startAutoTraderWithSweep } from './startAutoTraderWithSweep';

export function AiCopilotPanel({
  hideAutoTrader = false,
  embedded = false,
}: {
  hideAutoTrader?: boolean;
  embedded?: boolean;
}) {
  const activeSymbol = useMarketStore((s) => s.activeSymbol);
  const ticker = useMarketStore((s) => s.tickers[s.activeSymbol]);
  const bids = useMarketStore((s) => s.bids);
  const asks = useMarketStore((s) => s.asks);

  const newsItems = useNewsStore((s) => s.items);
  const selectedNewsId = useNewsStore((s) => s.selectedNewsId);
  const newsLanguage = useNewsStore((s) => s.language);
  const activeNews = newsItems.find((n) => n.id === selectedNewsId) ?? null;

  const positions = usePaperStore((s) => s.positions);
  const placeOrder = usePaperStore((s) => s.placeOrder);
  const closePosition = usePaperStore((s) => s.closePosition);

  const limits = useAiProStore(s => s.guardrails);
  const analysis = useAiProStore(s => s.permissions.allowMarketAnalysis);
  const [orderError, setOrderError] = useState('');
  const autoRunning = useAutoTraderStore((s) => s.running);
  const autoConfig = useAutoTraderStore((s) => s.config);
  const stopAuto = useAutoTraderStore((s) => s.stop);
  const deepSeekActiveKey = useDeepSeekStore((s) => s.enabled ? s.apiKey : '');
  const deepSeekModel = useDeepSeekStore((s) => s.model);
  const scanSeqRef = useRef(0);
  const [scanning, setScanning] = useState(false);
  const [result, setSuite] = useState<AiStrategySuite | null>(null);
  const [selectedPlanIdx, setSelectedPlanIdx] = useState(0);

  const runScan = (forceLlm = false) => {
    if (!analysis) return;
    const mState = useMarketStore.getState();
    const sym = mState.activeSymbol;
    const lp = mState.tickers[sym].lastPrice;
    if (!Number.isFinite(lp) || lp <= 0) return;

    const seq = ++scanSeqRef.current;
    setScanning(true);

    const nState = useNewsStore.getState();
    const pState = usePaperStore.getState();
    const cfg = useAutoTraderStore.getState().config;
    const pickedNews = nState.items.find((n) => n.id === nState.selectedNewsId) ?? null;

    const baseSuite = generateStrategySuite({
      symbol: sym,
      lastPrice: lp,
      candles: mState.candles,
      bids: mState.bids,
      asks: mState.asks,
      activeNews: pickedNews,
      positions: pState.positions,
      riskPerTradeUsd: cfg.riskPerTradeUsd,
      maxLeverage: Math.min(cfg.maxLeverage, limits.maxLeverage),
      maxNotionalUsd: limits.maxSingleOrderUsd,
      availableBalance: pState.availableBalance,
      enablePartialTp: cfg.enablePartialTp,
      rescueMinImpact: cfg.rescueMinImpact,
    });
    setSuite(baseSuite);
    setSelectedPlanIdx(0);

    if (!isDeepSeekReady()) {
      setTimeout(() => {
        if (scanSeqRef.current === seq) setScanning(false);
      }, 180);
      return;
    }

    // 异步调用真实 DeepSeek 大模型做语义研判，完成后无缝融合进当前 3 套方案卡
    const quote = mState.tickers[sym];
    const context = modelMarket({
      symbol: sym, lastPrice: lp, candles: mState.candles, bids: mState.bids, asks: mState.asks,
      priceChangePercent: quote.statsTime && Date.now() - quote.statsTime <= 60_000 ? quote.priceChangePercent : undefined,
      fundingRate: quote.markTime && Date.now() - quote.markTime <= 5_000 ? quote.fundingRate : undefined,
    });
    if (!context) {
      setScanning(false);
      return;
    }
    void analyzeWithDeepSeek(
      {
        ...context,
        activeNews: pickedNews,
        smartMoney: useSmartMoneyStore.getState().consensus[sym] ?? null,
        symbolPositions: pState.positions.filter((p) => p.symbol === sym),
      },
      forceLlm
    ).then((decision) => {
      if (scanSeqRef.current !== seq) return;
      if (decision) {
        const latestMarket = useMarketStore.getState();
        const latestPaper = usePaperStore.getState();
        const latestCfg = useAutoTraderStore.getState().config;
        const latestPrice = latestMarket.tickers[sym].lastPrice;
        if (latestMarket.activeSymbol === sym && Number.isFinite(latestPrice) && latestPrice > 0) {
          const llmSuite = generateStrategySuite({
            symbol: sym,
            lastPrice: latestPrice,
            candles: latestMarket.candles,
            bids: latestMarket.bids,
            asks: latestMarket.asks,
            activeNews: pickedNews,
            positions: latestPaper.positions,
            riskPerTradeUsd: latestCfg.riskPerTradeUsd,
            maxLeverage: Math.min(latestCfg.maxLeverage, limits.maxLeverage),
            maxNotionalUsd: limits.maxSingleOrderUsd,
            availableBalance: latestPaper.availableBalance,
            enablePartialTp: latestCfg.enablePartialTp,
            rescueMinImpact: latestCfg.rescueMinImpact,
            llmDecision: decision,
          });
          setSuite(llmSuite);
          setSelectedPlanIdx(0);
        }
      }
      setScanning(false);
    });
  };

  const hasMarket = useMarketStore(s => s.candles.length >= 20 && !!s.bids.length && !!s.asks.length
    && !!measureAtr(s.candles, s.tickers[s.activeSymbol]?.lastPrice));
  const hasValidPrice = hasMarket && Number.isFinite(ticker.lastPrice) && ticker.lastPrice > 0;
  const suite = hasValidPrice && result?.symbol === activeSymbol ? result : null;

  // 当切换交易对、币安首帧价格到达、左侧选中新快讯、风控参数、DeepSeek 状态或持仓变化时，自动重算多套 AI 方案
  useEffect(() => {
    setOrderError('');
    if (hasValidPrice && analysis) runScan(false);
    else {
      setSuite(null);
      setScanning(false);
    }
    return () => { scanSeqRef.current++; };
  }, [
    activeSymbol,
    hasValidPrice,
    selectedNewsId,
    positions.length,
    autoConfig.riskPerTradeUsd,
    autoConfig.enablePartialTp,
    autoConfig.maxLeverage,
    limits,
    analysis,
    deepSeekActiveKey,
    deepSeekModel,
  ]);

  const activePlan = suite?.plans[selectedPlanIdx] ?? suite?.plans[0] ?? null;

  const handleExecutePlan = () => {
    if (!suite || !activePlan) return;

    if (activePlan.actionType === 'CLOSE_POSITION' && activePlan.targetPositionId) {
      closePosition(
        activePlan.targetPositionId,
        ticker.markPrice,
        `🤖 AI 方案执行：${activePlan.label}`
      );
      return;
    }

    const execPrice =
      activePlan.orderType === 'LIMIT'
        ? activePlan.entryPrice
        : activePlan.side === 'LONG'
          ? (asks[0]?.price ?? ticker.lastPrice)
          : (bids[0]?.price ?? ticker.lastPrice);

    const submitted = placeOrder({
      symbol: suite.symbol,
      side: activePlan.side,
      type: activePlan.orderType,
      size: cappedOrderSize(
        suite.symbol, Math.min(activePlan.size, limits.maxSingleOrderUsd / execPrice), execPrice,
        activePlan.stopLoss, useAutoTraderStore.getState().config.riskPerTradeUsd,
      ),
      leverage: activePlan.leverage,
      executionPrice: execPrice,
      takeProfit: activePlan.takeProfit,
      partialTpPrice: autoConfig.enablePartialTp ? activePlan.partialTpPrice : undefined,
      stopLoss: activePlan.stopLoss,
      source: 'AI_AGENT',
      aiDecision: activePlan.entryDecision,
      aiReason: `[${activePlan.label}] ${suite.newsUsed ? (suite.newsUsed.titleZh ?? suite.newsUsed.title) : suite.headline}`,
      triggerTitle: suite.newsUsed ? (suite.newsUsed.titleZh ?? suite.newsUsed.title) : suite.headline,
    });
    setOrderError(submitted.error ?? '');
  };

  const isCrisis = suite?.mode === 'CRISIS_RESCUE';

  return (
    <section
      className={cn(
        'flex min-h-0 flex-1 flex-col transition-colors',
        embedded
          ? 'p-3'
          : cn(
              'rounded-xl border p-3.5',
              isCrisis
                ? 'border-sell/50 bg-gradient-to-b from-sell/10 via-card to-card'
                : 'border-ai/35 bg-gradient-to-b from-ai/10 via-card to-card'
            )
      )}
    >
      {/* 顶部栏：仅非嵌入模式展示完整标题；嵌入模式保留精简状态栏 */}
      {!embedded && (
        <div className="mb-2.5 flex items-center justify-between gap-1.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <div
              className={cn(
                'relative flex h-6 w-6 shrink-0 items-center justify-center rounded-md',
                isCrisis ? 'bg-sell/20 text-sell' : 'bg-ai/20 text-ai'
              )}
            >
              {isCrisis ? <ShieldAlert className="h-3.5 w-3.5" /> : <Bot className="h-3.5 w-3.5" />}
              <span className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-buy animate-pulse" />
            </div>
            <h2 className="flex items-center gap-1 truncate text-xs font-semibold text-foreground">
              {isCrisis ? 'AI 持仓救援' : 'AI 决策引擎'}
              <Sparkles className="h-3 w-3 shrink-0 text-ai" />
            </h2>
          </div>

          {!hideAutoTrader && (
            <GlassButton size="sm" material="tinted"
              type="button"
              aria-label="AI 自动交易"
              aria-pressed={autoRunning}
              onClick={(event) => autoRunning ? stopAuto() : void startAutoTraderWithSweep(event.currentTarget)}
              className={cn(
                'flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium ring-1 transition-all cursor-pointer',
                autoRunning
                  ? 'bg-buy/20 text-buy ring-buy/40'
                  : 'bg-muted text-muted-foreground ring-input hover:text-foreground'
              )}
            >
              <span
                className={cn(
                  'h-1.5 w-1.5 rounded-full',
                  autoRunning ? 'bg-buy animate-ping' : 'bg-muted-foreground'
                )}
              />
              {autoRunning ? '自动交易运行中' : '开启自动交易'}
            </GlassButton>
          )}
        </div>
      )}

      {/* 左侧情报联动锚点提示条 */}
      {activeNews && (
        <div
          className={cn(
            'mb-2.5 flex items-start gap-2 rounded-lg px-2.5 py-1.5 text-[11px] ring-1',
            activeNews.sentiment === 'BEARISH'
              ? 'bg-sell/10 text-sell ring-sell/25'
              : activeNews.sentiment === 'BULLISH'
                ? 'bg-buy/10 text-buy ring-buy/25'
                : 'bg-muted/80 text-foreground/80 ring-border'
          )}
        >
          <Newspaper className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-80" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-1 text-[10px] opacity-80">
              <span>当前融合情报 · {activeNews.tag}</span>
              <span className="font-tabular font-semibold">冲击度 {activeNews.impactScore}/10</span>
            </div>
            <p className="truncate font-medium">{getDisplayTitle(activeNews, newsLanguage)}</p>
          </div>
        </div>
      )}

      {!suite && <p className="py-3 text-xs text-muted-foreground">{analysis ? '等待当前合约的分钟线、盘口和有效波动数据' : '账户风控已关闭 AI 行情研判'}</p>}

      {/* 3 套应对方案切换胶囊 */}
      {suite && (
        <GlassTabs
          size="sm"
          aria-label="AI 决策方案"
          value={suite.plans[selectedPlanIdx]?.id ?? null}
          options={suite.plans.map(plan => ({ value: plan.id, label: <span>{plan.label}</span> }))}
          onValueChange={id => setSelectedPlanIdx(suite.plans.findIndex(plan => plan.id === id))}
          className="mb-2.5 w-full [&_button]:min-w-0 [&_button]:flex-1 [&_button]:overflow-hidden [&_button]:px-1!"
          highlightClassName={isCrisis ? 'bg-sell/25' : 'bg-ai/25'}
        />
      )}

      {/* 当前选中的方案详情卡 */}
      <AnimatePresence mode="wait">
        {suite && activePlan && (
          <motion.div
            key={`${suite.id}-${activePlan.id}`}
            initial={{ opacity: 0, y: 5 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -5 }}
            transition={springGentle}
            className="rounded-lg border border-border bg-muted/75 p-3"
          >
            {/* DeepSeek 建议观望 (HOLD) 克制提示条 */}
            {suite.llmHoldAdvice && (
              <div className="mb-2 flex items-start gap-1.5 rounded-md bg-warning/15 px-2 py-1.5 text-[11px] text-warning ring-1 ring-warning/30">
                <BrainCircuit className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  <strong>DeepSeek 建议观望：</strong>
                  {suite.llmHoldAdvice}
                </span>
              </div>
            )}

            <div className="mb-2 flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <span
                  className={cn(
                    'rounded px-2 py-0.5 text-[11px] font-semibold',
                    activePlan.actionType === 'CLOSE_POSITION'
                      ? 'bg-warning/20 text-warning ring-1 ring-warning/40'
                      : activePlan.side === 'LONG'
                        ? 'bg-buy/15 text-buy ring-1 ring-buy/30'
                        : 'bg-sell/15 text-sell ring-1 ring-sell/30'
                  )}
                >
                  {activePlan.actionType === 'CLOSE_POSITION'
                    ? '紧急平仓避险'
                    : `${activePlan.orderType === 'LIMIT' ? '限价' : '市价'}${
                        activePlan.side === 'LONG' ? '做多' : '做空'
                      } · ${activePlan.leverage}x`}
                </span>
                {suite.poweredBy === 'DEEPSEEK' && (
                  <span className="inline-flex items-center gap-0.5 rounded bg-ai/15 px-1.5 py-0.5 text-[10px] font-medium text-ai">
                    <BrainCircuit className="h-2.5 w-2.5" />
                    DeepSeek{suite.llmLatencyMs ? ` ${(suite.llmLatencyMs / 1000).toFixed(1)}s` : ''}
                  </span>
                )}
              </div>
              <span className="text-[11px] font-medium text-ai font-tabular">
                置信度 {suite.confidence} 分
              </span>
            </div>

            <p className="mb-2 text-xs leading-relaxed text-foreground">{activePlan.summary}</p>

            <ul className="mb-2.5 space-y-1 text-[11px] text-muted-foreground">
              {activePlan.reasons.map((r, i) => (
                <li key={i} className="flex items-start gap-1.5">
                  <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-ai" />
                  <span>{r}</span>
                </li>
              ))}
            </ul>

            {/* 方案核心参数（含 1R 落袋保本位与 ATR 动态止损） */}
            <div className="mb-2 grid grid-cols-4 gap-1.5 rounded-md bg-background/75 p-2 text-[11px] font-tabular">
              <div>
                <div className="text-[10px] text-muted-foreground/80">
                  {activePlan.orderType === 'LIMIT' ? '挂单价' : '参考价'}
                </div>
                <div className="font-medium text-foreground">
                  {formatPrice(activePlan.entryPrice, activeSymbol)}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-muted-foreground/80">落袋50%</div>
                <div className="font-medium text-buy/90">
                  {activePlan.partialTpPrice
                    ? formatPrice(activePlan.partialTpPrice, activeSymbol)
                    : '--'}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-muted-foreground/80">止盈 (TP)</div>
                <div className="font-medium text-buy">
                  {activePlan.takeProfit ? formatPrice(activePlan.takeProfit, activeSymbol) : '--'}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-muted-foreground/80">
                  止损{activePlan.stopLossPct ? ` (${activePlan.stopLossPct}%)` : ''}
                </div>
                <div className="font-medium text-sell">
                  {activePlan.stopLoss ? formatPrice(activePlan.stopLoss, activeSymbol) : '--'}
                </div>
              </div>
            </div>

            {/* 逻辑证伪条件 */}
            <div className="mb-3 flex items-start gap-1.5 rounded bg-background/50 px-2 py-1.5 text-[10px] text-muted-foreground">
              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-warning/90" />
              <span>
                <strong className="text-foreground/80">失效条件：</strong>
                {activePlan.invalidation}
              </span>
            </div>

            {orderError && <p role="alert" className="mb-2 text-xs text-sell">{orderError}</p>}
            {/* 执行与刷新按钮 */}
            <div className="flex gap-2">
              <GlassButton size="sm" material="tinted"
                type="button"
                onClick={handleExecutePlan}
                className={cn(
                  'flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold text-foreground shadow-sm transition-colors cursor-pointer',
                  activePlan.actionType === 'CLOSE_POSITION'
                    ? 'bg-warning text-background hover:bg-warning'
                    : isCrisis
                      ? 'bg-sell hover:bg-sell'
                      : 'bg-ai hover:bg-ai'
                )}
              >
                <Zap className="h-3.5 w-3.5" />
                <span>一键执行「{activePlan.label}」</span>
              </GlassButton>

              <GlassButton size="sm" material="tinted"
                type="button"
                onClick={() => runScan(true)}
                disabled={scanning}
                title="结合最新盘口与左侧情报重新推演方案（已接入 DeepSeek 时将重新请求模型）"
                className="flex items-center justify-center rounded-lg bg-secondary px-2.5 text-foreground/80 hover:bg-accent transition-colors cursor-pointer"
              >
                <RefreshCw className={cn('h-3.5 w-3.5', scanning && 'animate-spin')} />
              </GlassButton>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 快讯驱动自动交易控制台 */}
      {!hideAutoTrader && <AutoTraderCard />}
    </section>
  );
}
