import { usePaperStore } from '@/shared/paper-engine/paperStore';
import { defaultGoal, goalStatus, validGoal, type TradingGoal } from './tradingGoal';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { SymbolCode } from '@/shared/binance/types';

export type RiskProfile = 'LOW' | 'MEDIUM' | 'HIGH';

// Frozen at evaluation time, including the limits in force for that signal.
export interface AutoDecision {
  time: number;
  symbol: SymbolCode;
  dynamic: boolean;
  profile: RiskProfile;
  engine: '本地策略' | 'DeepSeek';
  action: '观望' | '限价挂单' | '市价顺势' | '市价追击' | '突破追击' | '避险平仓';
  market: string;
  reason: string;
  trigger?: string;
  prices?: { entry: number; stop: number; target: number; partial?: number };
  maxLeverage: number;
  maxRiskUsd: number;
  leverage?: number;
  riskUsd?: number;
  size?: number;
  side?: 'LONG' | 'SHORT';
  stopAtr?: number;
  targetR?: number;
  atrPct?: number;
  rawAtrPct?: number;
  confidence?: number;
  scoreNote?: string;
  weights?: { signal: number; trend: number; book: number };
}

export interface AutoTraderConfig {
  /** 在用户授权范围内逐信号调整执行方案，不改写风控设置。 */
  dynamicManagement: boolean;
  /** 只授权新提交的自动委托。暂停时保留已有止损。 */
  managePositions: boolean;
  /** 是否启用 🦅 宏观猎手（快讯 + 重大数据窗口盘面脉冲） */
  enableMacroHunter: boolean;
  /** 是否启用 📈 K 线指标自主巡航（无新闻时定时扫描 当前合约及 BTC/ETH/SOL 15m K线+指标交给 AI 决策） */
  enableTechScanner: boolean;
  /** 是否启用 🐋 Hyperliquid 聪明钱否决/加分门 */
  enableSmartMoney: boolean;
  /** 聪明钱捕手触发所需的最低名义价值共识占比 (%) */
  smartMoneyMinConsensus: number;
  /** 触发自动交易的最低快讯冲击度 (0~10) */
  minImpact: number;
  /** AI 综合置信度下限 (%) */
  minConfidence: number;
  /** 风险偏好：动态时限制可选方案，固定时直接选择对应方案 */
  riskProfile: RiskProfile;
  /** 以损定仓：单笔交易最大允许亏损额 (USDT)，仓位按 ATR 止损距离自动反推 */
  riskPerTradeUsd: number;
  /** 浮盈达 1R 时自动平仓 50% 落袋，并将剩余止损移至开仓保本价 */
  enablePartialTp: boolean;
  /** 持仓定力：反向快讯冲击度达到该值才触发危机救援（防止普通反向新闻打脸） */
  rescueMinImpact: number;
  /** 单笔投入保证金占可用余额百分比（兼容保留字段） */
  marginPct: number;
  /** 杠杆上限（方案杠杆超出时自动压到该值） */
  maxLeverage: number;
  /** 同时最多持仓数 */
  maxPositions: number;
  /** 同一币种两次自动开仓的最小间隔（分钟） */
  cooldownMin: number;
  /** 今日 AI 已实现亏损达到该值（USDT）时自动停止 */
  dailyLossLimit: number;
  /** 只处理发布时间在该分钟数以内的快讯 */
  newsMaxAgeMin: number;
  /** 高冲击反向快讯出现时，自动平掉反向持仓 */
  autoRescue: boolean;
  /** AI 限价挂单超过该分钟数未成交自动撤销 */
  limitOrderTtlMin: number;
}

export type AutoTraderLogLevel = 'EXEC' | 'SKIP' | 'RISK' | 'INFO';

export interface AutoTraderLog {
  id: string;
  time: number;
  level: AutoTraderLogLevel;
  symbol?: SymbolCode;
  message: string;
  scoreNote?: string;
}

export const DEFAULT_AUTO_TRADER_CONFIG: AutoTraderConfig = {
  dynamicManagement: true,
  managePositions: false,
  enableMacroHunter: true,
  enableTechScanner: true,
  enableSmartMoney: true,
  smartMoneyMinConsensus: 68,
  minImpact: 7,
  minConfidence: 75,
  riskProfile: 'MEDIUM',
  riskPerTradeUsd: 300,
  enablePartialTp: true,
  rescueMinImpact: 8.8,
  marginPct: 5,
  maxLeverage: 20,
  maxPositions: 3,
  cooldownMin: 5,
  dailyLossLimit: 2000,
  newsMaxAgeMin: 30,
  autoRescue: true,
  limitOrderTtlMin: 15,
};

interface AutoTraderState {
  goalMode: boolean;
  goal: TradingGoal;
  configureGoal: (enabled: boolean, goal?: TradingGoal) => void;
  running: boolean;
  startedAt: number | null;
  lastTickAt: number | null;
  lastDecision: AutoDecision | null;
  config: AutoTraderConfig;
  logs: AutoTraderLog[];
  /** 信号去重记录。快讯使用标题与币种组合，旧版整条标题键继续生效。 */
  processedKeys: Record<string, number>;
  /** 各币种最近一次自动开仓时间（冷却计时） */
  lastTradeAt: Partial<Record<SymbolCode, number>>;

