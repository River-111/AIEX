import { priceDigits, sizeDigits } from '@/shared/binance/contracts';
import type { CandleBar, OrderbookLevel, SymbolCode } from '@/shared/binance/types';
import type { DeepSeekDecision } from '@/shared/llm/deepseekStore';
import type { NewsItem } from '@/shared/news-feed/newsStore';
import { TAKER_FEE_RATE } from '@/shared/paper-engine/paperStore';
import { modelScore, triggerEvidence } from './entryTrace';
import type { EntryTrace, AiEntryDecision, OrderSide, OrderType, Position } from '@/shared/paper-engine/paperStore';

export type PlanActionType = 'OPEN_ORDER' | 'CLOSE_POSITION';

export interface AiStrategyPlan {
  id: string;
  label: string; // 短标签：稳健 / 均衡 / 进取 或 紧急避险 / 锁仓对冲
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  actionType: PlanActionType;
  targetPositionId?: string;
  side: OrderSide;
  orderType: OrderType;
  entryPrice: number;
  size: number;
  leverage: number;
  takeProfit?: number;
  /** 第一阶段分批落袋价（触及后自动平 50% 并移动剩余止损至保本价） */
  partialTpPrice?: number;
  stopLoss?: number;
  /** 以损定仓核算出的单笔最大理论止损额 (USDT) */
  riskUsd?: number;
  /** 动态止损空间占入场价百分比 (%) */
  stopLossPct?: number;
  summary: string;
  reasons: string[];
  invalidation: string;
  entryDecision?: AiEntryDecision & { trace: EntryTrace };
}

export interface AiStrategySuite {
  id: string;
  symbol: SymbolCode;
  mode: 'CRISIS_RESCUE' | 'OPPORTUNITY';
  dominantSide: OrderSide;
  confidence: number;
  /** 当前测算出的波段防插针波动率基准 (%) */
  atrSwingPct: number;
  /** 标识本轮决策由 DeepSeek 大模型还是本地规则引擎产出 */
  poweredBy: 'DEEPSEEK' | 'RULE_ENGINE';
  /** 若 DeepSeek 建议观望 (HOLD)，在此给出明确克制提示 */
  llmHoldAdvice?: string;
  llmLatencyMs?: number;
  headline: string;
  newsUsed: NewsItem | null;
  plans: AiStrategyPlan[];
  generatedAt: number;
}

const SIZE_DECIMALS: Record<SymbolCode, number> = {
  BTCUSDT: 3,
  ETHUSDT: 3,
  SOLUSDT: 2,
};

// 按吃单费率预留双边手续费，限价成交也沿用这个保守估算。
function stopRiskPerUnit(entry: number, stop: number) {
  return Math.abs(entry - stop) + (entry + stop) * TAKER_FEE_RATE;
}

export function cappedOrderSize(symbol: SymbolCode, requested: number, entry: number, stop: number | undefined, budget: number) {
  if (!stop || !(entry > 0 && stop > 0 && entry !== stop && budget > 0)) return 0;
  const stepScale = 10 ** (sizeDigits(symbol) ?? SIZE_DECIMALS[symbol] ?? 3);
  const maxSize = (budget - 0.0001) / stopRiskPerUnit(entry, stop); // 两笔手续费各保留四位小数
  const size = Math.floor(Math.min(requested, maxSize) * stepScale) / stepScale;
  return Number.isFinite(size) && size > 0 ? size : 0;
}

/** Raw ATR14 drives the volatility regime. The wider swing reference sizes stops. */
export function measureAtr(candles: CandleBar[], lastPrice: number) {
  if (!(lastPrice > 0) || !Number.isFinite(lastPrice) || candles.length < 15) return null;
  const bars = candles.slice(-15);
  let sum = 0;
  for (let i = 1; i < bars.length; i++) {
    const { high, low } = bars[i];
    const prev = bars[i - 1].close;
    if (!(low > 0 && high >= low && prev > 0)) return null;
    sum += Math.max(high - low, Math.abs(high - prev), Math.abs(low - prev));
  }
  const rawAtrPct = sum / 14 / lastPrice * 100;
  if (!Number.isFinite(rawAtrPct) || rawAtrPct <= 0) return null;
  const atrSwingPct = Math.min(2.2, Math.max(0.65, rawAtrPct * 4.2));
  return { rawAtrPct, atrSwingPct };
}

