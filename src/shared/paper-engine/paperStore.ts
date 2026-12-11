import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { SymbolCode } from '@/shared/binance/types';

export type OrderSide = 'LONG' | 'SHORT';
export type OrderType = 'MARKET' | 'LIMIT';
export type OrderSource = 'MANUAL' | 'AI_AGENT';

export interface Position {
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
  /** 开仓已支付手续费 (USDT)，用于平仓结算净盈亏 */
  openFee?: number;
  source: OrderSource;
  aiReason?: string;
  triggerTitle?: string;
  openedAt: number;
}

export interface OpenOrder {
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
  triggerTitle?: string;
  createdAt: number;
}

export interface TradeRecord {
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
  triggerTitle?: string;
}

export interface PlaceOrderInput {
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
  triggerTitle?: string;
  /** 内部标记：限价挂单触价成交按 Maker 费率计费 */
  isMakerFill?: boolean;
}

interface PaperTradingState {
  availableBalance: number;
  positions: Position[];
  openOrders: OpenOrder[];
  tradeHistory: TradeRecord[];
  lastToast: { id: string; message: string; tone: 'emerald' | 'rose' | 'indigo' } | null;

  placeOrder: (input: PlaceOrderInput) => { ok: boolean; error?: string };
  partialCloseAndBreakeven: (positionId: string, markPrice: number, ratio?: number) => void;
  closePosition: (positionId: string, markPrice: number, reason?: string) => void;
  cancelOrder: (orderId: string) => void;
  onPriceTick: (symbol: SymbolCode, currentPrice: number) => void;
  resetDemoAccount: () => void;
  clearToast: () => void;
}

const INITIAL_BALANCE = 100_000;
/** 币安 U 本位合约标准费率：吃单 (市价/止损) 0.05%，挂单 (限价) 0.02% */
export const TAKER_FEE_RATE = 0.0005;
export const MAKER_FEE_RATE = 0.0002;
/** 保本止损缓冲：0.12%（覆盖开平双边 0.10% 手续费 + 约 0.02% 资金费率/滑点预留） */
export const BREAKEVEN_BUFFER_RATE = 0.0012;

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

