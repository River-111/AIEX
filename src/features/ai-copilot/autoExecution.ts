import { isDecisionSnapshotFresh, type DecisionSnapshot } from '@/shared/binance/decisionSnapshot';
import type { SymbolCode } from '@/shared/binance/types';
import type { DeepSeekDecision } from '@/shared/llm/deepseekStore';
import type { NewsItem } from '@/shared/news-feed/newsStore';
import { accountLimits } from '@/shared/paper-engine/accountRisk';
import { usePaperStore } from '@/shared/paper-engine/paperStore';
import { useSmartMoneyStore } from '@/shared/smart-money/smartMoneyStore';
import { ADAPTIVE_PROFILES, confidenceThreshold, decideAdaptive, entryBudget, entryPreview } from './adaptiveDecision';
import { generateStrategySuite, measureAtr, priceEntry } from './aiSignalEngine';
import { useAutoTraderStore, type AutoDecision, type AutoTraderLogLevel } from './autoTraderStore';
import { freeRiskStatus, goalStatus } from './tradingGoal';

export function decisionFor(symbol: SymbolCode, model: boolean): AutoDecision {
  const { config, goalMode, goal } = useAutoTraderStore.getState();
  return {
    time: Date.now(), symbol, dynamic: config.dynamicManagement, profile: config.riskProfile,
    engine: model ? 'DeepSeek' : '本地策略', action: '观望', market: '等待行情', reason: '',
    maxLeverage: config.maxLeverage,
    maxRiskUsd: goalMode ? Math.min(config.riskPerTradeUsd, goal.perTrade) : config.riskPerTradeUsd,
  };
}

export function recordDecision(decision: AutoDecision, reason: string, level: AutoTraderLogLevel = 'SKIP') {
  const { symbol, action, market, dynamic, riskUsd, size, leverage } = decision;
  useAutoTraderStore.setState({ lastDecision: { ...decision, time: Date.now(), reason } });
  const trade = size ? ` · ${decision.side === 'LONG' ? '多' : '空'} ${size} · ${leverage}× · 预算 ${riskUsd} U` : '';
  const p = decision.prices;
  const prices = p ? ` · 委托价 ${p.entry} · 止损 ${p.stop} · 止盈 ${p.target}${p.partial ? ' · 1R ' + p.partial : ''}` : '';
  const trigger = decision.trigger ? ` · ${decision.trigger.slice(0, 60)}` : '';
  useAutoTraderStore.getState().addLog({
    symbol, level, scoreNote: decision.scoreNote, message: `${dynamic ? '动态' : '固定'} · ${market} · ${action}${trade} · ${reason}${prices}${trigger}`,
  });
}

/** Synchronous by design: no other signal can spend the same available budget
 * between reading the ledger and submitting the paper order. */