  start: () => void;
  stop: (reason?: string) => void;
  updateConfig: (patch: Partial<AutoTraderConfig>) => void;
  resetConfig: () => void;
  addLog: (entry: Omit<AutoTraderLog, 'id' | 'time'>) => void;
  clearLogs: () => void;
  markProcessed: (key: string) => void;
  markTraded: (symbol: SymbolCode) => void;
  touchTick: () => void;
}

const MAX_LOGS = 2_000;

export const useAutoTraderStore = create<AutoTraderState>()(
  persist(
    (set, get) => ({
      goalMode: false,
      goal: defaultGoal,
      configureGoal: (goalMode, goal = get().goal) => {
        if (!validGoal(goal)) return;
        if (get().running) get().stop('切换交易计划，已暂停原计划');
        set({ goalMode, goal });
      },
      running: false,
      startedAt: null,
      lastTickAt: null,
      lastDecision: null,
      config: DEFAULT_AUTO_TRADER_CONFIG,
      logs: [],
      processedKeys: {},
      lastTradeAt: {},

      start: () => {
        const state = get();
        if (state.running) return;
        if (state.goalMode) {
          const status = goalStatus(state.goal, state.config, usePaperStore.getState());
          if (status.reason) {
            state.addLog({ level: 'RISK', message: status.reason + '，未启动目标交易' });
            return;
          }
        }
        set({ running: true, startedAt: Date.now(), lastTickAt: null, lastDecision: null });
        get().addLog({ level: 'INFO', message: state.goalMode
          ? `目标交易已启动 · 今日净盈利目标 ${state.goal.profit} U，亏损上限 ${state.goal.loss} U，单笔上限 ${state.goal.perTrade} U`
          : '自动交易已启动，开始监听快讯与盘面信号' });
      },

      stop: (reason) => {
        if (!get().running) return;
        const state = get();
        set({ running: false, startedAt: null });
        if (state.goalMode) {
          const book = usePaperStore.getState();
          const summary = goalStatus(state.goal, state.config, book, state.startedAt ?? Date.now());
          const pending = book.openOrders.filter(o => o.goalExpiresAt !== undefined);
          pending.forEach(o => book.cancelOrder(o.id));
          state.addLog({ level: 'INFO', message: `目标复盘 · ${new Date(summary.start).toLocaleDateString()} AI 已实现 ${summary.net.toFixed(2)} / ${state.goal.profit} U，盈利 ${summary.wins} 笔、亏损 ${summary.losses} 笔，撤销 ${pending.length} 笔目标挂单，已有持仓保留` });
        }
        get().addLog({
          level: reason ? 'RISK' : 'INFO',
          message: reason ?? '自动交易已手动停止',
        });
      },

      updateConfig: (patch) => set((s) => ({ config: { ...s.config, ...patch } })),

      resetConfig: () => set({ config: DEFAULT_AUTO_TRADER_CONFIG }),

      addLog: (entry) =>
        set((s) => ({
          logs: [
            {
              ...entry,
              id: `atl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              time: Date.now(),
            },
            ...s.logs,
          ].slice(0, MAX_LOGS),
        })),

      clearLogs: () => set({ logs: [], lastDecision: null }),

      markProcessed: (key) =>
        set((s) => {
          // 仅保留最近 24 小时的去重记录，防止 localStorage 无限增长
          const cutoff = Date.now() - 24 * 60 * 60_000;
          const next: Record<string, number> = {};
          for (const [k, t] of Object.entries(s.processedKeys)) {
            if (t >= cutoff) next[k] = t;
          }
          next[key] = Date.now();
          return { processedKeys: next };
        }),

      markTraded: (symbol) =>
        set((s) => ({ lastTradeAt: { ...s.lastTradeAt, [symbol]: Date.now() } })),

      touchTick: () => set({ lastTickAt: Date.now() }),
    }),
    {
      name: 'ai-futures-auto-trader-v1',
      // 运行状态、快讯去重与冷却计时全部持久化：刷新页面后自动恢复运行，且不会对同一条快讯重复下单
      partialize: (s) => ({
        goal: s.goal, goalMode: s.goalMode,
        running: s.running,
        startedAt: s.startedAt,
        config: s.config,
        logs: s.logs,
        processedKeys: s.processedKeys,
        lastTradeAt: s.lastTradeAt,
      }),
      merge: (persisted, current) => {
        const p = persisted as Partial<AutoTraderState> | undefined;
        return {
          ...current,
          ...p,
          goal: p?.goal && validGoal(p.goal) ? p.goal : defaultGoal,
          running: !!p?.running && (!p.goalMode || (!!p.goal && validGoal(p.goal))),
          config: { ...DEFAULT_AUTO_TRADER_CONFIG, ...(p?.config ?? {}) },
          logs: Array.isArray(p?.logs) ? p.logs.slice(0, MAX_LOGS) : current.logs,
        };
      },
      onRehydrateStorage: () => (state) => {
        if (state?.running) {
          state.addLog({ level: 'INFO', message: '页面刷新，自动交易已恢复运行' });
        }
      },
    }
  )
);
