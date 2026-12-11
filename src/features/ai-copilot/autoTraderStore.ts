import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { SymbolCode } from '@/shared/binance/types';

export type RiskProfile = 'LOW' | 'MEDIUM' | 'HIGH';

export interface AutoTraderConfig {
  /** 是否启用 🦅 宏观猎手（快讯 + 重大数据窗口盘面脉冲） */
  enableMacroHunter: boolean;
  /** 是否启用 📈 K 线指标自主巡航（无新闻时定时扫描 BTC/ETH/SOL 15m K线+指标交给 AI 决策） */
  enableTechScanner: boolean;
  /** 是否启用 🐋 Hyperliquid 聪明钱否决/加分门 */
  enableSmartMoney: boolean;
  /** 聪明钱捕手触发所需的最低名义价值共识占比 (%) */
  smartMoneyMinConsensus: number;
  /** 触发自动交易的最低快讯冲击度 (0~10) */
  minImpact: number;
  /** AI 综合置信度下限 (%) */
  minConfidence: number;
  /** 风险偏好：对应引擎中 稳健挂单 / 均衡顺势 / 激进追击 方案 */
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
}

export const DEFAULT_AUTO_TRADER_CONFIG: AutoTraderConfig = {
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
  running: boolean;
  startedAt: number | null;
  lastTickAt: number | null;
  config: AutoTraderConfig;
  logs: AutoTraderLog[];
  /** 已处理过的快讯去重键（按标题去重，避免 RSS 刷新后 id 变化导致重复下单） */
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

const MAX_LOGS = 60;

export const useAutoTraderStore = create<AutoTraderState>()(
  persist(
    (set, get) => ({
      running: false,
      startedAt: null,
      lastTickAt: null,
      config: DEFAULT_AUTO_TRADER_CONFIG,
      logs: [],
      processedKeys: {},
      lastTradeAt: {},

      start: () => {
        set({ running: true, startedAt: Date.now(), lastTickAt: null });
        get().addLog({ level: 'INFO', message: '自动交易已启动，开始监听快讯与盘面信号' });
      },

      stop: (reason) => {
        if (!get().running) return;
        set({ running: false, startedAt: null });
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

      clearLogs: () => set({ logs: [] }),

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
          config: { ...DEFAULT_AUTO_TRADER_CONFIG, ...(p?.config ?? {}) },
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
