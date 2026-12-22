import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { useMarketStore } from '@/shared/binance/marketStore';
import type { SymbolCode } from '@/shared/binance/types';
import { connectAccountPolicy, dailyNet } from '../paper-engine/accountRisk';
import { TAKER_FEE_RATE, transferLabel, usePaperStore, type SubTransfer } from '@/shared/paper-engine/paperStore';
import {
  compilePromptIntoStrategy,
  createStrategyFromTemplate,
  createStrategyStarter,
  generatePythonFromNodes,
  HUB_TEMPLATES,
  syncNodeSubtitles,
} from './strategyCompiler';
import { currentDayPnl, paperRuleFor, utcDay } from './paperSignal';
import type {
  AiAuditLog,
  AiPermissions,
  AiRiskGuardrails,
  AiStrategy,
  AiSubAccount,
  DeployMode,
  HubTemplate,
  StrategyBacktestMetrics,
  StrategyChatMessage,
  StrategyDeployment,
} from './types';

export const MAX_CONCURRENT_STRATEGIES = 10;
export const MAX_SUB_ACCOUNTS = 10;

function prependLog(logs: AiAuditLog[], entry: AiAuditLog): AiAuditLog[] {
  return [entry, ...logs].slice(0, 80);
}

function createInitialStrategies(): AiStrategy[] {
  const s1 = createStrategyFromTemplate(HUB_TEMPLATES[0]);
  s1.id = 'strat-btc-trend-default';
  s1.codeCheckStatus = 'PASSED';
  s1.codeCheckLogs = [
    '[NOTE] 示例模板。审批与成交时会按当前账户风控重新校验。',
  ];
  s1.needsReapproval = false;

  const s2 = createStrategyFromTemplate(HUB_TEMPLATES[1]);
  s2.id = 'strat-eth-reversion-default';

  return [s1, s2];
}

const INITIAL_PERMISSIONS: AiPermissions = {
  allowMarketAnalysis: true,
  allowSpotTrading: true,
  allowStockTrading: true,
  allowFuturesTrading: true,
  futuresConfirmed: true,
  allowAutoRebalance: false,
  allowWithdraw: false,
};

const INITIAL_GUARDRAILS: AiRiskGuardrails = {
  maxSingleOrderUsd: 5_000,
  maxDailyLossUsd: 2_000,
  maxLeverage: 15,
  maxConcurrentStrategies: MAX_CONCURRENT_STRATEGIES,
  maxPriceDeviationPct: 1.5,
  symbolWhitelist: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'],
};

function audit(category: AiAuditLog['category'], summary: string, detail?: string, severity: AiAuditLog['severity'] = 'INFO'): AiAuditLog {
  return { id: crypto.randomUUID?.() ?? 'audit-' + Date.now() + '-' + Math.random(), timestamp: Date.now(), category, summary, detail, severity };
}

interface AiProState {
  strategies: AiStrategy[];
  activeStrategyId: string;
  selectedNodeId: string;
  chatMessages: StrategyChatMessage[];
  deployments: StrategyDeployment[];
  setSubFutures: (id: string, enabled: boolean) => void;
  permissions: AiPermissions;
  guardrails: AiRiskGuardrails;
  killSwitchActive: boolean;
  auditLogs: AiAuditLog[];

  setActiveStrategy: (id: string) => void;
  setSelectedNode: (nodeId: string) => void;
  cloneFromHub: (template: HubTemplate, mode: 'CUSTOMIZE' | 'COPY') => AiStrategy;
  createStarterDraft: (kind: 'EXAMPLE' | 'CUSTOM') => AiStrategy;
  renameStrategy: (strategyId: string, name: string) => void;
  sendPromptToStrategy: (promptText: string, targetNodeId?: string) => void;
  updateNodeParam: (
    strategyId: string,
    nodeId: string,
    paramKey: string,
    value: string | number | boolean
  ) => void;
  toggleNodeEnabled: (strategyId: string, nodeId: string) => void;
  runAutomatedCodeCheck: (strategyId: string) => Promise<boolean>;
  saveBacktestMetrics: (strategyId: string, metrics: StrategyBacktestMetrics) => void;

  deployStrategy: (input: {
    strategyId: string;
    mode: DeployMode;
    subAccountId: string;
    budgetUsd: number;
    maxLeverage: number;
    stopLossPct: number;
    maxDailyLossUsd: number;
    approvedVersion: string;
    durationHours: number;
  }) => { ok: boolean; error?: string };
  claimPaperBar: (deploymentId: string, closeAt: number) => boolean;
  pauseDeployment: (deploymentId: string) => void;
  resumeDeployment: (deploymentId: string) => void;
  deactivateDeployment: (deploymentId: string) => void;
  recordDeploymentTradeOpen: (deploymentId: string, summary: string) => void;
  recordDeploymentRealizedPnl: (deploymentId: string, realizedPnl: number, summary: string, filledAt: number) => void;

