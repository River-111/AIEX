import type { CashMarket } from './cashMarket';
import type { AiPermissions, AiRiskGuardrails, StrategyDeployment } from '../ai-pro/types';
import { currentDayPnl, utcDay } from '../ai-pro/paperSignal';
import type { PlaceOrderInput, TradeRecord } from './paperStore';

interface RiskContext {
  guardrails: AiRiskGuardrails;
  permissions: AiPermissions;
  killSwitchActive: boolean;
  deployments: StrategyDeployment[];
}

// The application supplies live settings and quotes without making the matching
// engine depend on the strategy runner or on a particular market data feed.
interface AccountPolicy {
  read: () => RiskContext;
  quote: (symbol: string) => number | undefined;
  onReject: (symbol: string, reason: string) => void;
  onReset: () => void;
}

let policy: AccountPolicy | undefined;
export function connectAccountPolicy(next: AccountPolicy) {
  policy = next;
}

export function accountLimits() {
  return policy?.read().guardrails;
}

export function analysisAllowed() {
  return policy?.read().permissions.allowMarketAnalysis ?? true;
}

export function accountReset() {
  policy?.onReset();
}

export type DailySettlement = { day: string; net: number };
export function dailyNet(settlement: DailySettlement, now = Date.now()) {
  return settlement.day === utcDay(now) ? settlement.net : 0;
}

export function recordNet(current: DailySettlement, pnl: number, time: number): DailySettlement {
  const day = utcDay(time);
  if (day < current.day) return current;
  return { day, net: +(dailyNet(current, time) + pnl).toFixed(8) };
}

export function restoreNet(trades: TradeRecord[]): DailySettlement {
  const day = utcDay();
  const net = trades.reduce((sum, entry) =>
    entry.realizedPnl && Number.isFinite(entry.timestamp) && utcDay(entry.timestamp) === day
      ? sum + entry.realizedPnl : sum, 0);
  return { day, net: +net.toFixed(8) };
}

function commonLimit(ctx: RiskContext, settlement: DailySettlement, notional: number, unit = 'USDT') {
  const { maxSingleOrderUsd, maxDailyLossUsd } = ctx.guardrails;
  if (dailyNet(settlement) <= -maxDailyLossUsd) return '今日已达账户亏损上限，暂停新增交易';
  if (notional > maxSingleOrderUsd + 1e-8) return `单笔名义金额超过账户上限 ${maxSingleOrderUsd} ${unit}`;
}

export function checkCashBuy(market: CashMarket, symbol: string, amount: number, settlement: DailySettlement) {
  if (!policy) return;
  const ctx = policy.read();
  const stocks = market === 'stock';
  const enabled = stocks ? ctx.permissions.allowStockTrading : ctx.permissions.allowSpotTrading;
  const error = enabled
    ? commonLimit(ctx, settlement, amount, stocks ? 'USD' : 'USDT')
    : stocks ? '账户风控已关闭股票买入' : '账户风控已关闭现货买入';
  if (error) policy.onReject(symbol, error);
  return error;
}

function checkFutures(ctx: RiskContext, input: PlaceOrderInput, settlement: DailySettlement) {
  const { source, symbol, leverage, executionPrice, size, deploymentId, subAccountId } = input;
  const { permissions, guardrails, deployments } = ctx;
  if (!permissions.allowFuturesTrading || !permissions.futuresConfirmed) return '账户风控已关闭合约开仓';
  if (source === 'AI_AGENT') {
    if (ctx.killSwitchActive) return '账户风控已熔断，无法提交 AI 委托';
    if (!guardrails.symbolWhitelist.includes(symbol)) return `${symbol} 不在 AI 交易白名单内`;
  }
  if (leverage > guardrails.maxLeverage) return `杠杆超过账户上限 ${guardrails.maxLeverage}x`;
  const amount = size * executionPrice;
  const error = commonLimit(ctx, settlement, amount);
  if (error) return error;
  if (deploymentId) {
    const dep = deployments.find(d => d.id === deploymentId);
    if (source !== 'AI_AGENT' || !dep?.paperRule || dep.mode !== 'PAPER' || dep.status !== 'RUNNING'
        || dep.symbol !== symbol || !subAccountId || dep.subAccountId !== subAccountId
        || (dep.authorizedUntil ?? 0) <= Date.now()) return '策略授权或绑定账户无效';
    if (amount > dep.budgetUsd + 1e-8 || leverage > dep.maxLeverage ||
        currentDayPnl(dep) <= -dep.maxDailyLossUsd) return '超出策略授权限额';
  }
  const reference = input.referencePrice ?? policy?.quote(symbol);
  if (!reference || reference <= 0 || !Number.isFinite(reference)) return '暂无有效行情，无法核对价格偏离';
  if (Math.abs(executionPrice / reference - 1) * 100 > guardrails.maxPriceDeviationPct + 1e-8) {
    return `委托价偏离最新价超过 ${guardrails.maxPriceDeviationPct}%`;
  }
}

export function checkEntry(input: PlaceOrderInput, settlement: DailySettlement) {
  if (!policy) return;
  const error = checkFutures(policy.read(), input, settlement);
  if (error) policy.onReject(input.symbol, error);
  return error;
}
