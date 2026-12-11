import { useEffect } from 'react';
import { useMarketStore } from '@/shared/binance/marketStore';
import type { SymbolCode } from '@/shared/binance/types';
import {
  analyzeWithDeepSeek,
  type DeepSeekDecision,
  isDeepSeekReady,
} from '@/shared/llm/deepseekStore';
import type { NewsItem } from '@/shared/news-feed/newsStore';
import { useNewsStore } from '@/shared/news-feed/newsStore';
import { usePaperStore } from '@/shared/paper-engine/paperStore';
import { useSmartMoneyStore } from '@/shared/smart-money/smartMoneyStore';
import { generateStrategySuite } from './aiSignalEngine';
import { useAutoTraderStore } from './autoTraderStore';
import { scanTechnicalSignals } from './techScanner';

/** 自动交易扫描间隔 */
export const AUTO_TRADER_TICK_MS = 4000;
const TECH_SCAN_INTERVAL_MS = 3 * 60_000;
let lastTechScanAt = 0;

const SIZE_DECIMALS: Record<SymbolCode, number> = {
  BTCUSDT: 3,
  ETHUSDT: 3,
  SOLUSDT: 2,
};

function newsKey(item: NewsItem): string {
  return item.title.trim().toLowerCase();
}

function shortTitle(item: NewsItem): string {
  const t = item.titleZh ?? item.title;
  return t.length > 28 ? `${t.slice(0, 28)}…` : t;
}

export function getTodayStart(): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** 今日 AI 自动/手动执行的 AI 单已实现盈亏合计 */
export function getTodayAiRealizedPnl(): number {
  const start = getTodayStart();
  return usePaperStore
    .getState()
    .tradeHistory.filter(
      (r) => r.source === 'AI_AGENT' && r.timestamp >= start && r.realizedPnl !== undefined
    )
    .reduce((acc, r) => acc + (r.realizedPnl ?? 0), 0);
}

/**
 * 针对单条快讯 × 单个币种，调用 AI 多方案引擎做决策并执行
 * @returns 是否实际执行了下单/平仓
 */