/**
 * 以损定仓：给定单笔最大允许亏损额 (riskUsd) 与止损距离，反推精确仓位与动态分层安全杠杆
 * - 杠杆综合「止损波动率 + 信号置信度 + 风险档位 + DeepSeek 建议基准（若有）」动态生成
 * - 强平安全上限（至少保留 3 倍止损缓冲）与用户 maxLeverage 始终作为硬风控底线
 */
function sizeByRisk(params: {
  symbol: SymbolCode;
  entryPrice: number;
  stopLoss: number;
  riskUsd: number;
  maxLeverage: number;
  availableBalance: number;
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  confidence: number;
  aiSuggestedLeverage?: number;
  leverageCap?: number;
  maxNotionalUsd?: number;
}) {
  const {
    symbol,
    entryPrice,
    stopLoss,
    riskUsd,
    maxLeverage,
    availableBalance,
    riskLevel,
    confidence,
    aiSuggestedLeverage,
  } = params;
  const stopDist = Math.abs(entryPrice - stopLoss);
  const stopRatio = entryPrice > 0 ? stopDist / entryPrice : 0.01;

  // 1. 硬风控强平安全上限：确保强平距离远大于止损距离（至少保留 3 倍止损缓冲）
  const safeLevByStop = Math.max(2, Math.floor(0.32 / Math.max(stopRatio, 0.005)));

  // 2. 波动率 × 置信度动态基准（无 AI 建议时使用；若 DeepSeek 返回了建议杠杆，则以其作为均衡档基准）
  const baseByVol = 0.115 / Math.max(stopRatio, 0.006);
  const clampedConf = Math.max(60, Math.min(95, confidence));
  const confFactor = 0.75 + ((clampedConf - 60) / 35) * 0.4; // 0.75 ~ 1.15
  const baseLev =
    aiSuggestedLeverage !== undefined
      ? aiSuggestedLeverage
      : Math.max(3, Math.round(baseByVol * confFactor));

  // 3. 按三档风险梯度拉开杠杆倍数，避免全部顶格撞在同一上限
  const tierConfig: Record<'LOW' | 'MEDIUM' | 'HIGH', { mult: number; cap: number; floor: number }> =
    {
      LOW: { mult: 0.55, cap: 8, floor: 2 },
      MEDIUM: { mult: 1.0, cap: 15, floor: 3 },
      HIGH: { mult: 1.4, cap: maxLeverage, floor: 4 },
    };
  const tier = tierConfig[riskLevel];
  const rawTierLev = Math.max(tier.floor, Math.round(baseLev * tier.mult));
  const tierCap = Math.min(tier.cap, params.leverageCap ?? Infinity);
  const leverage = Math.floor(Math.min(maxLeverage, safeLevByStop, tierCap, rawTierLev));

  const rawSize = stopDist > 0 ? riskUsd / stopRiskPerUnit(entryPrice, stopLoss) : 0;
  // 同时受可用保证金 30% 单笔上限保护，避免小余额账户超额
  const maxNotional = Math.min(params.maxNotionalUsd ?? Infinity, Math.max(0, availableBalance * 0.3 * leverage));
  const cappedSize = entryPrice > 0 ? Math.min(rawSize, maxNotional / entryPrice) : rawSize;
  const size = cappedOrderSize(symbol, cappedSize, entryPrice, stopLoss, riskUsd);
  const actualRiskUsd = +(size * stopRiskPerUnit(entryPrice, stopLoss)).toFixed(1);

  const explanation: AiEntryDecision['sizing'] = {
    method: 'risk',
    riskBudgetUsd: riskUsd,
    marginCapped: cappedSize < rawSize,
    unitRisk: stopRiskPerUnit(entryPrice, stopLoss),
    notionalCap: maxNotional,
    accountCapped: maxNotional === params.maxNotionalUsd,
    baseLeverage: baseLev,
    baseFromModel: aiSuggestedLeverage !== undefined,
    tierLeverage: rawTierLev,
    tierCap,
    stopCap: safeLevByStop,
    userCap: maxLeverage,
  };
  return { size, leverage, actualRiskUsd, explanation };
}

