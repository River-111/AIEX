import type { CandleBar, OrderbookLevel } from '@/shared/binance/types';
import type { OrderSide } from '@/shared/paper-engine/paperStore';
import type { AutoTraderConfig, RiskProfile } from './autoTraderStore';
import type { goalStatus } from './tradingGoal';

// 模拟交易的授权边界。档位只收紧用户限额，风险系数作用于已扣除预留风险的可用预算。
export const ADAPTIVE_PROFILES = {
  LOW:    { label: '稳健', riskFactor: 0.5,  leverageCap: 8,  minConfidence: 82 },
  MEDIUM: { label: '均衡', riskFactor: 0.75, leverageCap: 15, minConfidence: 75 },
  HIGH:   { label: '进取', riskFactor: 1,    leverageCap: 50, minConfidence: 70 },
} as const;

export interface AdaptiveInput {
  config: Pick<AutoTraderConfig, 'riskProfile' | 'maxLeverage' | 'minConfidence'>;
  side: OrderSide;
  confidence: number;
  candles: CandleBar[];
  bids: OrderbookLevel[];
  asks: OrderbookLevel[];
  lastPrice: number;
  /** 14 期一分钟原始 ATR 占最新价格的百分比，0.3 代表 0.3%。 */
  rawAtrPct: number;
  macroWindow: boolean;
  lossStreak: number;
  remainingRatio: number;
}

export interface AdaptiveDecision {
  market: string;
  /** LOW 回踩挂单，MEDIUM 顺势市价，HIGH 突破追击，null 观望。 */
  tier: RiskProfile | null;
  riskFactor: number;
  leverageCap: number;
  /** 倍数作用于策略引擎的波段 ATR 基准。 */
  stopAtrMultiple: number;
  targetR: number;
  reason: string;
  checks?: string[];
  weights: { trend: number; book: number; signal: number };
}

function depth(levels: OrderbookLevel[]) {
  return levels.slice(0, 10).reduce((sum, level) =>
    Number.isFinite(level.price) && level.price > 0 && level.qty > 0 ? sum + level.qty : NaN, 0);
}

function mean(bars: CandleBar[]) {
  return bars.reduce((sum, bar) => sum + bar.close, 0) / bars.length;
}

const rangeWeights = { trend: 20, book: 35, signal: 45 };
const trendWeights = { trend: 45, book: 20, signal: 35 };
const volatileWeights = { trend: 30, book: 10, signal: 60 };

// The preview and the evaluator share the same ceilings. The evaluator can
// tighten these further once the contract and its volatility are known.
export function confidenceThreshold(config: Pick<AutoTraderConfig, 'riskProfile' | 'minConfidence'>) {
  return Math.max(ADAPTIVE_PROFILES[config.riskProfile].minConfidence, config.minConfidence);
}

function adaptiveLimits(
  config: AdaptiveInput['config'],
  { remainingRatio, lossStreak, macroWindow, rawAtrPct }: Pick<AdaptiveInput, 'remainingRatio' | 'lossStreak' | 'macroWindow' | 'rawAtrPct'>,
) {
  const pause = remainingRatio <= 0.1 ? '日内可用风险额度不超过 10%，暂停新开仓'
    : lossStreak >= 3 ? '连续亏损达到 3 笔，暂停新开仓'
    : rawAtrPct >= 1 ? '一分钟 ATR 达到价格的 1%，等待波动回落' : '';
  const cautions: string[] = [];
  if (macroWindow) cautions.push('重大数据窗口');
  if (rawAtrPct >= 0.35) cautions.push('波动放大');
  if (lossStreak >= 2) cautions.push('连续亏损');
  if (remainingRatio <= 0.25) cautions.push('日内可用风险额度偏低');
  const profile = ADAPTIVE_PROFILES[config.riskProfile];
  return {
    pause,
    caution: cautions.length ? cautions.join('、') + '，减额等待回踩' : '',
    minConfidence: confidenceThreshold(config),
    riskFactor: pause ? 0 : cautions.length ? 0.25 : profile.riskFactor,
    leverageCap: Math.min(Math.floor(config.maxLeverage), cautions.length ? 4 : profile.leverageCap),
  };
}

