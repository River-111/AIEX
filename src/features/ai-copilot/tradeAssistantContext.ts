import { useMarketStore } from '@/shared/binance/marketStore';
import type { SymbolCode } from '@/shared/binance/types';
import { formatPrice, formatSignedUsd, formatUsd } from '@/shared/lib/cn';
import { calcOrderMargin, calcPositionMetrics, calcPositionSettlement, usePaperStore } from '@/shared/paper-engine/paperStore';
import { usePositionSelection } from '@/shared/paper-engine/positionSelection';
import { getDecisionSnapshot } from '@/shared/binance/decisionSnapshot';
import { modelMarket } from './signalSnapshot';
import { quickPrice, type QuickOrder } from './quickOrder';
import { useAutoTraderStore } from './autoTraderStore';

const symbolAliases: Record<SymbolCode, RegExp> = {
  BTCUSDT: /\bBTC(?:USDT)?\b|比特币/i,
  ETHUSDT: /\bETH(?:USDT)?\b|以太坊/i,
  SOLUSDT: /\bSOL(?:USDT|ANA)?\b/i,
};

function mentionedSymbols(question: string): SymbolCode[] {
  const aliases = Object.keys(symbolAliases).filter(symbol => symbolAliases[symbol].test(question));
  const tokens = question.toUpperCase().match(/[A-Z0-9_]+/g) ?? [];
  const contracts = useMarketStore.getState().contracts;
  return [...new Set([...aliases,...tokens.map(t=>t.endsWith('USDT') ? t : t+'USDT').filter(t=>contracts.includes(t))])];
}