/** Reprice protection and quantity together, using the actual limit or best bid/ask. */
export function priceEntry(params: Omit<Parameters<typeof sizeByRisk>[0], 'stopLoss'> & {
  side: OrderSide;
  atrSwingPct: number;
  stopAtrMultiple: number;
  targetR: number;
  enablePartialTp: boolean;
}) {
  const { symbol, entryPrice, side, atrSwingPct, stopAtrMultiple, targetR, enablePartialTp } = params;
  const decimals = priceDigits(symbol, entryPrice);
  const distance = entryPrice * atrSwingPct / 100 * stopAtrMultiple;
  const offset = (multiple: number) => +(entryPrice + (side === 'LONG' ? 1 : -1) * distance * multiple).toFixed(decimals);
  const stopLoss = offset(-1);
  const sizing = sizeByRisk({ ...params, stopLoss });
  return {
    stopLoss, takeProfit: offset(targetR), partialTpPrice: enablePartialTp ? offset(1) : undefined, sizing,
  };
}

/**
 * AI 多方案策略推演引擎（融合：左侧突发情报 + 币安实时 K 线 ATR/盘口 + 用户当前持仓 + 利润守护者风控）
 */
export function generateStrategySuite(params: {
  symbol: SymbolCode;
  lastPrice: number;
  candles: CandleBar[];
  bids: OrderbookLevel[];
  asks: OrderbookLevel[];
  activeNews: NewsItem | null;
  positions: Position[];
  /** 单笔最大允许亏损额 (USDT)，用于以损定仓，默认 300 */
  riskPerTradeUsd?: number;
  /** 杠杆上限，默认 20 */
  maxLeverage?: number;
  /** 可用余额，用于保证金安全上限核算，默认 100000 */
  availableBalance?: number;
  maxNotionalUsd?: number;
  /** 是否挂载第一阶段分批落袋 50% + 保本止损，默认 true */
  enablePartialTp?: boolean;
  /** 触发反向持仓危机救援的最低冲击度，默认 8.8（避免普通反向消息打断持仓） */
  rescueMinImpact?: number;
  /** 可选：来自 DeepSeek 大模型的真实语义研判结果（传入后覆盖方向、置信度与推理理由） */
  llmDecision?: DeepSeekDecision | null;
}): AiStrategySuite | null {
  const {
    symbol,
    lastPrice,
    candles,
    bids,
    asks,
    activeNews,
    positions,
    riskPerTradeUsd = 300,
    maxLeverage = 20,
    availableBalance = 100_000,
    enablePartialTp = true,
    rescueMinImpact = 8.8,
    llmDecision = null,
  } = params;

  const decimals = priceDigits(symbol, lastPrice);
  const round = (v: number) => +v.toFixed(decimals);

  // 1. 计算盘面微观动量、10 档盘口买卖压与实时 ATR 波段噪音基准
  const recent = candles.slice(-20);
  const shortSlice = recent.slice(-5);
  if (recent.length < 20 || !bids.length || !asks.length) return null;
  const avg20 = recent.reduce((s, c) => s + c.close, 0) / recent.length;
  const avg5 = shortSlice.reduce((s, c) => s + c.close, 0) / shortSlice.length;

  const bidVol = bids.slice(0, 10).reduce((s, b) => s + b.qty, 0);
  const askVol = asks.slice(0, 10).reduce((s, a) => s + a.qty, 0);
  if (!(bidVol > 0 && askVol > 0 && Number.isFinite(bidVol + askVol + avg5 + avg20))) return null;
  const imbalance = (bidVol - askVol) / (bidVol + askVol);
  const imbalancePct = Math.round(bidVol / (bidVol + askVol) * 100);
  const techMomentum = avg20 > 0 ? ((avg5 - avg20) / avg20) * 1000 : 0;

  const atr = measureAtr(candles, lastPrice);
  if (!atr) return null;
  const atrSwingRatio = atr.atrSwingPct / 100;
  const atrSwingPct = +(atrSwingRatio * 100).toFixed(2);

  // 2. 融入左侧情报情绪权重
  let newsBias = 0;
  if (activeNews && activeNews.sentiment !== 'NEUTRAL') {
    const weight = activeNews.impactScore >= 8 ? 3.5 : 1.4;
    newsBias = activeNews.sentiment === 'BULLISH' ? weight : -weight;
  }

  const composite = techMomentum + imbalance * 1.6 + newsBias;
  const ruleSide: OrderSide = composite >= 0 ? 'LONG' : 'SHORT';
  const dominantSide: OrderSide =
    llmDecision?.action === 'LONG' || llmDecision?.action === 'SHORT'
      ? llmDecision.action
      : ruleSide;

  const baseConf = activeNews && activeNews.impactScore >= 8 ? 82 : 70;
  const strength = Math.min(12, Math.abs(composite) * 3.5);
  const ruleConfidence = Math.max(
    66,
    Math.min(95, Math.round(baseConf + strength))
  );
  const confidence = llmDecision ? llmDecision.confidence : ruleConfidence;
  const poweredBy: 'DEEPSEEK' | 'RULE_ENGINE' = llmDecision ? 'DEEPSEEK' : 'RULE_ENGINE';
  const llmHoldAdvice = llmDecision?.action === 'HOLD' ? llmDecision.headline : undefined;

  const modelSide = llmDecision?.action === 'LONG' || llmDecision?.action === 'SHORT';
  const directionEvidence = modelSide
    ? [llmDecision.headline, ...llmDecision.reasons.slice(0, 3)]
    : [
        ...(activeNews ? [activeNews.titleZh ?? activeNews.title] : []),
        `方向分 ${composite.toFixed(4)}，${composite >= 0 ? '非负，判为做多' : '低于 0，判为做空'}。动量 ${techMomentum.toFixed(3)}、盘口 ${(imbalance * 1.6).toFixed(3)}、信号 ${newsBias}。`,
      ];
  const trace: EntryTrace = {
    engine: llmDecision?.model ?? '本地规则',
    evaluatedAt: llmDecision?.createdAt ?? Date.now(),
    trigger: activeNews ? triggerEvidence(activeNews) : undefined,
    direction: [
      ...(llmDecision?.marketEvidence ?? []),
      ...(llmDecision && !modelSide ? ['模型建议观望或平仓，备选方向由本地规则计算。'] : []),
      ...(!modelSide ? [
        `动量 = (5 根均价 ${avg5} − 20 根均价 ${avg20}) ÷ ${avg20} × 1000 ≈ ${techMomentum.toFixed(4)}（1 分钟 K 线）。`,
        `盘口 = (买量 ${+bidVol.toPrecision(10)} − 卖量 ${+askVol.toPrecision(10)}) ÷ 双边总量 × 1.6 ≈ ${(imbalance * 1.6).toFixed(4)}，取前十档。`,
        `信号 = ${newsBias}。冲击分 ≥ 8 取 3.5，否则取 1.4。偏多加分，偏空减分，中性或无信号记 0。`,
      ] : []),
    ],
    scoring: llmDecision ? [
      modelScore(llmDecision),
      ...(llmDecision.confidenceReason && llmDecision.rawConfidence !== null ? ['模型评分说明 · ' + llmDecision.confidenceReason] : []),
    ] : [
      `基础分 ${baseConf}（冲击分 ≥ 8 取 82，否则取 70）。`,
      `强度加分 = 方向分绝对值 × 3.5，最多加 12 分。本次加 ${+strength.toFixed(4)} 分。`,
      `将 ${baseConf} + ${+strength.toFixed(4)} 取整并限制在 66–95 分，得到 ${ruleConfidence} 分。计算使用未舍入值。`,
    ],
  };

  // 3. 持仓定力保护：仅当反向快讯冲击度 >= rescueMinImpact (默认 8.8) 或 DeepSeek 明确要求平仓时才触发危机救援
  const oppositePos =
    llmDecision?.action === 'CLOSE_POSITION'
      ? positions.find((p) => p.symbol === symbol)
      : positions.find((p) => p.symbol === symbol && p.side !== dominantSide);
  const isNuclearReverseNews = Boolean(
    llmDecision?.action === 'CLOSE_POSITION' ||
      (activeNews && activeNews.impactScore >= rescueMinImpact)
  );

  if (oppositePos && isNuclearReverseNews && (activeNews || llmDecision)) {
    const hedgeSlDist = lastPrice * atrSwingRatio * 1.25;
    const hedgeSl =
      dominantSide === 'LONG' ? round(lastPrice - hedgeSlDist) : round(lastPrice + hedgeSlDist);
    const hedgePartial = enablePartialTp
      ? dominantSide === 'LONG'
        ? round(lastPrice + hedgeSlDist)
        : round(lastPrice - hedgeSlDist)
      : undefined;
    const hedgeTp =
      dominantSide === 'LONG'
        ? round(lastPrice + hedgeSlDist * 2.1)
        : round(lastPrice - hedgeSlDist * 2.1);

    const revSizing = sizeByRisk({
      symbol,
      entryPrice: lastPrice,
      stopLoss: hedgeSl,
      riskUsd: riskPerTradeUsd,
      maxLeverage,
      availableBalance,
      maxNotionalUsd: params.maxNotionalUsd,
      riskLevel: 'HIGH',
      confidence,
      aiSuggestedLeverage: llmDecision?.suggestedLeverage,
    });
    const hedgeSize = cappedOrderSize(symbol, oppositePos.size, lastPrice, hedgeSl, riskPerTradeUsd);
    const hedgeInvalidation = '消息证伪或波动率回落至均值以下时，应先平掉对冲单。';
    const reverseInvalidation = `价格反向突破 ATR 防线 ${hedgeSl} 即刻证伪离场。`;
    const rescueEvidence = [
      ...(llmDecision?.action === 'CLOSE_POSITION' ? [llmDecision.headline] : []),
      ...(activeNews && activeNews.impactScore >= rescueMinImpact
        ? [`反向情报冲击度 ${activeNews.impactScore}/10，达到救援阈值 ${rescueMinImpact}/10。`]
        : []),
      ...directionEvidence,
    ];
    const rescueRisk = { trace, confidence, directionEvidence: rescueEvidence, plannedEntry: lastPrice, atrSwingPct, stopAtrMultiple: 1.25, targetR: 2.1 };

    return {
      id: `suite-${Date.now()}`,
      symbol,
      mode: 'CRISIS_RESCUE',
      dominantSide,
      confidence,
      atrSwingPct,
      poweredBy,
      llmLatencyMs: llmDecision?.latencyMs,
      headline: llmDecision
        ? `🧠 DeepSeek 风控救援：${llmDecision.headline}`
        : `⚠️ 核弹级持仓冲突：${activeNews?.impactScore ?? 9} 分${
            activeNews?.sentiment === 'BEARISH' ? '利空' : '利好'
          }与你的 ${oppositePos.side === 'LONG' ? '多单' : '空单'} 反向`,
      newsUsed: activeNews,
      generatedAt: Date.now(),
      plans: [
        {
          id: 'plan-rescue-close',
          label: '🛡️ 紧急避险平仓',
          riskLevel: 'LOW',
          actionType: 'CLOSE_POSITION',
          targetPositionId: oppositePos.id,
          side: dominantSide,
          orderType: 'MARKET',
          entryPrice: lastPrice,
          size: oppositePos.size,
          leverage: oppositePos.leverage,
          summary: `立即按当前市价全平你的 ${oppositePos.size} ${symbol.replace('USDT', '')} ${
            oppositePos.side === 'LONG' ? '多仓' : '空仓'
          }，优先保全本金，规避恐慌踩踏扩大亏损。`,
          reasons: llmDecision
            ? llmDecision.reasons
            : [
                `突发情报冲击度达 ${activeNews?.impactScore ?? 9}/10（超过定力阈值 ${rescueMinImpact}）`,
                `盘口买盘占比 ${imbalancePct}%，原持仓方向已失去短线护城河`,
              ],
          invalidation:
            llmDecision?.invalidation ??
            '若官方迅速辟谣且价格快速收回事件前起跌/起涨点，可再择机接回。',
        },
        {
          id: 'plan-rescue-hedge',
          label: '⚖️ 锁仓对冲',
          riskLevel: 'MEDIUM',
          actionType: 'OPEN_ORDER',
          side: dominantSide,
          orderType: 'MARKET',
          entryPrice: lastPrice,
          size: hedgeSize,
          leverage: oppositePos.leverage,
          takeProfit: hedgeTp,
          partialTpPrice: hedgePartial,
          stopLoss: hedgeSl,
          stopLossPct: +(atrSwingRatio * 125).toFixed(2),
          summary: `保留原仓位不割肉，同时开出 ${hedgeSize} ${
            dominantSide === 'LONG' ? '多单' : '空单'
          } 降低当前净值波动，等待事件明朗后解套。`,
          reasons: [
            '避免在情绪极值点直接割在地板价',
            `按当前 ATR 防插针基准 (${atrSwingPct}%) 设置保护线`,
          ],
          invalidation: hedgeInvalidation,
          entryDecision: {
            ...rescueRisk,
            planLabel: '锁仓对冲',
            invalidation: hedgeInvalidation,
            sizing: { method: 'hedge', matchedLeverage: oppositePos.leverage },
            plannedLeverage: oppositePos.leverage,
          },
        },
        {
          id: 'plan-rescue-reverse',
          label: '⚡ 顺势反手追击',
          riskLevel: 'HIGH',
          actionType: 'OPEN_ORDER',
          side: dominantSide,
          orderType: 'MARKET',
          entryPrice: lastPrice,
          size: revSizing.size,
          leverage: revSizing.leverage,
          takeProfit: hedgeTp,
          partialTpPrice: hedgePartial,
          stopLoss: hedgeSl,
          riskUsd: revSizing.actualRiskUsd,
          stopLossPct: +(atrSwingRatio * 125).toFixed(2),
          summary: `以损定仓（最大亏损 ≈ ${revSizing.actualRiskUsd} U），按 ${revSizing.leverage}x 顺势反手${
            dominantSide === 'LONG' ? '做多' : '做空'
          }，自带防插针止损与 1R 落袋保本。`,
          reasons: [
            `ATR 防插针止损放在 ${hedgeSl}（距现价 ${(atrSwingRatio * 125).toFixed(2)}%）`,
            enablePartialTp
              ? `触及 ${hedgePartial} 先落袋 50% 并自动移动剩余止损至保本价`
              : '严格控制单笔最大回撤在设定风控额内',
          ],
          invalidation: reverseInvalidation,
          entryDecision: {
            ...rescueRisk,
            planLabel: '顺势反手追击',
            invalidation: reverseInvalidation,
            sizing: revSizing.explanation,
            plannedLeverage: revSizing.leverage,
          },
        },
      ],
    };
  }

  // 4. 机会捕捉模式：全部采用「ATR 动态止损 + 以损定仓 + 1R 分批落袋 50% 移保本」
  const isLong = dominantSide === 'LONG';
  const dir = isLong ? 1 : -1;

  const buildPlan = (opts: {
    id: string;
    label: string;
    riskLevel: 'LOW' | 'MEDIUM' | 'HIGH';
    orderType: OrderType;
    entry: number;
    slAtrMult: number;
    tpRR: number;
    desc: string;
  }): AiStrategyPlan => {
    const slRatio = atrSwingRatio * opts.slAtrMult;
    const { stopLoss, takeProfit, partialTpPrice, sizing } = priceEntry({
      symbol,
      entryPrice: opts.entry,
      side: dominantSide,
      atrSwingPct: atrSwingRatio * 100,
      stopAtrMultiple: opts.slAtrMult,
      targetR: opts.tpRR,
      enablePartialTp,
      riskUsd: opts.riskLevel === 'LOW' ? riskPerTradeUsd * 0.75 : riskPerTradeUsd,
      maxLeverage,
      availableBalance,
      maxNotionalUsd: params.maxNotionalUsd,
      riskLevel: opts.riskLevel,
      confidence,
      aiSuggestedLeverage: llmDecision?.suggestedLeverage,
    });
    const invalidation = llmDecision?.invalidation
      ?? `价格反向突破 ATR 防线 ${stopLoss} 即证伪离场，单笔最大亏损锁定约 ${sizing.actualRiskUsd} USDT。`;

    const newsReason = activeNews
      ? `情报联动：${activeNews.tag}「${(activeNews.titleZh ?? activeNews.title).slice(0, 22)}...」(${
          activeNews.sentiment === 'BEARISH'
            ? '利空'
            : activeNews.sentiment === 'BULLISH'
              ? '利好'
              : '中性'
        } ${activeNews.impactScore})`
      : `盘口买盘占比 ${imbalancePct}%，短线资金偏向${isLong ? '多头' : '空头'}`;

    return {
      id: opts.id,
      label: opts.label,
      riskLevel: opts.riskLevel,
      actionType: 'OPEN_ORDER',
      side: dominantSide,
      orderType: opts.orderType,
      entryPrice: opts.entry,
      size: sizing.size,
      leverage: sizing.leverage,
      takeProfit,
      partialTpPrice,
      stopLoss,
      riskUsd: sizing.actualRiskUsd,
      stopLossPct: +(slRatio * 100).toFixed(2),
      summary: `${opts.desc} · 以损定仓 ${sizing.size} ${symbol.replace('USDT', '')} (${sizing.leverage}x，最大亏损 ≈ ${sizing.actualRiskUsd} U)。`,
      reasons: llmDecision
        ? [
            ...llmDecision.reasons.slice(0, 2),
            `🛡️ ATR 防插针止损 ${(slRatio * 100).toFixed(2)}%（${stopLoss}）${
              partialTpPrice ? `；1R 落袋价 ${partialTpPrice}` : ''
            }`,
          ]
        : [
            newsReason,
            `🛡️ ATR 波动止损 ${(slRatio * 100).toFixed(2)}%（${stopLoss}）防正常洗盘插针${
              partialTpPrice ? `；到达 ${partialTpPrice} 自动落袋 50% 并保本` : ''
            }`,
          ],
      invalidation,
      entryDecision: {
        trace,
        planLabel: opts.label,
        directionEvidence,
        confidence,
        plannedEntry: opts.entry,
        atrSwingPct,
        stopAtrMultiple: opts.slAtrMult,
        targetR: opts.tpRR,
        invalidation: llmDecision?.invalidation ?? `价格反向突破 ATR 防线 ${stopLoss} 即证伪离场。`,
        sizing: sizing.explanation,
        plannedLeverage: sizing.leverage,
      },
    };
  };

  const limitEntry = round(lastPrice - dir * lastPrice * Math.min(0.0045, atrSwingRatio * 0.45));

  return {
    id: `suite-${Date.now()}`,
    symbol,
    mode: 'OPPORTUNITY',
    dominantSide,
    confidence,
    atrSwingPct,
    poweredBy,
    llmHoldAdvice,
    llmLatencyMs: llmDecision?.latencyMs,
    headline: llmDecision
      ? llmDecision.headline
      : activeNews
        ? `情报 × 盘面共振：优先关注${isLong ? '做多' : '做空'}（ATR 波动基准 ${atrSwingPct}%）`
        : `${symbol} 动量偏向${isLong ? '多头' : '空头'}（ATR 波动基准 ${atrSwingPct}%）`,
    newsUsed: activeNews,
    generatedAt: Date.now(),
    plans: [
      buildPlan({
        id: 'plan-balanced',
        label: '⚖️ 均衡顺势',
        riskLevel: 'MEDIUM',
        orderType: 'MARKET',
        entry: lastPrice,
        slAtrMult: 1.35,
        tpRR: 2.2,
        desc: `市价${isLong ? '做多' : '做空'}`,
      }),
      buildPlan({
        id: 'plan-conservative',
        label: '🛡️ 稳健挂单',
        riskLevel: 'LOW',
        orderType: 'LIMIT',
        entry: limitEntry,
        slAtrMult: 1.25,
        tpRR: 2.4,
        desc: `回踩 ${limitEntry} 埋伏限价${isLong ? '多单' : '空单'}`,
      }),
      buildPlan({
        id: 'plan-aggressive',
        label: '⚡ 进取追击',
        riskLevel: 'HIGH',
        orderType: 'MARKET',
        entry: lastPrice,
        slAtrMult: 1.05,
        tpRR: 2.0,
        desc: `市价顺势追${isLong ? '多' : '空'}`,
      }),
    ],
  };
}