export function entryBudget(budget: number, factor: number) {
  return Math.floor(budget * factor * 100 + 1e-9) / 100;
}

export function entryPreview(config: AutoTraderConfig, status: ReturnType<typeof goalStatus>, macroWindow: boolean) {
  const profile = ADAPTIVE_PROFILES[config.riskProfile];
  const limits = config.dynamicManagement ? adaptiveLimits(config, {
    remainingRatio: status.remaining / status.cap, lossStreak: status.lossStreak, macroWindow, rawAtrPct: 0,
  }) : {
    pause: '', caution: '', minConfidence: config.minConfidence,
    leverageCap: Math.min(Math.floor(config.maxLeverage), profile.leverageCap),
    riskFactor: config.riskProfile === 'LOW' ? 0.75 : 1,
  };
  const note = status.reason || (!Number.isFinite(status.reserved) ? 'AI 持仓或挂单缺少止损，暂停开仓'
    : !status.budget ? '风险额度已占用，等待释放' : limits.pause || limits.caution);
  return { ...limits, note, budget: entryBudget(status.budget, limits.riskFactor) };
}

export type EntryPreview = ReturnType<typeof entryPreview>;

function wait(reason: string, market = '数据不足', weights = rangeWeights): AdaptiveDecision {
  return { market, weights, reason, tier: null, riskFactor: 0, leverageCap: 0, stopAtrMultiple: 0, targetR: 0 };
}