  createSubAccount: (name: string, allowFutures: boolean) => { ok: boolean; error?: string; id?: string };
  transferFunds: (
    direction: SubTransfer,
    subAccountId: string,
    amountUsd: number
  ) => { ok: boolean; error?: string };
  updatePermissions: (patch: Partial<Omit<AiPermissions, 'allowWithdraw'>>) => void;
  updateGuardrails: (patch: Partial<AiRiskGuardrails>) => void;
  toggleWhitelistSymbol: (symbol: SymbolCode) => void;
  triggerKillSwitch: (reason?: string) => void;
  resetKillSwitch: () => void;
}

const initialStrategies = createInitialStrategies();

export const useAiProStore = create<AiProState>()(
  persist(
    (set, get) => ({
      strategies: initialStrategies,
      activeStrategyId: initialStrategies[0].id,
      selectedNodeId: 'node-signal',
      chatMessages: [
        {
          id: 'msg-welcome-1',
          strategyId: initialStrategies[0].id,
          role: 'assistant',
          content:
            '欢迎来到 AIEX v2 · AI 策略工作室。\n你可以用自然语言描述交易思路，或直接点击右侧策略画布节点进行参数微调与批注。任何逻辑变更都会自动生成新版本，可检查、回测，并单独授权模拟运行；本预览未连接真实下单。',
          timestamp: Date.now() - 600_000,
        },
      ],
      deployments: [],
      permissions: INITIAL_PERMISSIONS,
      guardrails: INITIAL_GUARDRAILS,
      killSwitchActive: false,
      auditLogs: [],

      setActiveStrategy: (id) => set({ activeStrategyId: id, selectedNodeId: 'node-signal' }),
      setSelectedNode: (nodeId) => set({ selectedNodeId: nodeId }),

      cloneFromHub: (template, mode) => {
        const created = createStrategyFromTemplate(template);
        const now = Date.now();
        const introMsg: StrategyChatMessage = {
          id: `msg-${now}`,
          strategyId: created.id,
          role: 'assistant',
          content:
            mode === 'CUSTOMIZE'
              ? `已从「策略广场」导入 **${template.name}** 的独立副本（后续广场原策略更新不会影响你的副本）。\n\n核心逻辑：${template.summary}\n\n你可以直接告诉我想要修改的币种、杠杆、止损比例或触发条件。`
              : `已复制 **${template.name}** 到你的策略工作台（独立副本 ${created.version}）。请先运行「自动化代码检查」，确认画布参数与风控边界后即可部署模拟盘或接入 Toobit 实盘。`,
          timestamp: now,
        };
        set((state) => ({
          strategies: [created, ...state.strategies],
          activeStrategyId: created.id,
          selectedNodeId: 'node-signal',
          chatMessages: [...state.chatMessages, introMsg],
          auditLogs: prependLog(state.auditLogs, {
            id: `log-${now}`,
            timestamp: now,
            category: 'STRATEGY',
            severity: 'INFO',
            summary: `从策略广场复制独立策略：${created.name}`,
            detail: `初始版本 ${created.version} · ${created.symbol} ${created.interval}`,
          }),
        }));
        return created;
      },

      createStarterDraft: (kind) => {
        const created = createStrategyStarter(kind, `我的策略草稿 #${get().strategies.length + 1}`);
        const now = Date.now();
        set((state) => ({
          strategies: [created, ...state.strategies],
          activeStrategyId: created.id,
          selectedNodeId: 'node-signal',
          chatMessages: [
            ...state.chatMessages,
            {
              id: `msg-starter-${created.id}`,
              strategyId: created.id,
              role: 'assistant',
              content: kind === 'EXAMPLE'
                ? '已创建独立示例草稿。15 分钟 K 线收盘后，EMA20 上穿 EMA50 做多、下穿做空；有仓位时遇到反向交叉先平仓。可在画布修改参数并手动回测。未下单、未启用策略。'
                : '已创建独立草稿，画布里的参数只是可编辑起点。可直接点画布节点自行配置，或在这里描述标的、周期、开平仓条件与风险限制。未下单、未启用策略。',
              timestamp: now,
            },
          ],
        }));
        return created;
      },

      renameStrategy: (strategyId, name) => {
        const trimmed = name.trim();
        if (!trimmed) return;
        set((state) => ({
          strategies: state.strategies.map((s) =>
            s.id === strategyId ? { ...s, name: trimmed, updatedAt: Date.now() } : s
          ),
        }));
      },

      sendPromptToStrategy: (promptText, targetNodeId) => {
        const state = get();
        const current = state.strategies.find((s) => s.id === state.activeStrategyId);
        if (!current || !promptText.trim()) return;

        const now = Date.now();
        const userMsg: StrategyChatMessage = {
          id: `msg-u-${now}`,
          strategyId: current.id,
          role: 'user',
          content: promptText.trim(),
          timestamp: now,
          targetNodeId,
        };

        const { updated, changes, assistantReply } = compilePromptIntoStrategy(
          current,
          promptText,
          targetNodeId
        );

        const aiMsg: StrategyChatMessage = {
          id: `msg-a-${now + 1}`,
          strategyId: current.id,
          role: 'assistant',
          content: assistantReply,
          timestamp: now + 1,
          changes,
          targetNodeId,
        };

        set((prev) => ({
          strategies: prev.strategies.map((s) => (s.id === current.id ? (updated.version === s.version ? updated : { ...updated, backtestMetrics: undefined }) : s)),
          chatMessages: [...prev.chatMessages, userMsg, aiMsg],
          auditLogs: prependLog(prev.auditLogs, {
            id: `log-${now}`,
            timestamp: now,
            category: 'STRATEGY',
            severity: 'INFO',
            summary: `AI 对话更新策略 ${updated.name} → ${updated.version}`,
            detail: changes.join('；'),
          }),
        }));
      },

      updateNodeParam: (strategyId, nodeId, paramKey, value) => {
        const now = Date.now();
        set((state) => {
          const strategies = state.strategies.map((s) => {
            if (s.id !== strategyId) return s;
            const nextNodes = syncNodeSubtitles(
              s.nodes.map((n) =>
                n.id !== nodeId
                  ? n
                  : {
                      ...n,
                      params: n.params.map((p) => (p.key === paramKey ? { ...p, value } : p)),
                    }
              )
            );
            const dataNode = nextNodes.find((n) => n.id === 'node-data');
            const execNode = nextNodes.find((n) => n.id === 'node-exec');
            const nextSymbol =
              (dataNode?.params.find((p) => p.key === 'symbol')?.value as SymbolCode) ?? s.symbol;
            const nextInterval =
              (dataNode?.params.find((p) => p.key === 'interval')?.value as AiStrategy['interval']) ??
              s.interval;
            const nextMarket =
              (execNode?.params.find((p) => p.key === 'marketType')?.value as AiStrategy['marketType']) ??
              s.marketType;

            const nextVersionNum = s.versionNum + 1;
            const updated: AiStrategy = {
              ...s,
              symbol: nextSymbol,
              interval: nextInterval,
              marketType: nextMarket,
              versionNum: nextVersionNum,
              version: `v1.${nextVersionNum}`,
              needsReapproval: true,
              codeCheckStatus: 'IDLE',
              codeCheckLogs: [],
              backtestMetrics: undefined,
              nodes: nextNodes,
              updatedAt: now,
              pythonCode: '',
            };
            updated.pythonCode = generatePythonFromNodes(updated);
            return updated;
          });
          return { strategies };
        });
      },

      toggleNodeEnabled: (strategyId, nodeId) => {
        const now = Date.now();
        set((state) => ({
          strategies: state.strategies.map((s) => {
            if (s.id !== strategyId) return s;
            const nextNodes = syncNodeSubtitles(
              s.nodes.map((n) => (n.id === nodeId && n.optional ? { ...n, enabled: !n.enabled } : n))
            );
            const nextVersionNum = s.versionNum + 1;
            const updated: AiStrategy = {
              ...s,
              versionNum: nextVersionNum,
              version: `v1.${nextVersionNum}`,
              needsReapproval: true,
              codeCheckStatus: 'IDLE',
              nodes: nextNodes,
              updatedAt: now,
              pythonCode: '',
            };
            updated.pythonCode = generatePythonFromNodes(updated);
            return updated;
          }),
        }));
      },

      runAutomatedCodeCheck: async (strategyId) => {
        set((state) => ({
          strategies: state.strategies.map((s) =>
            s.id === strategyId
              ? {
                  ...s,
                  codeCheckStatus: 'CHECKING',
                  codeCheckLogs: ['[RUN] 正在校验策略参数与账户风控…'],
                }
              : s
          ),
        }));

        await new Promise((r) => setTimeout(r, 650));

        const strategy = get().strategies.find((s) => s.id === strategyId);
        if (!strategy) return false;

        const guardrails = get().guardrails;
        const execNode = strategy.nodes.find((n) => n.id === 'node-exec');
        const exitNode = strategy.nodes.find((n) => n.id === 'node-exit');
        const lev = Number(execNode?.params.find((p) => p.key === 'leverage')?.value ?? 1);
        const budget = Number(execNode?.params.find((p) => p.key === 'budgetUsd')?.value ?? 0);
        const sl = Number(exitNode?.params.find((p) => p.key === 'stopLossPct')?.value ?? 0);

        const logs: string[] = [
          '[NOTE] 本地参数检查，不执行生成的 Python 代码。',
        ];
        let failed = false;

        if (!guardrails.symbolWhitelist.includes(strategy.symbol)) {
          logs.push(`[FAIL] 标的 ${strategy.symbol} 不在当前风控白名单内`);
          failed = true;
        }
        if (lev > guardrails.maxLeverage) {
          logs.push(`[FAIL] 策略杠杆 ${lev}x 超出全局风控上限 ${guardrails.maxLeverage}x`);
          failed = true;
        }
        if (budget > guardrails.maxSingleOrderUsd) {
          logs.push(
            `[FAIL] 单笔预算 ${budget} USDT 超出全局单笔限额 ${guardrails.maxSingleOrderUsd} USDT`
          );
          failed = true;
        }
        if (execNode?.enabled && sl <= 0) {
          logs.push('[FAIL] 交易策略必须配置有效硬止损比例 (>0%)');
          failed = true;
        }

        if (!failed) {
          logs.push('[OK] 已核对交易币种、杠杆、单笔预算和止损配置');
          logs.push(
            '[NOTE] 本次检查仅验证当前参数，成交前会再次核对账户风控。'
          );
        }

        const now = Date.now();
        set((state) => ({
          strategies: state.strategies.map((s) =>
            s.id === strategyId
              ? {
                  ...s,
                  codeCheckStatus: failed ? 'FAILED' : 'PASSED',
                  codeCheckLogs: logs,
                  updatedAt: now,
                }
              : s
          ),
          auditLogs: prependLog(state.auditLogs, {
            id: `log-${now}`,
            timestamp: now,
            category: 'STRATEGY',
            severity: failed ? 'WARNING' : 'INFO',
            summary: `自动化代码检查${failed ? '未通过' : '通过'}：${strategy.name} (${strategy.version})`,
            detail: logs[logs.length - 1],
          }),
        }));

        return !failed;
      },

      saveBacktestMetrics: (strategyId, metrics) => {
        set((state) => ({
          strategies: state.strategies.map((s) =>
            s.id === strategyId ? { ...s, backtestMetrics: metrics } : s
          ),
        }));
      },

      deployStrategy: (input) => {
        const state = get();
        if (state.killSwitchActive) {
          return { ok: false, error: '全局紧急熔断已触发，请先在「AI 账户与风控」解除熔断后再部署' };
        }
        const strategy = state.strategies.find((s) => s.id === input.strategyId);
        if (!strategy) return { ok: false, error: '未找到目标策略' };
        if (input.mode !== 'PAPER') return { ok: false, error: '模拟引擎禁止实盘委托，请使用 Toobit 独立审批' };
        if (strategy.version !== input.approvedVersion) return { ok: false, error: '策略版本已变化，请重新审阅' };
        const paperRule = paperRuleFor(strategy);
        if (!state.guardrails.symbolWhitelist.includes(strategy.symbol)) {
          return { ok: false, error: strategy.symbol + ' 不在 AI 交易白名单内' };
        }
        if (!paperRule) {
          return { ok: false, error: '模拟只支持有效的合约 EMA 交叉规则与已启用的执行、退出节点' };
        }
        if (![input.budgetUsd, input.maxLeverage, input.stopLossPct, input.maxDailyLossUsd].every((n) => Number.isFinite(n) && n > 0)
            || !Number.isInteger(input.maxLeverage) || input.stopLossPct >= 100 ||
            input.maxDailyLossUsd > state.guardrails.maxDailyLossUsd || ![1, 8, 24].includes(input.durationHours)) {
          return { ok: false, error: '请核对授权时长、预算、杠杆与止损等风控边界' };
        }

        const activeCount = state.deployments.filter((d) => d.status !== 'DEACTIVATED').length;
        if (activeCount >= state.guardrails.maxConcurrentStrategies) {
          return {
            ok: false,
            error: `已达到同时运行策略上限（${state.guardrails.maxConcurrentStrategies} 个），请先停用现有策略`,
          };
        }

        if (strategy.marketType === 'USDS_M_FUTURES' && !state.permissions.allowFuturesTrading) {
          return { ok: false, error: '未开启「合约交易权限」，请前往账户风控授权' };
        }
        if (strategy.marketType === 'SPOT' && !state.permissions.allowSpotTrading) {
          return { ok: false, error: '未开启「现货交易权限」，请前往账户风控授权' };
        }
        if (input.maxLeverage > state.guardrails.maxLeverage) {
          return {
            ok: false,
            error: `杠杆 ${input.maxLeverage}x 超出全局风控上限 ${state.guardrails.maxLeverage}x`,
          };
        }
        if (input.budgetUsd > state.guardrails.maxSingleOrderUsd) {
          return {
            ok: false,
            error: `单笔预算 ${input.budgetUsd} USDT 超出全局单笔限额 ${state.guardrails.maxSingleOrderUsd} USDT`,
          };
        }

        const paper = usePaperStore.getState();
        if (dailyNet(paper.dailySettlement) <= -state.guardrails.maxDailyLossUsd) {
          return { ok: false, error: '今日已达账户亏损上限' };
        }
        const subAcc = paper.subAccounts.find((a) => a.id === input.subAccountId);
        if (!subAcc) return { ok: false, error: '请选择有效的专属 AI 策略子账户' };
        if (!subAcc.allowFutures || !state.permissions.futuresConfirmed) return { ok: false, error: '所选子账户或全局合约权限未授权' };
        if (subAcc.balanceUsd < input.budgetUsd / input.maxLeverage + input.budgetUsd * TAKER_FEE_RATE) {
          return {
            ok: false,
            error: `所选 AI 子账户可用余额不足（当前 ${subAcc.balanceUsd.toFixed(0)} U，不足以支付保证金和开仓费），请先划转资金`,
          };
        }

        const now = Date.now();
        const dep: StrategyDeployment = {
          id: `dep-${now}-${Math.random().toString(36).slice(2, 5)}`,
          strategyId: strategy.id,
          strategyName: strategy.name,
          strategyVersion: strategy.version,
          symbol: strategy.symbol,
          marketType: strategy.marketType,
          mode: input.mode,
          status: 'RUNNING',
          subAccountId: subAcc.id,
          budgetUsd: input.budgetUsd,
          maxLeverage: input.maxLeverage,
          stopLossPct: input.stopLossPct,
          maxDailyLossUsd: input.maxDailyLossUsd,
          pnlUsd: 0,
          tradesCount: 0,
          approvedAt: now,
          paperRule,
          authorizedUntil: now + input.durationHours * 3_600_000,
          updatedAt: now,
        };

        set((prev) => ({
          deployments: [dep, ...prev.deployments],
          strategies: prev.strategies.map((s) =>
            s.id === strategy.id ? { ...s, needsReapproval: false } : s
          ),
          auditLogs: prependLog(prev.auditLogs, {
            id: `log-${now}`,
            timestamp: now,
            category: 'DEPLOY',
            severity: 'INFO',
            summary: `人工审批通过并部署【模拟盘 PAPER】：${strategy.name} (${strategy.version})`,
            detail: `子账户 ${subAcc.name} · 预算 ${input.budgetUsd} U · 杠杆 ${input.maxLeverage}x · 止损 ${input.stopLossPct}%`,
          }),
        }));

        return { ok: true };
      },

      claimPaperBar: (deploymentId, closeAt) => {
        const state = get();
        const dep = state.deployments.find((d) => d.id === deploymentId);
        if (!dep || state.killSwitchActive || dep.status !== 'RUNNING' || dep.mode !== 'PAPER' || !dep.paperRule ||
            (dep.authorizedUntil ?? 0) <= Date.now() || closeAt <= (dep.lastProcessedBar ?? 0) || closeAt > Date.now() ||
            closeAt <= Math.max(dep.approvedAt, dep.resumedAt ?? 0)) return false;
        set({ deployments: state.deployments.map((d) => d.id === deploymentId ? { ...d, lastProcessedBar: closeAt } : d) });
        return true;
      },

      pauseDeployment: (deploymentId) => {
        const now = Date.now();
        const target = get().deployments.find((d) => d.id === deploymentId);
        if (target?.status !== 'RUNNING') return;
        set((state) => ({
          deployments: state.deployments.map((d) =>
            d.id === deploymentId ? { ...d, status: 'PAUSED', updatedAt: now } : d
          ),
          auditLogs: prependLog(state.auditLogs, {
            id: `log-${now}`,
            timestamp: now,
            category: 'DEPLOY',
            severity: 'INFO',
            summary: `已暂停策略：${target.strategyName}（代码停止，现有持仓与挂单保持不动）`,
          }),
        }));
      },

      resumeDeployment: (deploymentId) => {
        if (get().killSwitchActive) return;
        const now = Date.now();
        const target = get().deployments.find((d) => d.id === deploymentId);
        if (target?.status !== 'PAUSED' || target.mode !== 'PAPER' || !target.paperRule || (target.authorizedUntil ?? 0) <= now || currentDayPnl(target, now) <= -Math.min(target.maxDailyLossUsd, get().guardrails.maxDailyLossUsd)) return;
        set((state) => ({
          deployments: state.deployments.map((d) =>
            d.id === deploymentId ? { ...d, status: 'RUNNING', resumedAt: now, updatedAt: now } : d
          ),
          auditLogs: prependLog(state.auditLogs, {
            id: `log-${now}`,
            timestamp: now,
            category: 'DEPLOY',
            severity: 'INFO',
            summary: `已恢复运行策略：${target.strategyName}`,
          }),
        }));
      },

      deactivateDeployment: (deploymentId) => {
        const now = Date.now();
        const target = get().deployments.find((d) => d.id === deploymentId);
        if (!target) return;

        // 还原币安 AI Pro 规则：停用策略会停止代码、平掉该策略 AI 合约持仓并撤销 AI 挂单
        const paper = usePaperStore.getState();
        const tickers = useMarketStore.getState().tickers;
        paper.openOrders
          .filter(
            (o) =>
              o.deploymentId === deploymentId
          )
          .forEach((o) => paper.cancelOrder(o.id));
        paper.positions
          .filter(
            (p) =>
              p.deploymentId === deploymentId
          )
          .forEach((p) => {
            paper.requestClose(p.id, tickers[p.symbol]?.lastPrice, `停用策略 ${target.strategyName} 自动平仓`);
          });

        set((state) => ({
          deployments: state.deployments.map((d) =>
            d.id === deploymentId ? { ...d, status: 'DEACTIVATED', updatedAt: now } : d
          ),
          auditLogs: prependLog(state.auditLogs, {
            id: `log-${now}`,
            timestamp: now,
            category: 'DEPLOY',
            severity: 'WARNING',
            summary: `已停用策略：${target.strategyName}（自动平仓并撤销所有挂单）`,
            detail: usePaperStore.getState().positions.some(p => p.deploymentId === deploymentId)
              ? '等待行情恢复后平仓' : '已按成交结果结算至原交易账户',
          }),
        }));
      },

      recordDeploymentTradeOpen: (deploymentId, summary) => {
        const now = Date.now();
        set((state) => ({
          deployments: state.deployments.map((d) =>
            d.id === deploymentId ? { ...d, tradesCount: d.tradesCount + 1, updatedAt: now } : d
          ),
          auditLogs: prependLog(state.auditLogs, {
            id: `log-open-${now}`,
            timestamp: now,
            category: 'DEPLOY',
            severity: 'INFO',
            summary,
          }),
        }));
      },

      recordDeploymentRealizedPnl: (deploymentId, realizedPnl, summary, filledAt) => {
        const now = Date.now();
        const target = get().deployments.find((d) => d.id === deploymentId);
        if (!target) return;
        const day = utcDay(filledAt);
        const updateDaily = !target.dailyPnlDate || target.dailyPnlDate <= day;
        set((state) => ({
          deployments: state.deployments.map(d => d.id !== deploymentId ? d : {
            ...d, pnlUsd: +(d.pnlUsd + realizedPnl).toFixed(4), updatedAt: now,
            ...(updateDaily && { dailyPnlDate: day, dailyPnlUsd: +(currentDayPnl(d, filledAt) + realizedPnl).toFixed(4) }),
          }),
          auditLogs: prependLog(state.auditLogs, {
            id: `log-pnl-${now}`,
            timestamp: now,
            category: 'DEPLOY',
            severity: realizedPnl >= 0 ? 'INFO' : 'WARNING',
            summary,
            detail: `结算净盈亏 ${realizedPnl >= 0 ? '+' : ''}${realizedPnl.toFixed(2)} USDT`,
          }),
        }));
      },

      createSubAccount: (name, allowFutures) => {
        const { subAccounts } = usePaperStore.getState();
        if (subAccounts.length >= MAX_SUB_ACCOUNTS) {
          return { ok: false, error: `最多可创建 ${MAX_SUB_ACCOUNTS} 个子账户` };
        }
        const trimmed = name.trim();
        if (!trimmed || trimmed.length > 40 || ['主账户', 'AI 交易账户'].includes(trimmed)
            || subAccounts.some(a => a.name === trimmed)) {
          return { ok: false, error: '请输入 1–40 个字符的独立账户名称，避免重名' };
        }
        const created: AiSubAccount = {
          id: crypto.randomUUID?.() ?? 'sub-' + Date.now() + '-' + Math.random(), name: trimmed, createdAt: Date.now(),
          balanceUsd: 0, realizedPnlUsd: 0, allowFutures, allowWithdraw: false,
        };
        usePaperStore.setState({ subAccounts: [...subAccounts, created] });
        set(state => ({ auditLogs: prependLog(state.auditLogs, audit('TRANSFER', '创建子账户 · ' + trimmed)) }));
        return { ok: true, id: created.id };
      },

      setSubFutures: (id, enabled) => {
        const { subAccounts } = usePaperStore.getState();
        const account = subAccounts.find(a => a.id === id);
        if (!account || account.allowFutures === enabled) return;
        usePaperStore.setState({ subAccounts: subAccounts.map(a => a.id === id ? { ...a, allowFutures: enabled } : a) });
        const summary = account.name + (enabled ? ' · 已开启合约交易' : ' · 已关闭合约交易');
        set(state => ({ auditLogs: prependLog(state.auditLogs, audit('RISK', summary)) }));
      },

      transferFunds: (direction, id, amount) => usePaperStore.getState().transferSubFunds(direction, id, amount),

      updatePermissions: patch => {
        const previous = get().permissions;
        const next = { ...previous, ...patch, allowWithdraw: false as const };
        const labels = { allowMarketAnalysis: 'AI 行情研判', allowSpotTrading: '现货买入', allowStockTrading: '股票买入',
          allowFuturesTrading: '合约开仓', allowAutoRebalance: '自动调仓' };
        const changed = (Object.keys(labels) as (keyof typeof labels)[])
          .filter(key => previous[key] !== next[key])
          .map(key => labels[key] + (next[key] ? '已开启' : '已关闭'));
        set(state => ({
          permissions: next,
          auditLogs: prependLog(state.auditLogs, audit('RISK', '更新交易权限', changed.join(' · '))),
        }));
      },

      updateGuardrails: patch => {
        const state = get();
        const next = { ...state.guardrails, ...patch };
        const { maxSingleOrderUsd, maxDailyLossUsd, maxLeverage, maxPriceDeviationPct, maxConcurrentStrategies } = next;
        if (![maxSingleOrderUsd, maxDailyLossUsd, maxPriceDeviationPct].every(n => Number.isFinite(n) && n > 0)
            || maxSingleOrderUsd < 100 || maxDailyLossUsd < 50 || maxPriceDeviationPct < 0.2 || maxPriceDeviationPct > 5
            || !Number.isInteger(maxLeverage) || maxLeverage < 1 || maxLeverage > 20
            || !Number.isInteger(maxConcurrentStrategies) || maxConcurrentStrategies < 1 || maxConcurrentStrategies > MAX_CONCURRENT_STRATEGIES
            || maxConcurrentStrategies < state.deployments.filter(d => d.status !== 'DEACTIVATED').length
            || !next.symbolWhitelist.length) return;
        const detail = patch.symbolWhitelist
          ? '允许 AI 交易 · ' + next.symbolWhitelist.join('、')
          : `单笔 ${maxSingleOrderUsd} U · 日亏 ${maxDailyLossUsd} U · ${maxLeverage}x · 偏离 ${maxPriceDeviationPct}% · 最多 ${maxConcurrentStrategies} 个策略`;
        set({ guardrails: next, auditLogs: prependLog(state.auditLogs, audit('RISK', '更新账户风控', detail)) });
      },

      toggleWhitelistSymbol: symbol => {
        const { guardrails, updateGuardrails } = get();
        const list = guardrails.symbolWhitelist;
        updateGuardrails({ symbolWhitelist: list.includes(symbol) ? list.filter(s => s !== symbol) : [...list, symbol] });
      },

      triggerKillSwitch: (reason) => {
        const now = Date.now();
        // 绕过 LLM，直接通过引擎切断全部 AI 持仓与挂单
        const paper = usePaperStore.getState();
        const tickers = useMarketStore.getState().tickers;
        paper.openOrders
          .filter((o) => o.source === 'AI_AGENT')
          .forEach((o) => paper.cancelOrder(o.id));
        paper.positions
          .filter((p) => p.source === 'AI_AGENT')
          .forEach((p) => {
            paper.requestClose(p.id, tickers[p.symbol]?.lastPrice, '🚨 全局紧急熔断 Kill Switch 强平');
          });

        set((state) => ({
          killSwitchActive: true,
          deployments: state.deployments.map((d) =>
            d.status === 'RUNNING' ? { ...d, status: 'PAUSED', updatedAt: now } : d
          ),
          auditLogs: prependLog(state.auditLogs, {
            id: `log-ks-${now}`,
            timestamp: now,
            category: 'KILL_SWITCH',
            severity: 'CRITICAL',
            summary: `触发全局紧急熔断 Kill Switch（${reason || '用户手动触发'}）`,
            detail: usePaperStore.getState().positions.some(p => p.source === 'AI_AGENT')
              ? '已暂停策略并撤销 AI 挂单，部分持仓等待行情恢复后平仓' : '已暂停全部 AI 策略，平掉 AI 持仓并撤销 AI 挂单',
          }),
        }));
      },

      resetKillSwitch: () => {
        const now = Date.now();
        set((state) => ({
          killSwitchActive: false,
          auditLogs: prependLog(state.auditLogs, {
            id: `log-ks-rst-${now}`,
            timestamp: now,
            category: 'KILL_SWITCH',
            severity: 'WARNING',
            summary: '已手动解除全局紧急熔断（策略保持暂停，需逐一手动恢复）',
          }),
        }));
      },
    }),
    {
      name: 'aiex-v2-ai-pro-v1',
      partialize: (state) => ({
        strategies: state.strategies,
        activeStrategyId: state.activeStrategyId,
        chatMessages: state.chatMessages,
        deployments: state.deployments,

        permissions: state.permissions,
        guardrails: state.guardrails,
        killSwitchActive: state.killSwitchActive,
        auditLogs: state.auditLogs,
      }),
      merge: (persisted, current) => {
        const { subAccounts: legacy, mainAccountBalance: legacyBalance, ...p } =
          (persisted as Partial<AiProState> & { subAccounts?: AiSubAccount[]; mainAccountBalance?: number }) ?? {};
        const deployments = (p.deployments ?? []).filter(d => d.id !== 'dep-paper-default');
        // The old demo balances were never debited from the paper account.
        // Preserve user-created identities, but never credit fictitious funds.
        if (legacy?.length && !usePaperStore.getState().subAccounts.length) {
          const subAccounts = legacy
            .filter(a => !['sub-ai-01', 'sub-ai-02'].includes(a.id) || deployments.some(d => d.subAccountId === a.id))
            .map(({ id, name, createdAt, allowFutures }) => ({
              id, name, createdAt, allowFutures, balanceUsd: 0, realizedPnlUsd: 0, allowWithdraw: false as const,
            }));
          if (subAccounts.length) usePaperStore.setState({ subAccounts });
        }
        const cleanedMessages = (p.chatMessages ?? current.chatMessages).map((m) =>
          m.id === 'msg-welcome-1'
            ? {
                ...m,
                content:
                  '欢迎来到 AIEX v2 · AI 策略工作室。\n你可以用自然语言描述交易思路，或直接点击右侧策略画布节点进行参数微调与批注。任何逻辑变更都会自动生成新版本，可检查、回测，并单独授权模拟运行；本预览未连接真实下单。',
              }
            : m
        );
        return {
          ...current,
          ...p,
          deployments: deployments.map(d => (legacyBalance !== undefined || !d.paperRule) && d.status === 'RUNNING'
            ? { ...d, status: 'PAUSED' as const } : d),
          guardrails: { ...current.guardrails, ...p.guardrails },
          permissions: { ...current.permissions, ...p.permissions, allowWithdraw: false },
          auditLogs: (p.auditLogs ?? []).filter(log => !log.id.startsWith('log-init-')
            && !(legacy && log.category === 'TRANSFER' && log.summary.startsWith('手动划转'))),
          chatMessages: cleanedMessages,
        };
      },
    }
  )
);