function timestampText(timestamp: number) {
  const date = new Date(timestamp);
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

const trimNote = (note?: string) => note?.slice(0, 320);
const roundUsd = (value: number) => Number(value.toFixed(2));

export function makeTradeAssistantSnapshot(question: string, focus?: string) {
  const paper = usePaperStore.getState();
  const market = useMarketStore.getState();
  const selection = usePositionSelection.getState().selected;
  const selectedPosition = paper.positions.find((position) => position.id === selection?.id);
  const mentioned = focus ? [focus] : mentionedSymbols(question);
  const holdings = paper.positions.map((position) => {
    const ticker = market.tickers[position.symbol];
    const price = [ticker?.lastPrice, ticker?.markPrice].find((p) => Number.isFinite(p) && p > 0);
    const metrics = calcPositionMetrics(position, price ?? position.entryPrice);
    const estimate = (trigger?: number) => trigger && trigger > 0
      ? roundUsd(calcPositionSettlement(position, trigger).netRealizedPnl) : undefined;
    return {
      id: position.id, symbol: position.symbol, side: position.side, source: position.source,
      openedAt: timestampText(position.openedAt),
      size: position.size, entryPrice: position.entryPrice, latestPrice: price,
      leverage: position.leverage, margin: roundUsd(position.margin),
      unrealizedPnl: price === undefined ? undefined : roundUsd(metrics.unrealizedPnl),
      liquidationEstimate: metrics.liqPrice,
      takeProfit: position.takeProfit, stopLoss: position.stopLoss,
      netAtTakeProfit: estimate(position.takeProfit), netAtStopLoss: estimate(position.stopLoss),
      partialTpPrice: position.partialTpPrice, partialTaken: !!position.partialTpTaken,
      breakevenMoved: !!position.breakevenMoved, note: trimNote(position.aiReason),
    };
  });
  const relevantHistory = paper.tradeHistory.filter((fill) => !mentioned.length || mentioned.includes(fill.symbol));
  const today = new Date().setHours(0, 0, 0, 0);
  const settled = relevantHistory.filter((fill) => !fill.action.startsWith('OPEN_') && Number.isFinite(fill.realizedPnl));
  const todaySettled = settled.filter((fill) => fill.timestamp >= today);
  const recentAiOpens = relevantHistory.filter((fill) => fill.source === 'AI_AGENT' && fill.action.startsWith('OPEN_')).slice(0, 8);
  const openPositionIds = new Set(holdings.map((position) => position.id));
  const liveOpens = paper.tradeHistory.filter((fill) =>
    fill.action.startsWith('OPEN_') && !!fill.positionId && openPositionIds.has(fill.positionId),
  ).slice(0, 12);
  const recentFills = Array.from(new Map(
    [...relevantHistory.slice(0, 20), ...recentAiOpens, ...liveOpens].map((fill) => [fill.id, fill]),
  ).values()).sort((a, b) => b.timestamp - a.timestamp).map((fill) => ({
    id: fill.id, positionId: fill.positionId, symbol: fill.symbol, action: fill.action,
    time: timestampText(fill.timestamp),
    price: fill.price, size: fill.size, source: fill.source, realizedPnl: fill.realizedPnl,
    leverage: fill.leverage, stopLoss: fill.stopLoss, takeProfit: fill.takeProfit,
    note: trimNote(fill.note),
    evidence: fill.aiDecision && {
      ...fill.aiDecision,
      // Full evidence stays local. Avoid sending dozens of historical market snapshots.
      trace: undefined,
      directionEvidence: (fill.aiDecision.directionEvidence ?? []).slice(0, 4).map((line) => trimNote(line)),
      invalidation: trimNote(fill.aiDecision.invalidation),
    },
  }));
  const relevantSymbols = new Set([market.activeSymbol, ...mentioned, ...holdings.map((position) => position.symbol)]);
  const autoTrader = useAutoTraderStore.getState();
  return {
    capturedAt: new Date().toISOString(),
    mode: 'PAPER_TRADING',
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    activeSymbol: market.activeSymbol,
    selectedPositionId: selectedPosition?.id,
    requestedSymbols: mentioned,
    trackedPrices: [...relevantSymbols].map((symbol) => ({
      symbol,
      lastPrice: market.tickers[symbol]?.lastPrice || undefined,
      markPrice: market.tickers[symbol]?.markPrice || undefined,
      change24hPct: market.tickers[symbol]?.priceChangePercent,
    })),
    balance: {
      availableUsd: roundUsd(paper.availableBalance),
      orderMarginUsd: roundUsd(paper.openOrders.reduce((sum, order) => sum + calcOrderMargin(order), 0)),
      positionMarginUsd: roundUsd(paper.positions.reduce((sum, position) => sum + position.margin, 0)),
    },
    positions: holdings,
    orders: paper.openOrders.slice(0, 20).map((order) => ({
      symbol: order.symbol, side: order.side, source: order.source, limitPrice: order.price,
      size: order.size, leverage: order.leverage, takeProfit: order.takeProfit, stopLoss: order.stopLoss,
    })),
    pendingOrderCount: paper.openOrders.length,
    retainedFillCount: paper.tradeHistory.length,
    realizedOnRecord: {
      count: settled.length,
      netUsd: roundUsd(settled.reduce((sum, fill) => sum + (fill.realizedPnl ?? 0), 0)),
      todayNetUsd: roundUsd(todaySettled.reduce((sum, fill) => sum + (fill.realizedPnl ?? 0), 0)),
    },
    recentFills,
    autoTradingRunning: autoTrader.running,
    riskProfile: autoTrader.config.riskProfile,
    dynamicManagement: autoTrader.config.dynamicManagement,
    lastAutoDecision: autoTrader.lastDecision,
    riskBudgetUsd: autoTrader.config.riskPerTradeUsd,
  };
}

export async function reviewDraft(order:QuickOrder) {
  const {symbol,side} = order;
  const data = await getDecisionSnapshot(symbol);
  const indicators = data && modelMarket(data);
  const ticker = useMarketStore.getState().tickers[symbol];
  const price = data?.lastPrice ?? quickPrice(symbol,ticker);
  const snapshot = makeTradeAssistantSnapshot('',symbol);
  const direction = side==='LONG'?'多':'空';
  const title = symbol+' '+(order.reduction?'减持':'开')+direction+'仓';
  const fallback = !price ? title+'暂无新鲜报价，建议等待行情恢复后再核对。草案未提交。'
    : title+'，快照价 '+formatPrice(price,symbol)+' USDT。'+(indicators
      ? '近 5 / 20 根一分钟均价分别为 '+formatPrice(indicators.avg5,symbol)+' / '+formatPrice(indicators.avg20,symbol)+
        '，前十档买量占 '+indicators.bidImbalancePct+'%。'
      : '盘口或短周期走势暂不完整。')+'草案未提交，确认前请核对最新价和风险。';
  return {fallback, context:{
    ...snapshot,
    trackedPrices:[{symbol,lastPrice:price,tradeTime:timestampText(data?.tradeTime ?? ticker?.tradeTime ?? NaN)}],
    pendingDraft:order,
    minuteMarket:indicators,
  }};
}

export function localTradeAssistantReply(
  question: string,
  snapshot: ReturnType<typeof makeTradeAssistantSnapshot>,
  language: 'zh' | 'en',
) {
  const en = language === 'en';
  if (/挂单|委托|\b(pending|orders?)\b/i.test(question) && !/开的|开了/.test(question)) {
    const orders = snapshot.orders.filter((order) => !snapshot.requestedSymbols.length || snapshot.requestedSymbols.includes(order.symbol));
    if (!orders.length) return en ? 'No matching pending orders.' : '当前没有符合条件的未成交委托。';
    return orders.slice(0, 6).map((order) =>
      `${order.symbol} · ${order.side === 'LONG' ? (en ? 'Long' : '做多') : (en ? 'Short' : '做空')} ${order.size} @ ${formatPrice(order.limitPrice, order.symbol)} · ${order.leverage}×`,
    ).join('\n');
  }
  if (/余额|权益|赚了多少|亏了多少|今天.*盈亏|\b(balance|equity|realized p&l)\b/i.test(question)) {
    const { availableUsd, positionMarginUsd, orderMarginUsd } = snapshot.balance;
    const { netUsd, todayNetUsd, count } = snapshot.realizedOnRecord;
    return en
      ? `Available: ${formatUsd(availableUsd)} U · Position margin: ${formatUsd(positionMarginUsd)} U · Reserved for orders: ${formatUsd(orderMarginUsd)} U.\nSettled P&L in retained records: ${formatSignedUsd(netUsd)} U across ${count} closing fills. Today: ${formatSignedUsd(todayNetUsd)} U.`
      : `可用余额 ${formatUsd(availableUsd)} U · 持仓保证金 ${formatUsd(positionMarginUsd)} U · 挂单冻结 ${formatUsd(orderMarginUsd)} U。\n本地记录中 ${count} 笔平仓已结算 ${formatSignedUsd(netUsd)} U，其中今天 ${formatSignedUsd(todayNetUsd)} U。`;
  }
  if (/开.*单|开仓.*(原因|依据)|几单|成交|\b(fills?|trades?|opened)\b/i.test(question)) {
    const asksAiOpens = /开.*单|开仓|几单|\b(ai|opened)\b/i.test(question);
    const fills = snapshot.recentFills.filter((fill) =>
      (!snapshot.requestedSymbols.length || snapshot.requestedSymbols.includes(fill.symbol))
      && (!asksAiOpens || (fill.source === 'AI_AGENT' && fill.action.startsWith('OPEN_'))),
    ).slice(0, 5);
    if (!fills.length) return en ? 'No matching recent fills were found.' : '本地记录里没有找到符合条件的近期成交。';
    return fills.map((fill) => {
      const isOpen = fill.action.startsWith('OPEN_');
      const isLong = fill.action.endsWith('LONG');
      const action = en ? `${isOpen ? 'Open' : 'Close'} ${isLong ? 'long' : 'short'}`
        : `${isOpen ? '开' : '平'}${isLong ? '多' : '空'}`;
      const time = fill.time ? new Date(fill.time).toLocaleString() : '—';
      const detail = [fill.evidence?.directionEvidence[0], fill.note].filter(Boolean).join(' · ');
      const summary = `${time} · ${fill.symbol} ${action} ${fill.size} @ ${formatPrice(fill.price, fill.symbol)}${fill.leverage ? ` · ${fill.leverage}×` : ''}`;
      const realized = fill.realizedPnl === undefined ? '' : ` · ${formatSignedUsd(fill.realizedPnl)} U`;
      return `${summary}${realized}\n${detail || (en ? 'No strategy note recorded.' : '这笔成交未保存策略备注。')}`;
    }).join('\n\n');
  }

  const candidates = snapshot.requestedSymbols.length
    ? snapshot.positions.filter((position) => snapshot.requestedSymbols.includes(position.symbol))
    : snapshot.positions;
  const selected = candidates.find((position) => position.id === snapshot.selectedPositionId);
  const holdings = selected ? [selected] : candidates.slice(0, 6);
  if (!holdings.length) return en ? 'No matching open positions. Connect DeepSeek for a broader discussion.' : '当前没有符合条件的持仓。启用 DeepSeek 后，可以继续讨论更具体的问题。';

  const summary = holdings.map((position) => {
    const direction = position.side === 'LONG' ? (en ? 'Long' : '做多') : (en ? 'Short' : '做空');
    const floating = position.unrealizedPnl === undefined ? (en ? 'price unavailable' : '暂无报价') : `${formatSignedUsd(position.unrealizedPnl)} U`;
    const level = (price?: number, net?: number) => price
      ? `${formatPrice(price, position.symbol)}${net === undefined ? '' : ` (${formatSignedUsd(net)} U)`}`
      : (en ? 'unset' : '未设');
    return en
      ? `${position.symbol} ${direction} ${position.size} · ${position.leverage}× · Unrealized P&L ${floating}\nTake profit ${level(position.takeProfit, position.netAtTakeProfit)} · Stop loss ${level(position.stopLoss, position.netAtStopLoss)}`
      : `${position.symbol} ${direction} ${position.size} · ${position.leverage}× · 未实现盈亏 ${floating}\n止盈 ${level(position.takeProfit, position.netAtTakeProfit)} · 止损 ${level(position.stopLoss, position.netAtStopLoss)}`;
  });
  const followUp = en
    ? 'Review how much the stop would cost and whether the original entry condition still holds. Trigger-price estimates include trading fees.'
    : '可以先看触发止损大约会亏多少，再核对当初的开仓条件是否仍成立。括号按触发价估算净盈亏，已计开平仓手续费。';
  return [...summary, followUp].join('\n\n');
}
