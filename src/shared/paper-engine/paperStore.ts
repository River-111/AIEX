import {
  cashOrderError, cashQuoteValid, emptyCashWallet, settleCash,
  type CashMarket, type CashOrder, type CashWallet,
} from './cashMarket';
import type { AiSubAccount } from '../ai-pro/types';
import { accountReset, checkEntry, checkCashBuy, recordNet, restoreNet, type DailySettlement } from './accountRisk';
import { priceDigits, sizeDigits } from '../binance/contracts';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { SymbolCode } from '@/shared/binance/types';

export type OrderSide = 'LONG' | 'SHORT';
export type OrderType = 'MARKET' | 'LIMIT';
export type OrderSource = 'MANUAL' | 'AI_AGENT';
export type TransferDirection = 'MAIN_TO_AI' | 'AI_TO_MAIN';
export type SubTransfer = 'MAIN_TO_SUB' | 'SUB_TO_MAIN' | 'AI_TO_SUB' | 'SUB_TO_AI';
type Result = { ok: boolean; error?: string };

/** Captured at evaluation, before any limit fill. Never inferred from current settings. */
export interface EntryTrace {
  evaluatedAt: number;
  engine: string;
  trigger?: {
    kind: '快讯' | '技术指标' | '行情异动' | '经济日历';
    title: string;
    source: string;
    publishedAt: number;
    impact: number;
    details: string[];
  };
  direction: string[];
  scoring: string[];
  automatic?: {
    minimum: number;
    signalMinimum?: number;
    orderType: OrderType;
    checks: string[];
  };
}

/** User-facing explanation captured from the strategy that produced an opening order. */
export interface AiEntryDecision {
  trace?: EntryTrace;
  planLabel: string;
  directionEvidence: string[];
  confidence: number;
  plannedEntry: number;
  atrSwingPct: number;
  stopAtrMultiple: number;
  targetR: number;
  invalidation: string;
  sizing: { method: 'hedge'; matchedLeverage: number } | {
    method: 'risk';
    riskBudgetUsd: number;
    marginCapped: boolean;
    unitRisk?: number;
    notionalCap?: number;
    accountCapped?: boolean;
    baseLeverage: number;
    baseFromModel: boolean;
    tierLeverage: number;
    tierCap: number;
    stopCap: number;
    userCap: number;
  };
  plannedLeverage: number;
}

export interface AccountTransferRecord {
  id: string;
  direction: TransferDirection | SubTransfer;
  subAccountName?: string;
  amount: number;
  timestamp: number;
}

interface Management {
  initialStop: number;
  lastTrail?: { from: number; to: number; reason: string; time: number };
  reduced?: boolean;
  lastBar?: number;
  lastAction?: string;
  lastActionAt?: number;
}

export interface Position {
  pendingCloseReason?: string;
  management?: Management;
  id: string;
  symbol: SymbolCode;
  side: OrderSide;
  size: number; // 币种数量，如 0.5 BTC
  entryPrice: number;
  leverage: number;
  margin: number; // 占用保证金 (USDT)
  takeProfit?: number;
  stopLoss?: number;
  /** 第一阶段分批落袋价（触及后自动平 50% 并将剩余止损移至开仓成本价） */
  partialTpPrice?: number;
  /** 是否已完成分批落袋 50% */
  partialTpTaken?: boolean;
  /** 止损是否已移至保本价（含手续费/资金费率缓冲） */
  breakevenMoved?: boolean;
  /** 触发 1R 落袋保本时的详细数据快照 */
  breakevenInfo?: {
    triggeredAt: number;
    triggerPrice: number;
    closedSize: number;
    closeRatio: number;
    initialMargin: number;
    releasedMargin: number;
    realizedPnl: number;
    fee: number;
  };
  /** 开仓已支付手续费 (USDT)，用于平仓结算净盈亏 */
  openFee?: number;
  source: OrderSource;
  aiReason?: string;
  triggerTitle?: string;
  subAccountId?: string;
  deploymentId?: string;
  strategyName?: string;
  openedAt: number;
  /** 当前仓位及保护价开始生效的时间（开仓、加仓或移保本）。 */
  effectiveAt?: number;
}

export interface OpenOrder {
  management?: Pick<Management, 'initialStop'>;
  goalExpiresAt?: number;
  id: string;
  symbol: SymbolCode;
  side: OrderSide;
  type: 'LIMIT';
  price: number;
  size: number;
  leverage: number;
  takeProfit?: number;
  stopLoss?: number;
  partialTpPrice?: number;
  source: OrderSource;
  aiReason?: string;
  aiDecision?: AiEntryDecision;
  triggerTitle?: string;
  subAccountId?: string;
  deploymentId?: string;
  strategyName?: string;
  createdAt: number;
}

export interface TradeRecord {
  managementAction?: 'REDUCE' | 'EXIT';
  lastTrail?: Management['lastTrail'];
  id: string;
  symbol: SymbolCode;
  action:
    | 'OPEN_LONG'
    | 'OPEN_SHORT'
    | 'PARTIAL_CLOSE_LONG'
    | 'PARTIAL_CLOSE_SHORT'
    | 'CLOSE_LONG'
    | 'CLOSE_SHORT';
  price: number;
  size: number;
  realizedPnl?: number;
  riskWarning?: string;
  /** 本次成交产生的手续费 (USDT) */
  fee?: number;
  source: OrderSource;
  note?: string;
  timestamp: number;
  /** 可选扩展字段：用于节点流视图串联开仓与平仓链路（向后兼容旧数据） */
  positionId?: string;
  leverage?: number;
  takeProfit?: number;
  stopLoss?: number;
  partialTpPrice?: number;
  aiDecision?: AiEntryDecision;
  triggerTitle?: string;
  subAccountId?: string;
  deploymentId?: string;
  strategyName?: string;
}