// Loaded with the application, including when both strategy panels are closed.
connectAccountPolicy({
  read: useAiProStore.getState,
  quote: symbol => useMarketStore.getState().tickers[symbol]?.lastPrice,
  onReject: (symbol, reason) => {
    useAiProStore.setState(state => ({
      auditLogs: prependLog(state.auditLogs, audit('RISK', symbol + ' · 委托被拦截', reason, 'WARNING')),
    }));
  },
  onReset: () => useAiProStore.setState({ deployments: [], auditLogs: [audit('RISK', '已重置模拟账户')] }),
});

// 每次撮合只追加一笔成交。恢复已有流水时不重复入账。
const unsubscribePaper = usePaperStore.subscribe((state, previous) => {
  const trade = state.tradeHistory[0];
  if (trade && trade !== previous.tradeHistory[0] && trade.deploymentId && trade.realizedPnl !== undefined) {
    useAiProStore.getState().recordDeploymentRealizedPnl(
      trade.deploymentId, trade.realizedPnl,
      `策略平仓结算：${trade.strategyName ?? trade.symbol} (${trade.note ?? trade.action})`, trade.timestamp,
    );
  }
  const transfer = state.transfers[0];
  if (!transfer || transfer === previous.transfers[0]) return;
  useAiProStore.setState(ai => ({
    auditLogs: prependLog(ai.auditLogs, audit('TRANSFER', transferLabel(transfer), transfer.amount.toFixed(2) + ' USDT')),
  }));
});
if (import.meta.hot) import.meta.hot.dispose(unsubscribePaper);