function evaluateNewsForSymbol(
  item: NewsItem,
  symbol: SymbolCode,
  agentTag: '🦅 宏观猎手' | '🐋 聪明钱捕手' | '🧠 DeepSeek' | '📈 K线巡航' = '🦅 宏观猎手',
  llmDecision?: DeepSeekDecision | null
): boolean {
  const at = useAutoTraderStore.getState();
  const cfg = at.config;
  const market = useMarketStore.getState();
  const paper = usePaperStore.getState();

  const ticker = market.tickers[symbol];
  const price = ticker?.lastPrice;
  if (!Number.isFinite(price) || price <= 0) {
    at.addLog({ level: 'SKIP', symbol, message: `暂无 ${symbol} 实时价格，跳过` });
    return false;
  }

  // 当前主图币种拥有完整 K 线与盘口数据；其他币种仅用实时价格 + 快讯情绪推演
  const isActive = symbol === market.activeSymbol;
  const suite = generateStrategySuite({
    symbol,
    lastPrice: price,
    candles: isActive ? market.candles : [],
    bids: isActive ? market.bids : [],
    asks: isActive ? market.asks : [],
    activeNews: item,
    positions: paper.positions,
    riskPerTradeUsd: cfg.riskPerTradeUsd,
    maxLeverage: cfg.maxLeverage,
    availableBalance: paper.availableBalance,
    enablePartialTp: cfg.enablePartialTp,
    rescueMinImpact: cfg.rescueMinImpact,
    llmDecision,
  });

  // 1. 危机救援：高冲击反向快讯 + 持有反向仓位 → 自动避险平仓
  if (suite.mode === 'CRISIS_RESCUE') {
    const rescue = suite.plans.find((p) => p.actionType === 'CLOSE_POSITION');
    if (!rescue?.targetPositionId) return false;
    const target = paper.positions.find((p) => p.id === rescue.targetPositionId);
    if (target?.source === 'MANUAL') {
      at.addLog({
        level: 'RISK',
        symbol,
        message: `反向高冲击快讯（${item.impactScore}）威胁你的手动${
          target.side === 'LONG' ? '多单' : '空单'
        }，自动交易不会动手动仓位，请自行评估`,
      });
      return false;
    }
    if (!cfg.autoRescue) {
      at.addLog({
        level: 'RISK',
        symbol,
        message: `检测到反向高冲击快讯（${item.impactScore}），自动救援已关闭，请手动处理持仓`,
      });
      return false;
    }
    paper.closePosition(rescue.targetPositionId, price, '🤖 自动交易 · 反向快讯避险平仓');
    at.markTraded(symbol);
    at.addLog({
      level: 'EXEC',
      symbol,
      message: `反向快讯「${shortTitle(item)}」冲击 ${item.impactScore}，已自动平掉反向持仓`,
    });
    return true;
  }

  // 2. 机会捕捉：多重风控过滤 + 🐋 Hyperliquid 聪明钱一票否决 / 同向共振加分
  const newsSide =
    llmDecision?.action === 'LONG' || llmDecision?.action === 'SHORT'
      ? llmDecision.action
      : item.sentiment === 'BULLISH'
        ? 'LONG'
        : 'SHORT';
  if (!llmDecision && suite.dominantSide !== newsSide) {
    at.addLog({
      level: 'SKIP',
      symbol,
      message: `快讯偏${newsSide === 'LONG' ? '多' : '空'}但盘面动量相反，信号背离不开仓`,
    });
    return false;
  }

  // 🐋 聪明钱验证门：不再独立开单，而是作为一票否决 / 同向加分项
  let effectiveConfidence = suite.confidence;
  let whaleNote = '';
  if (cfg.enableSmartMoney) {
    const sm = useSmartMoneyStore.getState().consensus[symbol];
    const totalWhales = (sm?.longCount ?? 0) + (sm?.shortCount ?? 0);
    if (sm && totalWhales >= 2 && sm.dominantSide !== 'NEUTRAL') {
      const totalM = ((sm.longNotionalUsd + sm.shortNotionalUsd) / 1_000_000).toFixed(2);
      if (sm.dominantSide !== newsSide && sm.consensusPct >= cfg.smartMoneyMinConsensus) {
        at.addLog({
          level: 'RISK',
          symbol,
          message: `🐋 聪明钱一票否决：AI 偏${newsSide === 'LONG' ? '多' : '空'}，但 Hyperliquid 巨鲸 ${sm.consensusPct}% 反向${
            sm.dominantSide === 'LONG' ? '做多' : '砸盘做空'
          }（$${totalM}M），跳过开单`,
        });
        return false;
      }
      if (sm.dominantSide === newsSide && sm.consensusPct >= 55) {
        effectiveConfidence = Math.min(96, effectiveConfidence + 6);
        whaleNote = ` · 🐋 巨鲸同向 ${sm.consensusPct}%`;
      }
    }
  }

  if (effectiveConfidence < cfg.minConfidence) {
    at.addLog({
      level: 'SKIP',
      symbol,
      message: `综合置信度 ${effectiveConfidence}% 低于阈值 ${cfg.minConfidence}%`,
    });
    return false;
  }

  const lastTrade = at.lastTradeAt[symbol];
  if (lastTrade && Date.now() - lastTrade < cfg.cooldownMin * 60_000) {
    at.addLog({ level: 'SKIP', symbol, message: `处于 ${cfg.cooldownMin} 分钟冷却期内` });
    return false;
  }

  const symbolPos = paper.positions.filter((p) => p.symbol === symbol);
  if (symbolPos.some((p) => p.side === newsSide)) {
    at.addLog({ level: 'SKIP', symbol, message: '已持有同向仓位，不重复加仓' });
    return false;
  }
  if (symbolPos.length > 0) {
    at.addLog({
      level: 'SKIP',
      symbol,
      message: '持有反向仓位且冲击度不足以触发救援，保持观望',
    });
    return false;
  }

  const pendingSameSymbol = paper.openOrders.some(
    (o) => o.symbol === symbol && o.source === 'AI_AGENT'
  );
  if (pendingSameSymbol) {
    at.addLog({ level: 'SKIP', symbol, message: '已有 AI 限价挂单等待成交' });
    return false;
  }

  if (paper.positions.length >= cfg.maxPositions) {
    at.addLog({ level: 'SKIP', symbol, message: `持仓数已达上限 ${cfg.maxPositions}` });
    return false;
  }

  // 3. 选取与风险偏好匹配的方案（已由引擎按 ATR 动态止损 + 以损定仓反推出仓位与安全杠杆）
  const plan =
    suite.plans.find((p) => p.riskLevel === cfg.riskProfile && p.actionType === 'OPEN_ORDER') ??
    suite.plans.find((p) => p.actionType === 'OPEN_ORDER');
  if (!plan) return false;

  const leverage = Math.max(1, Math.min(plan.leverage, cfg.maxLeverage));
  const execPrice =
    plan.orderType === 'LIMIT'
      ? plan.entryPrice
      : isActive
        ? plan.side === 'LONG'
          ? (market.asks[0]?.price ?? price)
          : (market.bids[0]?.price ?? price)
        : price;

  const size = +plan.size.toFixed(SIZE_DECIMALS[symbol]);
  if (!(size > 0)) {
    at.addLog({ level: 'SKIP', symbol, message: '以损定仓计算数量不足或保证金不足，跳过' });
    return false;
  }

  const result = paper.placeOrder({
    symbol,
    side: plan.side,
    type: plan.orderType,
    size,
    leverage,
    executionPrice: execPrice,
    takeProfit: plan.takeProfit,
    partialTpPrice: cfg.enablePartialTp ? plan.partialTpPrice : undefined,
    stopLoss: plan.stopLoss,
    source: 'AI_AGENT',
    aiReason: `[${agentTag} · ${plan.label}${whaleNote}] ${item.titleZh ?? item.title}`,
    triggerTitle: item.titleZh ?? item.title,
  });

  if (!result.ok) {
    at.addLog({ level: 'SKIP', symbol, message: `下单失败：${result.error ?? '未知错误'}` });
    return false;
  }

  at.markTraded(symbol);
  at.addLog({
    level: 'EXEC',
    symbol,
    message: `${plan.orderType === 'LIMIT' ? '限价' : '市价'}${
      plan.side === 'LONG' ? '做多' : '做空'
    } ${size} @ ${execPrice} · ${leverage}x（以损定仓 ≈${plan.riskUsd ?? cfg.riskPerTradeUsd}U${
      plan.partialTpPrice ? ` · 1R落袋 ${plan.partialTpPrice}` : ''
    }${whaleNote}）← 「${shortTitle(item)}」`,
  });
  return true;
}