/** 仅处理新的模拟开仓。上游先执行硬风控与巨鲸否决，此处不能修改配置或增加原预算。 */
export function decideAdaptive(input: AdaptiveInput): AdaptiveDecision {
  const { config, side, confidence, lastPrice, rawAtrPct, lossStreak, remainingRatio } = input;
  const profile = ADAPTIVE_PROFILES[config.riskProfile];
  const bid = depth(input.bids);
  const ask = depth(input.asks);
  const atr = lastPrice * rawAtrPct / 100;
  // 最新一根尚未收盘，突破必须由前一根收盘确认，且当前价格仍位于原区间外。
  const bars = input.candles.slice(-20, -1);
  if (bars.length !== 19 || bars.some(c => !(c.low > 0 && c.low <= c.close && c.close <= c.high && Number.isFinite(c.high))) ||
      !(bid > 0 && ask > 0 && Number.isFinite(bid + ask) && input.asks[0].price > input.bids[0].price) ||
      !(lastPrice > 0 && atr > 0 && Number.isFinite(atr))) {
    return wait('分钟线、盘口或波动数据不完整，等待新行情');
  }
  if (!profile || ![confidence, config.minConfidence, config.maxLeverage, remainingRatio].every(Number.isFinite) ||
      !Number.isInteger(lossStreak) || lossStreak < 0 || config.maxLeverage < 2 ||
      confidence < 0 || confidence > 100 || (side !== 'LONG' && side !== 'SHORT')) {
    return wait('风险参数或信号无效，暂停开仓');
  }

  const dir = side === 'LONG' ? 1 : -1;
  const support = 100 * (side === 'LONG' ? bid : ask) / (bid + ask);
  const slow = mean(bars);
  const slope = (mean(bars.slice(-5)) - slow) / atr;
  const aligned = dir * slope >= 0.6 && dir * (lastPrice - slow) > 0;
  const prior = bars.slice(0, -1);
  const edge = side === 'LONG' ? Math.max(...prior.map(c => c.high)) : Math.min(...prior.map(c => c.low));
  const breakout = aligned && dir * (bars[bars.length - 1].close - edge) > 0 && dir * (lastPrice - edge) > 0;
  const volatile = rawAtrPct >= 0.35;
  const market = volatile ? '高波动' : breakout ? (dir > 0 ? '向上突破' : '向下突破')
    : Math.abs(slope) < 0.6 ? '区间震荡' : slope > 0 ? '上升趋势' : '下降趋势';

  // 权重只随行情变化。重大数据窗口和风险收紧不能让原本应观望的信号通过。
  const weights = volatile ? volatileWeights : Math.abs(slope) >= 0.6 ? trendWeights : rangeWeights;
  const trend = Math.max(0, Math.min(100, 50 + dir * slope * 25));
  const score = (trend * weights.trend + support * weights.book + confidence * weights.signal) / 100;
  const hold = (reason: string) => wait(reason, market, weights);
  const limits = adaptiveLimits(config, input);
  if (limits.pause) return hold(limits.pause);
  if ((input.asks[0].price - input.bids[0].price) / lastPrice >= 0.001) return hold('盘口价差过大，等待流动性恢复');
  const { minConfidence } = limits;
  if (confidence < minConfidence) return hold(`置信度 ${confidence} 分未达到 ${minConfidence} 分的开仓门槛`);
  if (dir * slope <= -0.6) return hold('短线趋势与信号方向相反，等待方向一致');
  if (support < 35) return hold('盘口明显反向，暂不入场');
  const minScore = { LOW: 65, MEDIUM: 59, HIGH: 55 }[config.riskProfile];
  if (score < minScore) return hold(`趋势和盘口支持不足，综合评分 ${Math.floor(score)} 低于 ${minScore}`);

  const reduce = !!limits.caution;
  const canFollow = !reduce && config.riskProfile !== 'LOW' && aligned && support >= 45 && score >= 65;
  const chase = canFollow && config.riskProfile === 'HIGH' && breakout && support >= 55 && score >= 75;
  const tier = chase ? 'HIGH' : canFollow ? 'MEDIUM' : 'LOW';
  const reason = reduce ? limits.caution
    : chase ? '收盘突破区间，盘口同向，允许突破追击'
    : canFollow ? '价格和短线均线方向一致，采用顺势市价'
    : config.riskProfile === 'LOW' ? '稳健模式仅限价入场，等待回踩'
    : '顺势市价条件未满足，降低预算并等待回踩';

  return {
    market, tier, weights, reason,
    checks: [
      `${market} · 综合分 ${score.toFixed(2)} ≥ ${minScore}。趋势 ${trend.toFixed(2)} × ${weights.trend}% + 同向盘口 ${support.toFixed(2)} × ${weights.book}% + 置信度 ${confidence} × ${weights.signal}%。`,
      `趋势分 = 50 + 同向斜率 ${(dir * slope).toFixed(3)} × 25，限制在 0–100。斜率按已收盘 5 根与 19 根均价差除以 ATR 计算，空单反向。`,
      `顺势市价要求均线与价格同向（${aligned ? '满足' : '未满足'}）、同向盘口 ≥ 45%、综合分 ≥ 65，且未触发减额或稳健限制。`,
      ...(config.riskProfile === 'HIGH' ? [`追击另需收盘与现价确认突破（${breakout ? '满足' : '未满足'}）、同向盘口 ≥ 55%、综合分 ≥ 75。`] : []),
      `1 分钟 ATR ${rawAtrPct.toFixed(4)}% · 买卖价差 ${((input.asks[0].price - input.bids[0].price) / lastPrice * 100).toFixed(4)}% · 连亏 ${lossStreak} 笔 · 风险剩余 ${(remainingRatio * 100).toFixed(1)}%`,
    ],
    riskFactor: Math.min(limits.riskFactor, ADAPTIVE_PROFILES[tier].riskFactor),
    leverageCap: Math.min(limits.leverageCap, ADAPTIVE_PROFILES[tier].leverageCap),
    stopAtrMultiple: reduce ? 1.7 : chase ? 1.1 : canFollow ? 1.35 : 1.25,
    targetR: reduce ? 1.6 : chase ? 2.4 : canFollow ? 2.2 : 1.8,
  };
}
