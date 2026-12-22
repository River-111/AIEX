import type { SymbolCode } from '@/shared/binance/types';
import type { PaperRule } from './paperSignal';

export type StrategyCategory = 'TRADING' | 'OPPORTUNITY' | 'INSIGHT';
export type MarketType = 'USDS_M_FUTURES' | 'SPOT';
export type StrategyInterval = '15m' | '1h' | '4h';
export type DeployMode = 'PAPER' | 'LIVE';
export type DeploymentStatus = 'RUNNING' | 'PAUSED' | 'DEACTIVATED';
export type CodeCheckStatus = 'IDLE' | 'CHECKING' | 'PASSED' | 'FAILED';

export type CanvasNodeKind =
  | 'DATA_SOURCE'
  | 'SIGNAL'
  | 'AI_RISK_FILTER'
  | 'EXECUTION'
  | 'EXIT_GUARD';

export interface StrategyNodeParam {
  key: string;
  label: string;
  value: string | number | boolean;
  unit?: string;
  type: 'number' | 'text' | 'select' | 'boolean';
  options?: string[];
  min?: number;
  max?: number;
  step?: number;
}

export interface StrategyNode {
  id: string;
  kind: CanvasNodeKind;
  title: string;
  subtitle: string;
  enabled: boolean;
  optional?: boolean;
  annotation?: string;
  params: StrategyNodeParam[];
}

export interface StrategyBacktestMetrics {
  netReturnPct: number;
  benchmarkReturnPct: number;
  winRatePct: number;
  maxDrawdownPct: number;
  profitFactor: number;
  sharpeRatio: number;
  totalTrades: number;
  barsCount: number;
  equityCurve: number[];
  dataSource: 'BINANCE_REAL' | 'SIMULATED_FALLBACK';
  ranAt: number;
}

export interface AiStrategy {
  id: string;
  name: string;
  description: string;
  category: StrategyCategory;
  symbol: SymbolCode;
  marketType: MarketType;
  interval: StrategyInterval;
  version: string;
  versionNum: number;
  needsReapproval: boolean;
  prompt: string;
  nodes: StrategyNode[];
  pythonCode: string;
  codeCheckStatus: CodeCheckStatus;
  codeCheckLogs: string[];
  backtestMetrics?: StrategyBacktestMetrics;
  hubTemplateId?: string;
  createdAt: number;
  updatedAt: number;
}

export interface StrategyDeployment {
  id: string;
  strategyId: string;
  strategyName: string;
  strategyVersion: string;
  symbol: SymbolCode;
  marketType: MarketType;
  mode: DeployMode;
  /** Live workflow rehearsal. Only ever executed by the local paper engine. */
  liveRehearsal?: boolean;
  promotedFrom?: string;
  status: DeploymentStatus;
  subAccountId: string;
  budgetUsd: number;
  maxLeverage: number;
  stopLossPct: number;
  maxDailyLossUsd: number;
  pnlUsd: number;
  tradesCount: number;
  approvedAt: number;
  paperRule?: PaperRule;
  authorizedUntil?: number;
  lastProcessedBar?: number;
  resumedAt?: number;
  dailyPnlDate?: string;
  dailyPnlUsd?: number;
  updatedAt: number;
}

export interface AiSubAccount {
  id: string;
  name: string;
  balanceUsd: number;
  realizedPnlUsd: number;
  allowFutures: boolean;
  /** 物理硬锁定：AI 策略子账户永久禁止外部提现 */
  allowWithdraw: false;
  createdAt: number;
}

export interface AiPermissions {
  allowMarketAnalysis: boolean;
  allowSpotTrading: boolean;
  allowStockTrading: boolean;
  allowFuturesTrading: boolean;
  futuresConfirmed: boolean;
  allowAutoRebalance: boolean;
  /** 永久硬锁定为 false，不可在任何 UI 中开启 */
  allowWithdraw: false;
}

export interface AiRiskGuardrails {
  maxSingleOrderUsd: number;
  maxDailyLossUsd: number;
  maxLeverage: number;
  maxConcurrentStrategies: number;
  maxPriceDeviationPct: number;
  symbolWhitelist: SymbolCode[];
}

export interface StrategyChatMessage {
  id: string;
  strategyId: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
  changes?: string[];
  targetNodeId?: string;
}

export interface AiAuditLog {
  id: string;
  timestamp: number;
  category: 'STRATEGY' | 'DEPLOY' | 'TRANSFER' | 'RISK' | 'KILL_SWITCH';
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  summary: string;
  detail?: string;
}

export interface HubTemplate {
  id: string;
  name: string;
  category: StrategyCategory;
  tag: string;
  symbol: SymbolCode;
  marketType: MarketType;
  interval: StrategyInterval;
  summary: string;
  prompt: string;
  backtestPreview: {
    return90dPct: number;
    winRatePct: number;
    maxDrawdownPct: number;
    sharpeRatio: number;
  };
  usersCount: number;
}