/** 当已配置 DeepSeek API Key 时，异步交给大模型做真正语义级研判；否则走同步规则引擎 */
function dispatchToEvaluator(
  item: NewsItem,
  symbol: SymbolCode,
  agentTag: '🦅 宏观猎手' | '🐋 聪明钱捕手' | '📈 K线巡航'
): void {
  if (!isDeepSeekReady()) {
    evaluateNewsForSymbol(item, symbol, agentTag);
    return;
  }

  const at = useAutoTraderStore.getState();
  const market = useMarketStore.getState();
  const paper = usePaperStore.getState();
  const ticker = market.tickers[symbol];
  const lp = ticker?.lastPrice;
  if (!Number.isFinite(lp) || lp <= 0) return;

  const isActive = symbol === market.activeSymbol;
  const candles = isActive ? market.candles : [];
  const bids = isActive ? market.bids : [];
  const asks = isActive ? market.asks : [];
  const recent = candles.slice(-20);
  const shortSlice = recent.slice(-5);
  const avg20 = recent.length > 0 ? recent.reduce((s, c) => s + c.close, 0) / recent.length : lp;
  const avg5 =
    shortSlice.length > 0 ? shortSlice.reduce((s, c) => s + c.close, 0) / shortSlice.length : lp;
  const bidVol = bids.reduce((s, b) => s + b.qty, 0);
  const askVol = asks.reduce((s, a) => s + a.qty, 0);
  const bidImbalancePct = Math.round((bidVol / Math.max(bidVol + askVol, 0.0001)) * 100);

  void analyzeWithDeepSeek({
    symbol,
    lastPrice: lp,
    priceChange24hPct: ticker.priceChangePercent,
    fundingRate: ticker.fundingRate,
    atrSwingPct: 0.85,
    bidImbalancePct,
    avg5,
    avg20,
    activeNews: item,
    smartMoney: useSmartMoneyStore.getState().consensus[symbol] ?? null,
    symbolPositions: paper.positions.filter((p) => p.symbol === symbol),
  }).then((decision) => {
    if (!useAutoTraderStore.getState().running) return;
    if (!decision) {
      at.addLog({ level: 'SKIP', symbol, message: 'DeepSeek 研判失败，本条跳过' });
      return;
    }
    if (decision.action === 'HOLD') {
      at.addLog({
        level: 'SKIP',
        symbol,
        message: `🧠 DeepSeek 判定观望 (${decision.confidence}%)：${decision.headline}`,
      });
      return;
    }
    evaluateNewsForSymbol(item, symbol, '🧠 DeepSeek', decision);
  });
}