export interface PlaceOrderInput {
  management?: Pick<Management, 'initialStop'>;
  goalExpiresAt?: number;
  symbol: SymbolCode;
  side: OrderSide;
  type: OrderType;
  size: number;
  leverage: number;
  executionPrice: number; // 市价单传入当前市场买一/卖一价，限价单传入委托价
  takeProfit?: number;
  stopLoss?: number;
  partialTpPrice?: number;
  source?: OrderSource;
  aiReason?: string;
  aiDecision?: AiEntryDecision;
  triggerTitle?: string;
  subAccountId?: string;
  deploymentId?: string;
  strategyName?: string;
  /** 同币种的决策快照最新价，或限价触发时的实际成交价。 */
  referencePrice?: number;
  /** 内部标记：限价挂单触价成交按 Maker 费率计费 */
  isMakerFill?: boolean;
}

export type { CashFill as SpotFill } from './cashMarket';

interface PaperTradingState {
  aiHalted: boolean;
  subAccounts: AiSubAccount[];
  dailySettlement: DailySettlement;
  transferSubFunds: (direction: SubTransfer, id: string, amount: number) => Result;
  setProtection: (id: string, prices: { takeProfit?: number; stopLoss?: number }, latest: number) => Result;
  spot: CashWallet;
  stock: CashWallet;
  tradeSpot: (order: CashOrder, quotedAt: number) => string | null;
  tradeStock: (order: CashOrder, quotedAt: number, receivedAt: number) => string | null;
  /** 主账户（资金账户）余额 (USDT)，不直接参与合约撮合，可划转至 AI 交易账户 */
  mainBalance: number;
  /** AI 交易账户可用保证金余额 (USDT)，所有手动与 AI 交易均使用该账户资金 */
  availableBalance: number;
  /** AI 交易账户累计净投入本金基准 (初始 100,000 + 净划入)，用于精确核算收益曲线 */
  aiCapitalBase: number;
  positions: Position[];
  openOrders: OpenOrder[];
  tradeHistory: TradeRecord[];
  transfers: AccountTransferRecord[];
  lastToast: { id: string; message: string; tone: 'emerald' | 'rose' | 'indigo' } | null;

  placeOrder: (input: PlaceOrderInput, filledAt?: number) => { ok: boolean; error?: string };
  partialCloseAndBreakeven: (positionId: string, markPrice: number, ratio?: number, triggeredAt?: number, manual?: boolean) => void;
  requestClose: (positionId: string, price: number | undefined, reason: string) => void;
  closePosition: (positionId: string, markPrice: number, reason?: string, filledAt?: number, managementAction?: 'EXIT') => void;
  managePosition: (id: string, decision: {
    action: 'TRAIL' | 'REDUCE' | 'EXIT'; price: number; stop?: number; bar: number; reason: string;
  }) => boolean;
  cancelOrder: (orderId: string) => void;
  transferFunds: (direction: TransferDirection, amount: number) => { ok: boolean; error?: string };
  onPriceTick: (symbol: SymbolCode, currentPrice: number, tradeTimeMs?: number) => void;
  resetDemoAccount: () => void;
  clearToast: () => void;
}

const INITIAL_MAIN_BALANCE = 500_000;
const INITIAL_BALANCE = 100_000;
export const TRADE_HISTORY_LIMIT = 1_000;
/** 币安 U 本位合约标准费率：吃单 (市价/止损) 0.05%，挂单 (限价) 0.02% */
export const TAKER_FEE_RATE = 0.0005;
export const MAKER_FEE_RATE = 0.0002;
/** 保本止损缓冲：0.12%（覆盖开平双边 0.10% 手续费 + 约 0.02% 资金费率/滑点预留） */
export const BREAKEVEN_BUFFER_RATE = 0.0012;

export function calcBreakevenStop(pos: Pick<Position, 'symbol' | 'side' | 'entryPrice'>) {
  const decimals = priceDigits(pos.symbol, pos.entryPrice);
  const direction = pos.side === 'LONG' ? 1 : -1;
  return +(pos.entryPrice * (1 + direction * BREAKEVEN_BUFFER_RATE)).toFixed(decimals);
}

export function calcOrderMargin(order: Pick<OpenOrder, 'price' | 'size' | 'leverage'>) {
  return (order.price * order.size) / order.leverage;
}

export function calcPositionMetrics(pos: Position, markPrice: number) {
  const effectivePrice = Number.isFinite(markPrice) && markPrice > 0 ? markPrice : pos.entryPrice;
  const direction = pos.side === 'LONG' ? 1 : -1;
  const unrealizedPnl = (effectivePrice - pos.entryPrice) * pos.size * direction;
  const roePercent = pos.margin > 0 ? (unrealizedPnl / pos.margin) * 100 : 0;
  // 简化维持保证金强平估算 (维持保证金率约 0.5%)
  const liqPrice =
    pos.side === 'LONG'
      ? Math.max(0, pos.entryPrice * (1 - 1 / pos.leverage + 0.005))
      : pos.entryPrice * (1 + 1 / pos.leverage - 0.005);

  return { unrealizedPnl, roePercent, liqPrice };
}

export function calcPositionSettlement(position: Position, exitPrice: number) {
  const { unrealizedPnl: grossPnl } = calcPositionMetrics(position, exitPrice);
  const closeFee = +(exitPrice * position.size * TAKER_FEE_RATE).toFixed(4);
  const openFee = position.openFee ?? 0;
  const netRealizedPnl = +(grossPnl - closeFee - openFee).toFixed(4);
  return { grossPnl, closeFee, openFee, netRealizedPnl };
}