export const usePaperStore = create<PaperTradingState>()(
  persist(
    (set, get) => ({
      availableBalance: INITIAL_BALANCE,
      positions: [],
      openOrders: [],
      tradeHistory: [],
      lastToast: null,

      placeOrder: (input) => {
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
          triggerTitle,
          isMakerFill = false,
        } = input;

        if (size <= 0 || executionPrice <= 0) {
          return { ok: false, error: '请输入有效的委托数量与价格' };
        }

        const notional = size * executionPrice;
        const requiredMargin = notional / leverage;
        const openFee = type === 'LIMIT' ? 0 : +(notional * (isMakerFill ? MAKER_FEE_RATE : TAKER_FEE_RATE)).toFixed(4);
        const state = get();

        if (requiredMargin + openFee > state.availableBalance) {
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
            triggerTitle,
            createdAt: Date.now(),
          };
          set({
            availableBalance: state.availableBalance - requiredMargin,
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
          (p) => p.symbol === symbol && p.side === side
        );

        let nextPositions = [...state.positions];
        let posId: string;
        let resolvedTp = takeProfit;
        let resolvedSl = stopLoss;
        let resolvedTrigger = triggerTitle;

        if (existingIdx >= 0) {
          const prev = nextPositions[existingIdx];
          posId = prev.id;
          resolvedTp = takeProfit ?? prev.takeProfit;
          resolvedSl = stopLoss ?? prev.stopLoss;
          resolvedTrigger = triggerTitle ?? prev.triggerTitle;
          const totalSize = prev.size + size;
          const avgEntry = (prev.entryPrice * prev.size + executionPrice * size) / totalSize;
          nextPositions[existingIdx] = {
            ...prev,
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
          };
        } else {
          posId = `pos-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          nextPositions = [
            {
              id: posId,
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
              openedAt: Date.now(),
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
          timestamp: Date.now(),
          positionId: posId,
          leverage,
          takeProfit: resolvedTp,
          stopLoss: resolvedSl,
          triggerTitle: resolvedTrigger,
        };

        set({
          availableBalance: state.availableBalance - requiredMargin - openFee,
          positions: nextPositions,
          tradeHistory: [record, ...state.tradeHistory].slice(0, 50),
          lastToast: {
            id: record.id,
            message: `${source === 'AI_AGENT' ? '🤖 AI 策略已成交' : '市价委托已成交'} · ${symbol} ${side === 'LONG' ? '做多' : '做空'} ${size} @ ${executionPrice}`,
            tone: side === 'LONG' ? 'emerald' : 'rose',
          },
        });

        return { ok: true };
      },

      partialCloseAndBreakeven: (positionId, markPrice, ratio = 0.5) => {
        const state = get();
        const target = state.positions.find((p) => p.id === positionId);
        if (!target || target.partialTpTaken) return;

        const closeRatio = Math.min(0.8, Math.max(0.2, ratio));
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

        const decimals = target.symbol === 'BTCUSDT' ? 1 : target.symbol === 'ETHUSDT' ? 2 : 3;
        // 真保本止损：顺盈利方向加 0.12% 缓冲，覆盖双边手续费 + 资金费率/滑点
        const breakevenStop = +(
          target.entryPrice *
          (1 + direction * BREAKEVEN_BUFFER_RATE)
        ).toFixed(decimals);

        const record: TradeRecord = {
          id: `trd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          symbol: target.symbol,
          action: target.side === 'LONG' ? 'PARTIAL_CLOSE_LONG' : 'PARTIAL_CLOSE_SHORT',
          price: markPrice,
          size: closedSize,
          realizedPnl,
          fee: closeFee,
          source: target.source,
          note: `🛡️ 利润守护者 · 浮盈落袋 ${Math.round(closeRatio * 100)}%（净盈亏含手续费 -${(closeFee + allocatedOpenFee).toFixed(2)}U），剩余止损移至真保本价 ${breakevenStop}`,
          timestamp: Date.now(),
          positionId: target.id,
          leverage: target.leverage,
          takeProfit: target.takeProfit,
          stopLoss: breakevenStop,
          triggerTitle: target.triggerTitle,
        };

        set({
          availableBalance: state.availableBalance + returnedCash,
          positions: state.positions.map((p) =>
            p.id === positionId
              ? {
                  ...p,
                  size: remainSize,
                  margin: remainMargin,
                  openFee: remainOpenFee,
                  stopLoss: breakevenStop,
                  partialTpTaken: true,
                  breakevenMoved: true,
                }
              : p
          ),
          tradeHistory: [record, ...state.tradeHistory].slice(0, 50),
          lastToast: {
            id: record.id,
            message: `🛡️ 利润守护者 · ${target.symbol} 先落袋 50% (+${realizedPnl.toFixed(2)} U 净利)，剩余已移至真保本`,
            tone: 'emerald',
          },
        });
      },

      closePosition: (positionId, markPrice, reason) => {
        const state = get();
        const target = state.positions.find((p) => p.id === positionId);
        if (!target) return;

        const { unrealizedPnl: grossPnl } = calcPositionMetrics(target, markPrice);
        const closeFee = +(markPrice * target.size * TAKER_FEE_RATE).toFixed(4);
        const openFee = target.openFee ?? 0;
        const netRealizedPnl = +(grossPnl - closeFee - openFee).toFixed(4);
        const returnedCash = Math.max(0, target.margin + grossPnl - closeFee);

        const record: TradeRecord = {
          id: `trd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          symbol: target.symbol,
          action: target.side === 'LONG' ? 'CLOSE_LONG' : 'CLOSE_SHORT',
          price: markPrice,
          size: target.size,
          realizedPnl: netRealizedPnl,
          fee: closeFee,
          source: target.source,
          note: `${reason ?? '手动市价平仓'}（双边手续费 -${(closeFee + openFee).toFixed(2)}U）`,
          timestamp: Date.now(),
          positionId: target.id,
          leverage: target.leverage,
          takeProfit: target.takeProfit,
          stopLoss: target.stopLoss,
          triggerTitle: target.triggerTitle,
        };

        set({
          availableBalance: state.availableBalance + returnedCash,
          positions: state.positions.filter((p) => p.id !== positionId),
          tradeHistory: [record, ...state.tradeHistory].slice(0, 50),
          lastToast: {
            id: record.id,
            message: `${reason ?? '平仓已结算'} · ${target.symbol} 净盈亏 ${netRealizedPnl >= 0 ? '+' : ''}${netRealizedPnl.toFixed(2)} USDT`,
            tone: netRealizedPnl >= 0 ? 'emerald' : 'rose',
          },
        });
      },

      cancelOrder: (orderId) => {
        const state = get();
        const order = state.openOrders.find((o) => o.id === orderId);
        if (!order) return;
        const refundedMargin = (order.price * order.size) / order.leverage;
        set({
          availableBalance: state.availableBalance + refundedMargin,
          openOrders: state.openOrders.filter((o) => o.id !== orderId),
        });
      },

      onPriceTick: (symbol, currentPrice) => {
        if (!Number.isFinite(currentPrice) || currentPrice <= 0) return;
        const state = get();

        // 1. 检查限价挂单是否触价成交
        const triggeredOrders = state.openOrders.filter((o) => {
          if (o.symbol !== symbol) return false;
          return o.side === 'LONG' ? currentPrice <= o.price : currentPrice >= o.price;
        });

        if (triggeredOrders.length > 0) {
          triggeredOrders.forEach((ord) => {
            // 先退回冻结保证金再走市价入仓逻辑
            get().cancelOrder(ord.id);
            get().placeOrder({
              symbol: ord.symbol,
              side: ord.side,
              type: 'MARKET',
              size: ord.size,
              leverage: ord.leverage,
              executionPrice: ord.price,
              takeProfit: ord.takeProfit,
              stopLoss: ord.stopLoss,
              partialTpPrice: ord.partialTpPrice,
              source: ord.source,
              aiReason: ord.aiReason ? `[限价触发] ${ord.aiReason}` : '限价挂单触价成交',
              triggerTitle: ord.triggerTitle,
              isMakerFill: true,
            });
          });
        }

        // 2. 检查持仓分批落袋保本、止盈止损与强平
        const latestPositions = get().positions.filter((p) => p.symbol === symbol);
        latestPositions.forEach((pos) => {
          const { liqPrice } = calcPositionMetrics(pos, currentPrice);
          const slLabel = pos.breakevenMoved ? '🛡️ 触发保本止损 (BE)' : '触发止损 (SL)';

          if (pos.side === 'LONG') {
            if (pos.takeProfit && currentPrice >= pos.takeProfit) {
              get().closePosition(pos.id, currentPrice, '触发止盈 (TP)');
            } else if (pos.partialTpPrice && !pos.partialTpTaken && currentPrice >= pos.partialTpPrice) {
              get().partialCloseAndBreakeven(pos.id, currentPrice, 0.5);
            } else if (pos.stopLoss && currentPrice <= pos.stopLoss) {
              get().closePosition(pos.id, currentPrice, slLabel);
            } else if (currentPrice <= liqPrice) {
              get().closePosition(pos.id, currentPrice, '触发模拟强平');
            }
          } else {
            if (pos.takeProfit && currentPrice <= pos.takeProfit) {
              get().closePosition(pos.id, currentPrice, '触发止盈 (TP)');
            } else if (pos.partialTpPrice && !pos.partialTpTaken && currentPrice <= pos.partialTpPrice) {
              get().partialCloseAndBreakeven(pos.id, currentPrice, 0.5);
            } else if (pos.stopLoss && currentPrice >= pos.stopLoss) {
              get().closePosition(pos.id, currentPrice, slLabel);
            } else if (currentPrice >= liqPrice) {
              get().closePosition(pos.id, currentPrice, '触发模拟强平');
            }
          }
        });
      },

      resetDemoAccount: () => {
        set({
          availableBalance: INITIAL_BALANCE,
          positions: [],
          openOrders: [],
          tradeHistory: [],
          lastToast: {
            id: `rst-${Date.now()}`,
            message: '演示账户已重置为 100,000.00 USDT',
            tone: 'indigo',
          },
        });
      },

      clearToast: () => set({ lastToast: null }),
    }),
    {
      name: 'ai-futures-paper-account-v1',
      partialize: (state) => ({
        availableBalance: state.availableBalance,
        positions: state.positions,
        openOrders: state.openOrders,
        tradeHistory: state.tradeHistory,
      }),
    }
  )
);