/** 自动交易单次扫描：风控检查 → 清理过期挂单 → 处理新快讯与聪明钱共识 */
export function runAutoTraderTick(): void {
  const at = useAutoTraderStore.getState();
  if (!at.running) return;
  at.touchTick();

  const cfg = at.config;
  const now = Date.now();

  // 0. 日内止损熔断
  const todayPnl = getTodayAiRealizedPnl();
  if (todayPnl <= -Math.abs(cfg.dailyLossLimit)) {
    at.stop(
      `今日 AI 已实现亏损 ${todayPnl.toFixed(2)} USDT，触及日内止损上限 ${cfg.dailyLossLimit} USDT，自动停止`
    );
    return;
  }

  // 1. 撤销超时未成交的 AI 限价单（对应方案的「逻辑失效条件」）
  const paper = usePaperStore.getState();
  paper.openOrders
    .filter((o) => o.source === 'AI_AGENT' && now - o.createdAt > cfg.limitOrderTtlMin * 60_000)
    .forEach((o) => {
      usePaperStore.getState().cancelOrder(o.id);
      at.addLog({
        level: 'INFO',
        symbol: o.symbol,
        message: `AI 限价单 @ ${o.price} 超过 ${cfg.limitOrderTtlMin} 分钟未成交，已自动撤销`,
      });
    });

  // 2. 🦅 宏观猎手：筛选新出现的高冲击、仍在时效内的快讯
  if (cfg.enableMacroHunter) {
    const maxAgeMs = cfg.newsMaxAgeMin * 60_000;
    const candidates = useNewsStore
      .getState()
      .items.filter((n) => !useAutoTraderStore.getState().processedKeys[newsKey(n)])
      .filter((n) => now - n.publishedAt <= maxAgeMs)
      .sort((a, b) => b.impactScore - a.impactScore);

    for (const item of candidates) {
      useAutoTraderStore.getState().markProcessed(newsKey(item));

      if (item.impactScore < cfg.minImpact) continue;

      if (item.sentiment === 'NEUTRAL' && !isDeepSeekReady()) {
        at.addLog({
          level: 'INFO',
          message: `高冲击快讯方向不明（${item.impactScore}）「${shortTitle(item)}」，等待盘面脉冲确认方向`,
        });
        continue;
      }

      at.addLog({
        level: 'INFO',
        message: `${isDeepSeekReady() ? '🧠 送交 DeepSeek 研判' : '🦅 捕获快讯'} · 冲击 ${item.impactScore} · ${item.source}「${shortTitle(item)}」`,
      });

      for (const symbol of item.symbols) {
        if (!useAutoTraderStore.getState().running) return;
        dispatchToEvaluator(item, symbol, '🦅 宏观猎手');
      }
    }
  }

  // 3. 📈 K 线指标自主巡航：每 3 分钟扫描 BTC/ETH/SOL 15m 真实 K 线与多指标，发现结构即送交 DeepSeek 拍板
  if ((cfg.enableTechScanner ?? true) && now - lastTechScanAt >= TECH_SCAN_INTERVAL_MS) {
    lastTechScanAt = now;
    void scanTechnicalSignals().then((signals) => {
      const curAt = useAutoTraderStore.getState();
      if (!curAt.running || !(curAt.config.enableTechScanner ?? true)) return;

      if (signals.length === 0) {
        curAt.addLog({
          level: 'INFO',
          message: '📈 15m K 线巡航完毕：BTC/ETH/SOL 暂无高胜率指标共振，继续空仓等待',
        });
        return;
      }

      for (const sig of signals) {
        if (!useAutoTraderStore.getState().running) return;
        if (useAutoTraderStore.getState().processedKeys[sig.dedupKey]) continue;
        useAutoTraderStore.getState().markProcessed(sig.dedupKey);

        curAt.addLog({
          level: 'INFO',
          symbol: sig.symbol,
          message: `📈 捕获 ${sig.summaryText}，${isDeepSeekReady() ? '送交 DeepSeek 最终拍板' : '交由策略引擎评估'}`,
        });
        dispatchToEvaluator(sig.signalItem, sig.symbol, '📈 K线巡航');
      }
    });
  }
  // 注：Hyperliquid 聪明钱不再独立开单，改为在 evaluateNewsForSymbol 中作为「一票否决 / 同向共振加分」网关
}

/** 重大数据窗口：高重要性日程公布前 5 分钟 至 公布后 20 分钟 */
const MACRO_WINDOW_BEFORE_MS = 5 * 60_000;
const MACRO_WINDOW_AFTER_MS = 20 * 60_000;