function explainExcessLoss(pos: Position, history: TradeRecord[], net: number, price: number) {
  if (pos.source !== 'AI_AGENT' || net >= 0) return;
  const fills = history.filter(r => r.positionId === pos.id);
  const entries = fills.filter(r => r.action === 'OPEN_LONG' || r.action === 'OPEN_SHORT');
  const partials = fills.filter(r => r.action.startsWith('PARTIAL_CLOSE'));
  const total = pos.size + partials.reduce((sum, r) => sum + r.size, 0);
  if (!entries.length || Math.abs(entries.reduce((sum, r) => sum + r.size, 0) - total) > 1e-8) return;
  let budget = 0;
  for (const entry of entries) {
    const sizing = entry.aiDecision?.sizing;
    if (sizing?.method !== 'risk' || !(sizing.riskBudgetUsd > 0)) return;
    budget += sizing.riskBudgetUsd;
  }
  const loss = -net - partials.reduce((sum, r) => sum + (r.realizedPnl ?? 0), 0);
  if (loss - budget < 0.005) return;
  const stop = pos.stopLoss;
  const beyond = stop && (pos.side === 'LONG' ? stop - price : price - stop);
  const why = beyond && beyond > 0
    ? `止损 ${stop}，实际成交 ${price}，价差多亏 ${(beyond * pos.size).toFixed(2)} U（未计手续费）`
    : `实际平仓价 ${price}，请核对平仓方式、止损调整和手续费`;
  return `${pos.symbol} 超出预算 ${(loss - budget).toFixed(2)} U · 计划 ${budget.toFixed(2)} U，累计净亏 ${loss.toFixed(2)} U · ${why}`;
}

export function subAccountCash(state: Pick<PaperTradingState, 'subAccounts'>) {
  return state.subAccounts.reduce((total, account) => total + account.balanceUsd, 0);
}

// Free cash belongs to exactly one wallet. Margin is held on orders/positions
// and counted in equity there, never again on the wallet.
function cashChange(state: PaperTradingState, id: string | undefined, delta: number, realized = 0) {
  if (!id) return { availableBalance: +(state.availableBalance + delta).toFixed(8) };
  return {
    subAccounts: state.subAccounts.map(account => account.id !== id ? account : {
      ...account,
      balanceUsd: +(account.balanceUsd + delta).toFixed(8),
      realizedPnlUsd: +(account.realizedPnlUsd + realized).toFixed(4),
    }),
  };
}

function settlement(state: PaperTradingState, position: Position, cash: number, record: TradeRecord) {
  return {
    ...cashChange(state, position.subAccountId, cash, record.realizedPnl),
    dailySettlement: recordNet(state.dailySettlement, record.realizedPnl ?? 0, record.timestamp),
    tradeHistory: [record, ...state.tradeHistory].slice(0, TRADE_HISTORY_LIMIT),
  };
}

export function transferLabel(record: AccountTransferRecord) {
  const sub = record.subAccountName ?? '子账户';
  return {
    MAIN_TO_AI: '主账户 → AI 交易账户', AI_TO_MAIN: 'AI 交易账户 → 主账户',
    MAIN_TO_SUB: '主账户 → ' + sub, SUB_TO_MAIN: sub + ' → 主账户',
    AI_TO_SUB: 'AI 交易账户 → ' + sub, SUB_TO_AI: sub + ' → AI 交易账户',
  }[record.direction];
}

function moveFunds(
  state: PaperTradingState, set: (patch: Partial<PaperTradingState>) => void,
  direction: TransferDirection | SubTransfer, raw: number, subId?: string,
): Result {
  const amount = +Number(raw).toFixed(2);
  if (!Number.isFinite(amount) || amount <= 0) return { ok: false, error: '请输入大于 0 的划转金额' };
  const sub = state.subAccounts.find(a => a.id === subId);
  if (direction.includes('SUB') && !sub) return { ok: false, error: '子账户不存在' };
  const mainDelta = direction.startsWith('MAIN_') ? -amount : direction.endsWith('_MAIN') ? amount : 0;
  const subDelta = direction.startsWith('SUB_') ? -amount : direction.endsWith('_SUB') ? amount : 0;
  const available = state.availableBalance - mainDelta - subDelta;
  if (state.mainBalance + mainDelta < 0 || available < -1e-8 || (sub?.balanceUsd ?? 0) + subDelta < -1e-8) {
    return { ok: false, error: '转出账户可用余额不足' };
  }
  const record: AccountTransferRecord = {
    id: crypto.randomUUID?.() ?? 'transfer-' + Date.now() + '-' + Math.random(), timestamp: Date.now(), direction, amount, subAccountName: sub?.name,
  };
  set({
    mainBalance: +(state.mainBalance + mainDelta).toFixed(2),
    availableBalance: +Math.max(0, available).toFixed(8),
    aiCapitalBase: +(state.aiCapitalBase - mainDelta).toFixed(2),
    subAccounts: sub ? state.subAccounts.map(a => a.id === sub.id
      ? { ...a, balanceUsd: +Math.max(0, a.balanceUsd + subDelta).toFixed(8) } : a) : state.subAccounts,
    transfers: [record, ...state.transfers].slice(0, 30),
    lastToast: { id: record.id, message: transferLabel(record) + ' · ' + amount.toFixed(2) + ' USDT', tone: 'indigo' },
  });
  return { ok: true };
}