export function executeSignal(
  item: NewsItem, snapshot: DecisionSnapshot, macroWindow: boolean,
  llm: DeepSeekDecision | null, originalPositionId?: string,
) {
  const at = useAutoTraderStore.getState();
  const cfg = at.config;
  const paper = usePaperStore.getState();
  if (!at.running || paper.aiHalted) return;
  const { symbol, lastPrice, candles, bids, asks } = snapshot;
  const decision = decisionFor(symbol, !!llm);
  decision.trigger = item.titleZh ?? item.title;
  const skip = (why: string, risk = false) => recordDecision(decision, why, risk ? 'RISK' : 'SKIP');
  const atr = measureAtr(candles, lastPrice);
  if (!isDecisionSnapshotFresh(snapshot) || !atr) return skip('行情已过期或 ATR 不足，未提交委托');
  decision.rawAtrPct = atr.rawAtrPct;
  decision.atrPct = atr.atrSwingPct;
  decision.market = '信号筛选';

  const risk = at.goalMode ? goalStatus(at.goal, cfg, paper) : freeRiskStatus(cfg, paper);
  if (risk.reason || (at.goalMode && (at.startedAt ?? 0) < risk.start)) {
    at.stop(risk.reason || '目标交易已到期');
    return;
  }

  const limits = accountLimits();
  const maxLeverage = Math.min(cfg.maxLeverage, limits?.maxLeverage ?? Infinity);
  const positions = paper.positions.filter(p => p.symbol === symbol);
  const suite = generateStrategySuite({
    symbol, lastPrice, candles, bids, asks, activeNews: item,
    positions: paper.positions, availableBalance: paper.availableBalance,
    riskPerTradeUsd: risk.budget, maxLeverage, maxNotionalUsd: limits?.maxSingleOrderUsd,
    enablePartialTp: cfg.enablePartialTp, rescueMinImpact: cfg.rescueMinImpact,
    llmDecision: llm,
  });
  if (!suite) return skip('缺少有效波动数据');
  decision.confidence = suite.confidence;
  if (llm?.action === 'HOLD') return skip(llm.headline);
  // Rescue can only reduce an existing position. Dynamic entry restrictions
  // do not stop a protective close or turn it into a reversal.
  if (suite.mode === 'CRISIS_RESCUE' || llm?.action === 'CLOSE_POSITION') {
    const targetId = llm?.action === 'CLOSE_POSITION' ? originalPositionId
      : suite.plans.find(p => p.actionType === 'CLOSE_POSITION')?.targetPositionId;
    const target = positions.find(p => p.id === targetId);
    if (!target || target.source !== 'AI_AGENT' || target.deploymentId || (llm && target.id !== originalPositionId)) {
      return skip('没有可明确识别的原 AI 持仓，保留手动和新增仓位', true);
    }
    if (!cfg.autoRescue) return skip('自动救援已关闭，请核对反向信号和持仓', true);
    const reason = llm?.action === 'CLOSE_POSITION' ? llm.headline : `反向快讯冲击度 ${item.impactScore}，自动避险`;
    paper.closePosition(target.id, lastPrice, reason);
    at.markTraded(symbol);
    return recordDecision({ ...decision, action: '避险平仓', side: target.side }, reason, 'EXEC');
  }

  const side = suite.dominantSide;
  if (!llm && (item.sentiment === 'NEUTRAL' || (side === 'LONG') !== (item.sentiment === 'BULLISH'))) {
    return skip('信号与本地盘面方向不一致');
  }
  let confidence = suite.confidence;
  let whaleNote = '';
  const profile = ADAPTIVE_PROFILES[cfg.riskProfile];
  const minimum = cfg.dynamicManagement ? confidenceThreshold(cfg) : cfg.minConfidence;
  const sm = cfg.enableSmartMoney && useSmartMoneyStore.getState().consensus[symbol];
  const consensus = !cfg.enableSmartMoney ? '未启用聪明钱过滤'
    : !sm ? '没有聪明钱数据'
    : `聪明钱 ${sm.longCount} 多 / ${sm.shortCount} 空，${sm.dominantSide === 'NEUTRAL' ? '无单边共识' : (sm.dominantSide === 'LONG' ? '多头' : '空头') + sm.consensusPct + '%'}`;
  if (sm && sm.longCount + sm.shortCount >= 2 && sm.dominantSide !== 'NEUTRAL') {
    if (sm.dominantSide !== side && sm.consensusPct >= cfg.smartMoneyMinConsensus) {
      return skip(`巨鲸反向共识 ${sm.consensusPct}%，否决开仓`, true);
    }
    if (sm.dominantSide === side && sm.consensusPct >= 55) {
      confidence = Math.min(96, confidence + 6);
      whaleNote = ` · 巨鲸同向 ${sm.consensusPct}%`;
    }
  }
  decision.confidence = confidence;
  const adjustment = whaleNote ? `${suite.confidence} + 6（上限 96）= ${confidence}` : `${confidence}（未加分）`;
  const origin = llm ? llm.rawConfidence === null ? '系统默认' : 'DeepSeek 自评' : '本地规则';
  decision.scoreNote = `${origin} · ${adjustment} 分 · 开仓门槛 ${minimum} 分`;

  const adaptive = cfg.dynamicManagement ? decideAdaptive({
    config: cfg, side, confidence, candles, bids, asks, lastPrice, rawAtrPct: atr.rawAtrPct,
    macroWindow, lossStreak: risk.lossStreak, remainingRatio: risk.remaining / risk.cap,
  }) : null;
  decision.market = adaptive?.market ?? '固定方案';
  decision.weights = adaptive?.weights;

  if (!Number.isFinite(risk.reserved)) return skip('AI 仓位或挂单缺少止损，暂停开仓', true);
  if (risk.budget <= 0) return skip('风险额度已占用，暂停开仓', true);
  if (adaptive && !adaptive.tier) return skip(adaptive.reason);
  if (confidence < cfg.minConfidence) return skip(`置信度 ${confidence} 分低于阈值 ${cfg.minConfidence} 分`);
  const lastTrade = at.lastTradeAt[symbol];
  if (lastTrade && Date.now() - lastTrade < cfg.cooldownMin * 60_000) return skip(`处于 ${cfg.cooldownMin} 分钟冷却期内`);
  if (positions.length) return skip('已有该合约持仓，不重复开仓');
  if (paper.openOrders.some(o => o.symbol === symbol && o.source === 'AI_AGENT')) return skip('已有 AI 限价挂单');
  // A pending entry must occupy a slot even before its limit price trades.
  if (paper.positions.length + paper.openOrders.length >= cfg.maxPositions) {
    return skip(`持仓与挂单已达上限 ${cfg.maxPositions}`, true);
  }
  const tier = adaptive?.tier ?? cfg.riskProfile;
  const plan = suite.plans.find(p => p.riskLevel === tier && p.actionType === 'OPEN_ORDER');
  if (!plan?.entryDecision) return skip('未找到授权范围内的开仓方案');
  const riskFactor = adaptive?.riskFactor ?? entryPreview(cfg, risk, macroWindow).riskFactor;
  const riskUsd = entryBudget(risk.budget, riskFactor);
  const stopAtr = adaptive?.stopAtrMultiple ?? plan.entryDecision.stopAtrMultiple;
  const targetR = adaptive?.targetR ?? plan.entryDecision.targetR;
  const entryPrice = plan.orderType === 'LIMIT' ? plan.entryPrice : side === 'LONG' ? asks[0].price : bids[0].price;
  const { sizing, stopLoss, takeProfit, partialTpPrice } = priceEntry({
    symbol, side, entryPrice, riskUsd, atrSwingPct: atr.atrSwingPct, stopAtrMultiple: stopAtr, targetR,
    confidence, riskLevel: tier, maxLeverage, maxNotionalUsd: limits?.maxSingleOrderUsd, leverageCap: adaptive?.leverageCap,
    availableBalance: paper.availableBalance, enablePartialTp: cfg.enablePartialTp, aiSuggestedLeverage: llm?.suggestedLeverage,
  });
  const { size, leverage } = sizing;
  if (!(size > 0 && leverage >= 1 && leverage <= cfg.maxLeverage && riskUsd > 0 && riskUsd <= risk.budget)) {
    return skip('风险预算或可用保证金不足，无法满足最小下单精度', true);
  }
  const action = tier === 'LOW' ? '限价挂单' : tier === 'MEDIUM' ? '市价顺势' : adaptive ? '突破追击' : '市价追击';
  const note = (adaptive?.reason ?? '按用户固定档位执行') + whaleNote;
  const reason = llm ? `${note} · ${llm.headline}` : note;
  const trace = plan.entryDecision.trace;
  const checks = [
    `下单前复核 · ${profile.label}档 · 信号年龄 ${Math.max(0, (Date.now() - item.publishedAt) / 60_000).toFixed(2)} 分钟，时效上限 ${cfg.newsMaxAgeMin} 分钟。`,
    ...(adaptive?.checks ?? []),
    plan.orderType === 'LIMIT'
      ? `参考价 ${lastPrice}，按波段 ATR 的 45% 回调，幅度最多 0.45%，按价格精度挂单 ${entryPrice}。`
      : `参考价 ${lastPrice}，市价${side === 'LONG' ? '买入取卖一' : '卖出取买一'} ${entryPrice}。`,
    `同币无持仓及 AI 挂单，冷却检查通过（${cfg.cooldownMin} 分钟）。下单前持仓和挂单 ${paper.positions.length + paper.openOrders.length} / ${cfg.maxPositions}。`,
    `日内风险剩余 ${risk.remaining.toFixed(2)} USDT（已扣除预留 ${risk.reserved.toFixed(2)}）。单笔可用 ${risk.budget} × ${riskFactor * 100}% = ${riskUsd} USDT（向下取到分）。`,
  ];
  const result = paper.placeOrder({
    symbol, side, type: plan.orderType, size, leverage, executionPrice: entryPrice, referencePrice: lastPrice,
    takeProfit, partialTpPrice, stopLoss, goalExpiresAt: at.goalMode ? risk.end : undefined,
    source: 'AI_AGENT', triggerTitle: item.titleZh ?? item.title,
    management: cfg.managePositions ? { initialStop: stopLoss } : undefined,
    aiReason: `[${decision.engine} · ${action}] ${item.titleZh ?? item.title} · ${reason}`,
    aiDecision: {
      ...plan.entryDecision, confidence, plannedEntry: entryPrice, stopAtrMultiple: stopAtr, targetR,
      trace: {
        ...trace,
        scoring: [
          ...trace.scoring,
          `${consensus}。至少 2 人且同向 ≥ 55% 加 6 分，反向 ≥ ${cfg.smartMoneyMinConsensus}% 否决。`,
          `最终 ${adjustment} 分 ≥ ${minimum} 分。用户门槛 ${cfg.minConfidence}${adaptive ? '，' + profile.label + '档最低 ' + profile.minConfidence + '，取较高值' : '，固定模式'}。`,
        ],
        automatic: {
          minimum, orderType: plan.orderType, checks,
          signalMinimum: trace.trigger?.kind === '快讯' ? cfg.minImpact : undefined,
        },
      },
      planLabel: `${cfg.dynamicManagement ? '动态' : '固定'} · ${action}`,
      directionEvidence: [...plan.entryDecision.directionEvidence, note],
      invalidation: llm?.invalidation ?? `反向突破止损价 ${stopLoss}`,
      plannedLeverage: leverage, sizing: sizing.explanation,
    },
  });
  if (!result.ok) return skip(result.error ?? '模拟下单失败', true);
  at.markTraded(symbol);
  recordDecision({
    ...decision, action, side, size, leverage, riskUsd, stopAtr, targetR,
    prices: { entry: entryPrice, stop: stopLoss, target: takeProfit, partial: partialTpPrice },
  }, reason, 'EXEC');
}