/** 窗口内：15 秒涨跌 ≥ 0.3% 即视为数据驱动脉冲；窗口外：60 秒 ≥ 0.8% 才触发 */
const PULSE_RULES = {
  macro: { lookbackMs: 15_000, threshold: 0.003 },
  normal: { lookbackMs: 60_000, threshold: 0.008 },
};
const PULSE_COOLDOWN_MS = 60_000;

/** 当前处于公布窗口内的高重要性经济日程（如 CPI / 非农 / 利率决议） */
export function getActiveMacroWindow(now = Date.now()) {
  return (
    useNewsStore
      .getState()
      .calendarEvents.filter(
        (ev) =>
          ev.impact === 'High' &&
          now >= ev.timestamp - MACRO_WINDOW_BEFORE_MS &&
          now <= ev.timestamp + MACRO_WINDOW_AFTER_MS
      )
      .sort((a, b) => Math.abs(now - a.timestamp) - Math.abs(now - b.timestamp))[0] ?? null
  );
}

/**
 * 监听币安实时成交价，识别短时价格脉冲。
 * 免费新闻源有几分钟延迟，而 CPI 等数据的行情在前几秒就已走完，所以直接以盘面为准。
 * 由 WebSocket 推送驱动（而非定时器），页面在后台时也不会被浏览器降频。
 */
function startPulseWatcher(): () => void {
  const buffer: Array<{ t: number; p: number }> = [];
  let symbol = useMarketStore.getState().activeSymbol;
  let lastPulseAt = 0;

  return useMarketStore.subscribe((state) => {
    const atState = useAutoTraderStore.getState();
    if (!atState.running || !atState.config.enableMacroHunter) return;

    if (state.activeSymbol !== symbol) {
      symbol = state.activeSymbol;
      buffer.length = 0;
    }

    const price = state.tickers[symbol]?.lastPrice;
    if (!Number.isFinite(price) || price <= 0) return;

    const now = Date.now();
    const last = buffer[buffer.length - 1];
    if (last && last.p === price && now - last.t < 1000) return;
    buffer.push({ t: now, p: price });
    while (buffer.length > 0 && now - buffer[0].t > 90_000) buffer.shift();

    if (now - lastPulseAt < PULSE_COOLDOWN_MS) return;

    const macroEvent = getActiveMacroWindow(now);
    const rule = macroEvent ? PULSE_RULES.macro : PULSE_RULES.normal;
    const ref = buffer.find((x) => now - x.t <= rule.lookbackMs);
    // 缓冲区覆盖时长不足时不判断，避免刚启动就误触发
    if (!ref || now - buffer[0].t < rule.lookbackMs * 0.6) return;

    const change = (price - ref.p) / ref.p;
    if (Math.abs(change) < rule.threshold) return;
    lastPulseAt = now;

    const up = change > 0;
    const pct = `${up ? '+' : ''}${(change * 100).toFixed(2)}%`;
    const seconds = Math.round((now - ref.t) / 1000);
    const eventLabel = macroEvent
      ? `${macroEvent.countryLabel}「${macroEvent.titleZh ?? macroEvent.title}」公布窗口`
      : '非数据窗口';

    const item = useNewsStore.getState().injectSignalEvent({
      title: `${eventLabel} · ${symbol} ${seconds} 秒内${up ? '急拉' : '急跌'} ${pct}`,
      sentiment: up ? 'BULLISH' : 'BEARISH',
      importance: macroEvent ? 90 : 85,
      breakdown: `币安实时成交价 ${ref.p} → ${price}（${pct} / ${seconds}s）${
        macroEvent ? ` · 重大数据窗口：${macroEvent.title}` : ''
      }`,
      symbols: [symbol],
    });

    const at = useAutoTraderStore.getState();
    at.markProcessed(newsKey(item));
    at.addLog({
      level: 'INFO',
      symbol,
      message: `⚡ 盘面脉冲：${seconds} 秒${up ? '上涨' : '下跌'} ${pct}（${eventLabel}），立即推演`,
    });
    evaluateNewsForSymbol(item, symbol);
  });
}

/** 在面板挂载期间驱动自动交易：定时扫描快讯 + 实时监听盘面脉冲 */
export function useAutoTraderRunner(): void {
  const running = useAutoTraderStore((s) => s.running);

  useEffect(() => {
    if (!running) return;
    runAutoTraderTick();
    const timer = setInterval(runAutoTraderTick, AUTO_TRADER_TICK_MS);
    const stopPulse = startPulseWatcher();
    return () => {
      clearInterval(timer);
      stopPulse();
    };
  }, [running]);
}