function tradeCash(
  state: PaperTradingState, set: (patch: Partial<PaperTradingState>) => void,
  market: CashMarket, order: CashOrder, quotedAt: number, receivedAt: number,
) {
  const now = Date.now();
  if (!cashQuoteValid(market, quotedAt, receivedAt, now)) {
    return market === 'stock' ? '股票报价已过期' : '现货报价已过期';
  }
  const invalid = cashOrderError(market, order);
  if (invalid) return invalid;
  const wallet = state[market];
  const { symbol, side, price, size } = order;
  const amount = +(size * price).toFixed(8);
  if (side === 'buy') {
    const rejected = checkCashBuy(market, symbol, amount, state.dailySettlement);
    if (rejected) return rejected;
    if (amount > wallet.cash) return market === 'stock' ? '股票可用余额不足' : '现货可用余额不足';
  } else if ((wallet.balances[symbol] ?? 0) < size) return '可卖数量不足';

  const next = settleCash(wallet, order, quotedAt, now);
  set({
    [market]: next,
    dailySettlement: recordNet(state.dailySettlement, next.fills[0].realizedPnl ?? 0, now),
  });
  return null;
}

export const usePaperStore = create<PaperTradingState>()(
  persist(
    (set, get) => ({
      mainBalance: INITIAL_MAIN_BALANCE,
      spot: emptyCashWallet(),
      stock: emptyCashWallet(),
      availableBalance: INITIAL_BALANCE,
      aiCapitalBase: INITIAL_BALANCE,
      positions: [],
      openOrders: [],
      tradeHistory: [],
      transfers: [],
      aiHalted: false,
      subAccounts: [],
      dailySettlement: restoreNet([]),
      lastToast: null,

      tradeSpot: (order, quotedAt) => tradeCash(get(), set, 'spot', order, quotedAt, quotedAt),
      tradeStock: (order, quotedAt, receivedAt) => tradeCash(get(), set, 'stock', order, quotedAt, receivedAt),

      placeOrder: (input, filledAt = Date.now()) => {
        const {
          symbol,
          side,
          type,
          size,
          leverage,
          executionPrice,
          takeProfit,
          stopLoss,
          partialTpPrice,
          source = 'MANUAL',
          aiReason,
          aiDecision,
          triggerTitle,
          subAccountId,
          deploymentId,
          strategyName,
          isMakerFill = false,
        } = input;

        if (source === 'AI_AGENT' && get().aiHalted) {
          return { ok: false, error: '账户风控已熔断，无法提交 AI 委托' };
        }
        if (![size, executionPrice, leverage, size * executionPrice].every(n => Number.isFinite(n) && n > 0) || !Number.isInteger(leverage)) {
          return { ok: false, error: '请输入有效的委托数量与价格' };
        }

        const management = input.management && source === 'AI_AGENT' && !deploymentId && stopLoss && stopLoss > 0
          && stopLoss === input.management.initialStop && (side === 'LONG' ? stopLoss < executionPrice : stopLoss > executionPrice)
          ? { initialStop: stopLoss } : undefined;
        const notional = size * executionPrice;
        const requiredMargin = notional / leverage;
        const openFee = type === 'LIMIT' ? 0 : +(notional * (isMakerFill ? MAKER_FEE_RATE : TAKER_FEE_RATE)).toFixed(4);
        const state = get();

        const sub = state.subAccounts.find(a => a.id === subAccountId);
        if (subAccountId !== undefined && !sub?.allowFutures) {
          return { ok: false, error: '子账户不存在或未授权合约交易' };
        }
        const error = checkEntry(input, state.dailySettlement);
        if (error) return { ok: false, error };
        if (requiredMargin + openFee > (sub?.balanceUsd ?? state.availableBalance)) {
          return { ok: false, error: '可用演示保证金不足' };
        }

        if (type === 'LIMIT') {
          const newOrder: OpenOrder = {
            id: `ord-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            symbol,
            side,
            type: 'LIMIT',
            price: executionPrice,
            size,
            leverage,
            takeProfit,
            stopLoss,
            partialTpPrice,
            source,
            aiReason,
            aiDecision,
            triggerTitle,
            subAccountId,
            deploymentId,
            strategyName,
            management,
            goalExpiresAt: input.goalExpiresAt,
            createdAt: Date.now(),
          };
          set({
            ...cashChange(state, subAccountId, -requiredMargin),
            openOrders: [newOrder, ...state.openOrders],
            lastToast: {
              id: newOrder.id,
              message: `${source === 'AI_AGENT' ? '🤖 AI 挂单' : '限价挂单已提交'} · ${symbol} ${side === 'LONG' ? '开多' : '开空'} @ ${executionPrice}`,
              tone: 'indigo',
            },
          });
          return { ok: true };
        }

        // 市价单立即撮合成交（支持同币种同方向合并均价）
        const existingIdx = state.positions.findIndex(
          (p) => p.symbol === symbol && p.side === side && p.source === source && p.deploymentId === deploymentId && p.subAccountId === subAccountId
        );

        let nextPositions = [...state.positions];
        let posId: string;
        let resolvedTp = takeProfit;
        let resolvedSl = stopLoss;
        let resolvedTrigger = triggerTitle;

        if (existingIdx >= 0) {
          const prev = nextPositions[existingIdx];
          if (prev.pendingCloseReason) return { ok: false, error: '该仓位等待平仓，暂不可加仓' };
          posId = prev.id;
          resolvedTp = takeProfit ?? prev.takeProfit;
          resolvedSl = stopLoss ?? prev.stopLoss;
          resolvedTrigger = triggerTitle ?? prev.triggerTitle;
          const totalSize = prev.size + size;
          const avgEntry = (prev.entryPrice * prev.size + executionPrice * size) / totalSize;
          nextPositions[existingIdx] = {
            ...prev,
            // A merged position no longer matches the original management mandate.
            management: undefined,
            effectiveAt: filledAt,
            size: totalSize,
            entryPrice: avgEntry,
            margin: prev.margin + requiredMargin,
            openFee: +((prev.openFee ?? 0) + openFee).toFixed(4),
            leverage,
            takeProfit: resolvedTp,
            stopLoss: resolvedSl,
            partialTpPrice: partialTpPrice ?? prev.partialTpPrice,
            source,
            aiReason: aiReason ?? prev.aiReason,
            triggerTitle: resolvedTrigger,
            subAccountId,
            deploymentId,
            strategyName,
          };
        } else {
          posId = `pos-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          nextPositions = [
            {
              id: posId,
              management,
              symbol,
              side,
              size,
              entryPrice: executionPrice,
              leverage,
              margin: requiredMargin,
              openFee,
              takeProfit,
              stopLoss,
              partialTpPrice,
              source,
              aiReason,
              triggerTitle,
              subAccountId,
              deploymentId,
              strategyName,
              openedAt: filledAt,
              effectiveAt: filledAt,
            },
            ...nextPositions,
          ];
        }

        const record: TradeRecord = {
          id: `trd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          symbol,
          action: side === 'LONG' ? 'OPEN_LONG' : 'OPEN_SHORT',
          price: executionPrice,
          size,
          fee: openFee,
          source,
          note: aiReason,
          aiDecision,
          partialTpPrice,
          timestamp: filledAt,
          positionId: posId,
          leverage,
          takeProfit: resolvedTp,
          stopLoss: resolvedSl,
          triggerTitle: resolvedTrigger,
          subAccountId,
          deploymentId,
          strategyName,
        };

        set({
          ...cashChange(state, subAccountId, -requiredMargin - openFee),
          positions: nextPositions,
          tradeHistory: [record, ...state.tradeHistory].slice(0, TRADE_HISTORY_LIMIT),
          lastToast: {
            id: record.id,
            message: `${source === 'AI_AGENT' ? '🤖 AI 策略已成交' : '市价委托已成交'} · ${symbol} ${side === 'LONG' ? '做多' : '做空'} ${size} @ ${executionPrice}`,
            tone: side === 'LONG' ? 'emerald' : 'rose',
          },
        });

        return { ok: true };
      },

      setProtection: (id, prices, latest) => {
        const state = get();
        const pos = state.positions.find(p => p.id === id);
        if (!pos) return { ok: false, error: '该仓位已平仓' };
        if (pos.pendingCloseReason) return { ok: false, error: '该仓位正在等待平仓' };
        if (!Number.isFinite(latest) || latest <= 0) return { ok: false, error: '等待最新成交价' };
        const { takeProfit, stopLoss } = prices;
        if (takeProfit === undefined && stopLoss === undefined) return { ok: false, error: '请填写止盈价或止损价' };
        const digits = priceDigits(pos.symbol, latest);
        const long = pos.side === 'LONG';
        for (const price of [takeProfit, stopLoss]) {
          if (price !== undefined && (!(price > 0) || !Number.isFinite(price) || +price.toFixed(digits) !== price)) {
            return { ok: false, error: `请输入正数价格，最多 ${digits} 位小数` };
          }
        }
        if (takeProfit !== undefined && (long ? takeProfit <= latest : takeProfit >= latest)) {
          return { ok: false, error: long ? '多仓止盈价应高于最新价' : '空仓止盈价应低于最新价' };
        }
        if (stopLoss !== undefined && (long ? stopLoss >= latest : stopLoss <= latest)) {
          return { ok: false, error: long ? '多仓止损价应低于最新价' : '空仓止损价应高于最新价' };
        }
        if (stopLoss !== undefined && pos.stopLoss && (pos.source === 'AI_AGENT' || pos.breakevenMoved)
            && (long ? stopLoss < pos.stopLoss : stopLoss > pos.stopLoss)) {
          return { ok: false, error: '已有 AI 或保本止损只可收紧' };
        }
        set({
          positions: state.positions.map(p => p.id !== id ? p : {
            ...p, takeProfit: takeProfit ?? p.takeProfit, stopLoss: stopLoss ?? p.stopLoss,
            effectiveAt: Math.max(Date.now(), p.effectiveAt ?? p.openedAt),
          }),
          lastToast: { id: 'protect-' + Date.now(), message: pos.symbol + ' 止盈止损已更新', tone: 'indigo' },
        });
        return { ok: true };
      },

      partialCloseAndBreakeven: (positionId, markPrice, ratio = 0.5, triggeredAt = Date.now(), manual = false) => {
        const state = get();
        const target = state.positions.find((p) => p.id === positionId);
        if (!target || target.pendingCloseReason || (!manual && target.partialTpTaken) || !Number.isFinite(markPrice) || markPrice <= 0) return;

        if (manual && (target.source !== 'MANUAL' || target.subAccountId || !(ratio>0 && ratio<1))) return;
        const closeRatio = manual ? ratio : Math.min(0.8, Math.max(0.2, ratio));
        const closedSize = +(target.size * closeRatio).toFixed(6);
        const remainSize = +(target.size - closedSize).toFixed(6);
        if (closedSize <= 0 || remainSize <= 0) return;

        const direction = target.side === 'LONG' ? 1 : -1;
        const grossPnl = (markPrice - target.entryPrice) * closedSize * direction;
        const closeFee = +(markPrice * closedSize * TAKER_FEE_RATE).toFixed(4);
        const totalOpenFee = target.openFee ?? 0;
        const allocatedOpenFee = +(totalOpenFee * closeRatio).toFixed(4);
        const remainOpenFee = +(totalOpenFee - allocatedOpenFee).toFixed(4);
        const realizedPnl = +(grossPnl - closeFee - allocatedOpenFee).toFixed(4);
        const releasedMargin = target.margin * closeRatio;
        const remainMargin = target.margin - releasedMargin;
        const returnedCash = Math.max(0, releasedMargin + grossPnl - closeFee);

        const base = calcBreakevenStop(target);
        const breakevenStop = target.stopLoss && (target.stopLoss - base) * direction > 0 ? target.stopLoss : base;

        const record: TradeRecord = {
          id: `trd-${triggeredAt}-${Math.random().toString(36).slice(2, 6)}`,
          symbol: target.symbol,
          action: target.side === 'LONG' ? 'PARTIAL_CLOSE_LONG' : 'PARTIAL_CLOSE_SHORT',
          price: markPrice,
          size: closedSize,
          realizedPnl,
          fee: closeFee,
          source: target.source,
          note: manual ? `助手确认减仓 ${closeRatio*100}%` : `🛡️ 利润守护者 · 浮盈落袋 ${Math.round(closeRatio * 100)}%（净盈亏含手续费 -${(closeFee + allocatedOpenFee).toFixed(2)}U），剩余止损移至真保本价 ${breakevenStop}`,
          timestamp: triggeredAt,
          positionId: target.id,
          leverage: target.leverage,
          takeProfit: target.takeProfit,
          stopLoss: manual ? target.stopLoss : breakevenStop,
          triggerTitle: target.triggerTitle,
          subAccountId: target.subAccountId,
          deploymentId: target.deploymentId,
          strategyName: target.strategyName,
        };

        set({
          ...settlement(state, target, returnedCash, record),
          positions: state.positions.map((p) =>
            p.id === positionId
              ? {
                  ...p,
                  effectiveAt: triggeredAt,
                  size: remainSize,
                  margin: remainMargin,
                  openFee: remainOpenFee,
                  ...(manual ? {} : {
                    stopLoss: breakevenStop,
                    partialTpTaken: true,
                    breakevenMoved: true,
                    breakevenInfo: {
                      triggeredAt,
                      triggerPrice: markPrice,
                      closedSize,
                      closeRatio,
                      initialMargin: target.margin,
                      releasedMargin,
                      realizedPnl,
                      fee: +(closeFee + allocatedOpenFee).toFixed(4),
                    },
                  }),
                }
              : p
          ),
          lastToast: {
            id: record.id,
            message: manual ? `${target.symbol} 已模拟减仓 ${closedSize}` : `🛡️ 利润守护者 · ${target.symbol} 先落袋 50% (+${realizedPnl.toFixed(2)} U 净利)，剩余已移至真保本`,
            tone: 'emerald',
          },
        });
      },

      managePosition: (id, { action, price, stop, bar, reason }) => {
        const state = get();
        const pos = state.positions.find(p => p.id === id);
        const now = Date.now();
        if (state.aiHalted || pos?.pendingCloseReason || !pos?.management || pos.source !== 'AI_AGENT' || pos.deploymentId
          || !pos.stopLoss || !(price > 0) || !Number.isFinite(price)
          || bar !== Math.floor(now / 300_000) * 300_000 - 300_000
          || bar < pos.openedAt || bar <= (pos.management.lastBar ?? 0)) return false;
        const direction = pos.side === 'LONG' ? 1 : -1;
        if ((price - pos.stopLoss) * direction <= 0 || (pos.takeProfit && (price - pos.takeProfit) * direction >= 0)) return false;
        if (action === 'EXIT') {
          state.closePosition(id, price, `持仓管理 · 反转平仓 · ${reason}`, now, 'EXIT');
          return true;
        }
        const management = { ...pos.management, lastBar: bar, lastActionAt: now };
        if (action === 'TRAIL') {
          if (!stop || !Number.isFinite(stop) || stop <= 0
            || (stop - pos.stopLoss) * direction <= 0 || (price - stop) * direction <= 0) return false;
          management.lastAction = `止损从 ${pos.stopLoss} 收紧至 ${stop}`;
          management.lastTrail = { from: pos.stopLoss, to: stop, reason, time: now };
          set({ positions: state.positions.map(p => p.id === id
            ? { ...p, stopLoss: stop, management, effectiveAt: now } : p) });
          return true;
        }
        if (action !== 'REDUCE' || management.reduced) return false;
        const scale = 10 ** (sizeDigits(pos.symbol) ?? 6);
        const size = Math.floor(pos.size * scale / 3 + 1e-9) / scale;
        if (!(size > 0 && size < pos.size)) return false;
        const ratio = size / pos.size;
        const margin = pos.margin * ratio;
        const openFee = +((pos.openFee ?? 0) * ratio).toFixed(4);
        const { grossPnl, closeFee, netRealizedPnl } = calcPositionSettlement({ ...pos, size, openFee }, price);
        management.reduced = true;
        management.lastAction = `转弱减仓 ${size}，保留止损 ${pos.stopLoss}`;
        const record: TradeRecord = {
          id: `trd-${now}-${Math.random().toString(36).slice(2, 6)}`, positionId: id, timestamp: now,
          subAccountId: pos.subAccountId,
          symbol: pos.symbol, source: pos.source, price, size, fee: closeFee, realizedPnl: netRealizedPnl,
          action: pos.side === 'LONG' ? 'PARTIAL_CLOSE_LONG' : 'PARTIAL_CLOSE_SHORT', managementAction: 'REDUCE',
          leverage: pos.leverage, stopLoss: pos.stopLoss, takeProfit: pos.takeProfit, triggerTitle: pos.triggerTitle,
          note: `持仓管理 · ${management.lastAction} · ${reason}`,
        };
        set({
          ...settlement(state, pos, Math.max(0, margin + grossPnl - closeFee), record),
          positions: state.positions.map(p => p.id !== id ? p : {
            ...p, management, effectiveAt: now, size: +(p.size - size).toFixed(12),
            margin: p.margin - margin, openFee: +((p.openFee ?? 0) - openFee).toFixed(4),
          }),
        });
        return true;
      },

      requestClose: (positionId, price, reason) => {
        if (price && Number.isFinite(price) && price > 0) {
          get().closePosition(positionId, price, reason);
          return;
        }
        // 切断策略后仍保留原仓位和保证金，等请求之后的首笔有效成交结算。
        const now = Date.now();
        set(state => ({
          positions: state.positions.map(p => p.id !== positionId ? p : {
            ...p, pendingCloseReason: reason, effectiveAt: Math.max(now, p.effectiveAt ?? p.openedAt),
          }),
          lastToast: { id: 'await-' + positionId, message: '暂无有效报价，等待行情恢复后平仓', tone: 'rose' },
        }));
      },

      closePosition: (positionId, markPrice, reason, filledAt = Date.now(), managementAction) => {
        const state = get();
        const target = state.positions.find((p) => p.id === positionId);
        if (!target || !Number.isFinite(markPrice) || markPrice <= 0) return;

        const { grossPnl, closeFee, openFee, netRealizedPnl } = calcPositionSettlement(target, markPrice);
        const returnedCash = Math.max(0, target.margin + grossPnl - closeFee);
        const riskWarning = explainExcessLoss(target, state.tradeHistory, netRealizedPnl, markPrice);

        const record: TradeRecord = {
          id: `trd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          symbol: target.symbol,
          action: target.side === 'LONG' ? 'CLOSE_LONG' : 'CLOSE_SHORT',
          price: markPrice,
          size: target.size,
          realizedPnl: netRealizedPnl,
          managementAction,
          lastTrail: target.management?.lastTrail,
          fee: closeFee,
          source: target.source,
          riskWarning,
          note: `${riskWarning ? riskWarning + ' · ' : ''}${reason ?? '手动市价平仓'}（双边手续费 -${(closeFee + openFee).toFixed(2)}U）`,
          timestamp: filledAt,
          positionId: target.id,
          leverage: target.leverage,
          takeProfit: target.takeProfit,
          stopLoss: target.stopLoss,
          triggerTitle: target.triggerTitle,
          subAccountId: target.subAccountId,
          deploymentId: target.deploymentId,
          strategyName: target.strategyName,
        };

        set({
          ...settlement(state, target, returnedCash, record),
          positions: state.positions.filter((p) => p.id !== positionId),
          lastToast: {
            id: record.id,
            message: `${riskWarning ? '⚠ ' + riskWarning + ' · ' : ''}${reason ?? '平仓已结算'} · ${target.symbol} 净盈亏 ${netRealizedPnl >= 0 ? '+' : ''}${netRealizedPnl.toFixed(2)} USDT`,
            tone: netRealizedPnl >= 0 ? 'emerald' : 'rose',
          },
        });
      },

      cancelOrder: (orderId) => {
        const state = get();
        const order = state.openOrders.find((o) => o.id === orderId);
        if (!order) return;
        const refundedMargin = calcOrderMargin(order);
        set({
          ...cashChange(state, order.subAccountId, refundedMargin),
          openOrders: state.openOrders.filter((o) => o.id !== orderId),
        });
      },

      transferFunds: (direction, amount) => moveFunds(get(), set, direction, amount),
      transferSubFunds: (direction, id, amount) => moveFunds(get(), set, direction, amount, id),

      onPriceTick: (symbol, currentPrice, tradeTimeMs) => {
        if (!Number.isFinite(currentPrice) || currentPrice <= 0) return;
        if (tradeTimeMs !== undefined && (!Number.isSafeInteger(tradeTimeMs) || tradeTimeMs <= 0)) return;
        const state = get();
        const isStale = (p: Position) => tradeTimeMs !== undefined && tradeTimeMs < (p.effectiveAt ?? p.openedAt);

        // 1. 检查限价挂单是否触价成交
        const triggeredOrders = state.openOrders.filter((o) => {
          if (o.goalExpiresAt !== undefined && Math.max(Date.now(), tradeTimeMs ?? 0) >= o.goalExpiresAt) return false;
          if (o.symbol !== symbol) return false;
          if (tradeTimeMs !== undefined && tradeTimeMs < o.createdAt) return false;
          // 回补期间若用户已经开仓或加仓，不能把更早的限价成交合并到新仓位。
          if (state.positions.some((p) => p.symbol === symbol && p.side === o.side && p.source === o.source && p.deploymentId === o.deploymentId && p.subAccountId === o.subAccountId && isStale(p))) return false;
          return o.side === 'LONG' ? currentPrice <= o.price : currentPrice >= o.price;
        });

        if (triggeredOrders.length > 0) {
          triggeredOrders.forEach((ord) => {
            if (!get().openOrders.some(o => o.id === ord.id)) return;
            // 先退回冻结保证金再走市价入仓逻辑
            get().cancelOrder(ord.id);
            const result = get().placeOrder({
              symbol: ord.symbol,
              side: ord.side,
              type: 'MARKET',
              size: ord.size,
              leverage: ord.leverage,
              executionPrice: ord.price,
              takeProfit: ord.takeProfit,
              stopLoss: ord.stopLoss,
              partialTpPrice: ord.partialTpPrice,
              management: ord.management,
              source: ord.source,
              aiReason: ord.aiReason ? `[限价触发] ${ord.aiReason}` : '限价挂单触价成交',
              aiDecision: ord.aiDecision,
              triggerTitle: ord.triggerTitle,
              subAccountId: ord.subAccountId,
              referencePrice: currentPrice,
              deploymentId: ord.deploymentId,
              strategyName: ord.strategyName,
              isMakerFill: true,
            }, tradeTimeMs);
            if (!result.ok) set({ lastToast: {
              id: 'reject-' + ord.id, message: ord.symbol + ' 挂单已撤销 · ' + result.error, tone: 'rose',
            } });
          });
        }

        // 2. 检查持仓分批落袋保本、止盈止损与强平
        const latestPositions = get().positions.filter((p) => p.symbol === symbol && !isStale(p));
        latestPositions.forEach((pos) => {
          if (pos.pendingCloseReason) {
            get().closePosition(pos.id, currentPrice, pos.pendingCloseReason, tradeTimeMs);
            return;
          }
          const { liqPrice } = calcPositionMetrics(pos, currentPrice);
          const slLabel = pos.management?.lastTrail && pos.stopLoss === pos.management.lastTrail.to
            ? '持仓管理 · 触发移动止损 (SL)' : pos.breakevenMoved ? '🛡️ 触发保本止损 (BE)' : '触发止损 (SL)';

          if (pos.side === 'LONG') {
            if (pos.takeProfit && currentPrice >= pos.takeProfit) {
              get().closePosition(pos.id, currentPrice, '触发止盈 (TP)', tradeTimeMs);
            } else if (pos.partialTpPrice && !pos.partialTpTaken && currentPrice >= pos.partialTpPrice) {
              get().partialCloseAndBreakeven(pos.id, currentPrice, 0.5, tradeTimeMs);
            } else if (pos.stopLoss && currentPrice <= pos.stopLoss) {
              get().closePosition(pos.id, currentPrice, slLabel, tradeTimeMs);
            } else if (currentPrice <= liqPrice) {
              get().closePosition(pos.id, currentPrice, '触发模拟强平', tradeTimeMs);
            }
          } else {
            if (pos.takeProfit && currentPrice <= pos.takeProfit) {
              get().closePosition(pos.id, currentPrice, '触发止盈 (TP)', tradeTimeMs);
            } else if (pos.partialTpPrice && !pos.partialTpTaken && currentPrice <= pos.partialTpPrice) {
              get().partialCloseAndBreakeven(pos.id, currentPrice, 0.5, tradeTimeMs);
            } else if (pos.stopLoss && currentPrice >= pos.stopLoss) {
              get().closePosition(pos.id, currentPrice, slLabel, tradeTimeMs);
            } else if (currentPrice >= liqPrice) {
              get().closePosition(pos.id, currentPrice, '触发模拟强平', tradeTimeMs);
            }
          }
        });
      },

      resetDemoAccount: () => {
        accountReset();
        set({
          dailySettlement: restoreNet([]),
          subAccounts: get().subAccounts.map(a => ({ ...a, balanceUsd: 0, realizedPnlUsd: 0 })),
          mainBalance: INITIAL_MAIN_BALANCE,
          spot: emptyCashWallet(),
          stock: emptyCashWallet(),
          availableBalance: INITIAL_BALANCE,
          aiCapitalBase: INITIAL_BALANCE,
          positions: [],
          openOrders: [],
          tradeHistory: [],
          transfers: [],
          lastToast: {
            id: `rst-${Date.now()}`,
            message: '已重置：主账户 500,000 U · AI 交易账户 100,000 U',
            tone: 'indigo',
          },
        });
      },

      clearToast: () => set({ lastToast: null }),
    }),
    {
      name: 'ai-futures-paper-account-v1',
      partialize: (state) => ({
        mainBalance: state.mainBalance,
        subAccounts: state.subAccounts,
        dailySettlement: state.dailySettlement,
        spot: state.spot,
        stock: state.stock,
        availableBalance: state.availableBalance,
        aiCapitalBase: state.aiCapitalBase,
        positions: state.positions,
        openOrders: state.openOrders,
        tradeHistory: state.tradeHistory,
        transfers: state.transfers,
      }),
      merge: (persistedState, currentState) => {
        const persisted = persistedState as Partial<PaperTradingState> | undefined;
        return {
          ...currentState,
          ...persisted,
          spot: { ...emptyCashWallet(), ...persisted?.spot },
          stock: { ...emptyCashWallet(), ...persisted?.stock },
          dailySettlement: persisted?.dailySettlement ?? restoreNet(persisted?.tradeHistory ?? []),
          // 旧账户的 openedAt 在加仓时不变，利用最近一笔仓位流水恢复保护价生效时间。
          positions: persisted?.positions?.map((pos) => {
            if (pos.effectiveAt !== undefined) return pos;
            const last = persisted.tradeHistory?.find((record) => record.positionId === pos.id);
            return { ...pos, effectiveAt: Math.max(pos.openedAt, last?.timestamp ?? 0, pos.breakevenInfo?.triggeredAt ?? 0) };
          }) ?? currentState.positions,
          mainBalance:
            typeof persisted?.mainBalance === 'number'
              ? persisted.mainBalance
              : INITIAL_MAIN_BALANCE,
          aiCapitalBase:
            typeof persisted?.aiCapitalBase === 'number'
              ? persisted.aiCapitalBase
              : INITIAL_BALANCE,
          transfers: Array.isArray(persisted?.transfers) ? persisted.transfers : [],
        };
      },
    }
  )
);
