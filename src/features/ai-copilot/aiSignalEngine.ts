import type { CandleBar, OrderbookLevel, SymbolCode } from '@/shared/binance/types';
import type { DeepSeekDecision } from '@/shared/llm/deepseekStore';
import type { NewsItem } from '@/shared/news-feed/newsStore';
import type { OrderSide, OrderType, Position } from '@/shared/paper-engine/paperStore';

export type PlanActionType = 'OPEN_ORDER' | 'CLOSE_POSITION';

export interface AiStrategyPlan {
  id: string;
  label: string; // 短标签：稳健 / 均衡 / 激进 或 紧急避险 / 锁仓对冲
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

/**
 * 基于近 14 根实时 1m K 线计算真实 ATR，并换算为适合 15m~1h 事件波段的防插针波动基准（0.65% ~ 2.2%）
 */
function calcAtrSwingRatio(candles: CandleBar[], lastPrice: number): number {
  if (!Number.isFinite(lastPrice) || lastPrice <= 0) return 0.0085;
  const slice = candles.slice(-15);
  if (slice.length < 4) return 0.0085;

  let trSum = 0;
  let count = 0;
  for (let i = 1; i < slice.length; i++) {
    const cur = slice[i];
    const prevClose = slice[i - 1].close;
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prevClose),
      Math.abs(cur.low - prevClose)
    );
    if (Number.isFinite(tr) && tr > 0) {
      trSum += tr;
      count += 1;
    }
  }
  if (count === 0) return 0.0085;

  const atr1m = trSum / count;
  // 1m ATR 放大约 4.2 倍近似 15m~20m 噪音波幅，限制在 [0.65%, 2.2%] 防止过窄被扫或过宽失真
  const swingRatio = (atr1m / lastPrice) * 4.2;
  return Math.min(0.022, Math.max(0.0065, swingRatio));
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
}): { size: number; leverage: number; actualRiskUsd: number } {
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
  const leverage = Math.max(2, Math.min(maxLeverage, safeLevByStop, tier.cap, rawTierLev));

  const rawSize = stopDist > 0 ? riskUsd / stopDist : 0;
  // 同时受可用保证金 30% 单笔上限保护，避免小余额账户超额
  const maxNotional = Math.max(0, availableBalance * 0.3 * leverage);
  const cappedSize = entryPrice > 0 ? Math.min(rawSize, maxNotional / entryPrice) : rawSize;
  const size = +Math.max(0, cappedSize).toFixed(SIZE_DECIMALS[symbol]);
  const actualRiskUsd = +(size * stopDist).toFixed(1);

  return { size, leverage, actualRiskUsd };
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
  /** 是否挂载第一阶段分批落袋 50% + 保本止损，默认 true */
  enablePartialTp?: boolean;
  /** 触发反向持仓危机救援的最低冲击度，默认 8.8（避免普通反向消息打断持仓） */
  rescueMinImpact?: number;
  /** 可选：来自 DeepSeek 大模型的真实语义研判结果（传入后覆盖方向、置信度与推理理由） */
  llmDecision?: DeepSeekDecision | null;
}): AiStrategySuite {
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

  const decimals = symbol === 'BTCUSDT' ? 1 : symbol === 'ETHUSDT' ? 2 : 3;
  const round = (v: number) => +v.toFixed(decimals);

  // 1. 计算盘面微观动量、10 档盘口买卖压与实时 ATR 波段噪音基准
  const recent = candles.slice(-20);
  const shortSlice = recent.slice(-5);
  const avg20 =
    recent.length > 0 ? recent.reduce((s, c) => s + c.close, 0) / recent.length : lastPrice;
  const avg5 =
    shortSlice.length > 0
      ? shortSlice.reduce((s, c) => s + c.close, 0) / shortSlice.length
      : lastPrice;

  const bidVol = bids.reduce((s, b) => s + b.qty, 0);
  const askVol = asks.reduce((s, a) => s + a.qty, 0);
  const imbalance = bidVol + askVol > 0 ? (bidVol - askVol) / (bidVol + askVol) : 0;
  const imbalancePct = Math.round((bidVol / Math.max(bidVol + askVol, 0.0001)) * 100);
  const techMomentum = avg20 > 0 ? ((avg5 - avg20) / avg20) * 1000 : 0;

  const atrSwingRatio = calcAtrSwingRatio(candles, lastPrice);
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
  const ruleConfidence = Math.max(
    66,
    Math.min(95, Math.round(baseConf + Math.min(12, Math.abs(composite) * 3.5)))
  );
  const confidence = llmDecision ? llmDecision.confidence : ruleConfidence;
  const poweredBy: 'DEEPSEEK' | 'RULE_ENGINE' = llmDecision ? 'DEEPSEEK' : 'RULE_ENGINE';
  const llmHoldAdvice = llmDecision?.action === 'HOLD' ? llmDecision.headline : undefined;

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
      riskLevel: 'HIGH',
      confidence,
      aiSuggestedLeverage: llmDecision?.suggestedLeverage,
    });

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
          size: oppositePos.size,
          leverage: oppositePos.leverage,
          takeProfit: hedgeTp,
          partialTpPrice: hedgePartial,
          stopLoss: hedgeSl,
          stopLossPct: +(atrSwingRatio * 125).toFixed(2),
          summary: `保留原仓位不割肉，同时开出等量 ${oppositePos.size} ${
            dominantSide === 'LONG' ? '多单' : '空单'
          } 锁定当前净值波动，等待事件明朗后解套。`,
          reasons: [
            '避免在情绪极值点直接割在地板价',
            `按当前 ATR 防插针基准 (${atrSwingPct}%) 设置保护线`,
          ],
          invalidation: '消息证伪或波动率回落至均值以下时，应先平掉对冲单。',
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
          invalidation: `价格反向突破 ATR 防线 ${hedgeSl} 即刻证伪离场。`,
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
    riskMult: number;
    desc: string;
  }): AiStrategyPlan => {
    const slRatio = atrSwingRatio * opts.slAtrMult;
    const slDist = opts.entry * slRatio;
    const stopLoss = round(opts.entry - dir * slDist);
    const partialTpPrice = enablePartialTp ? round(opts.entry + dir * slDist * 1.0) : undefined;
    const takeProfit = round(opts.entry + dir * slDist * opts.tpRR);

    const sizing = sizeByRisk({
      symbol,
      entryPrice: opts.entry,
      stopLoss,
      riskUsd: riskPerTradeUsd * opts.riskMult,
      maxLeverage,
      availableBalance,
      riskLevel: opts.riskLevel,
      confidence,
      aiSuggestedLeverage: llmDecision?.suggestedLeverage,
    });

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
      invalidation:
        llmDecision?.invalidation ??
        `价格反向突破 ATR 防线 ${stopLoss} 即证伪离场，单笔最大亏损锁定约 ${sizing.actualRiskUsd} USDT。`,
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
        riskMult: 1.0,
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
        riskMult: 0.75,
        desc: `回踩 ${limitEntry} 埋伏限价${isLong ? '多单' : '空单'}`,
      }),
      buildPlan({
        id: 'plan-aggressive',
        label: '⚡ 激进追击',
        riskLevel: 'HIGH',
        orderType: 'MARKET',
        entry: lastPrice,
        slAtrMult: 1.05,
        tpRR: 2.0,
        riskMult: 1.35,
        desc: `市价顺势加大风险预算追${isLong ? '多' : '空'}`,
      }),
    ],
  };
}
