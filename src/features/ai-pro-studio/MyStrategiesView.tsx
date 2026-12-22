import { useState } from 'react';
import {
  AlertOctagon,
  ArrowUpRight,
  Pause,
  Play,
  PowerOff,
  Rocket,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
  Wallet,
  Workflow,
  XCircle,
} from 'lucide-react';
import {
  closeDeploymentPositions,
  executeDeploymentSignal,
} from '@/shared/ai-pro/aiProExecution';
import { useAiProStore } from '@/shared/ai-pro/aiProStore';
import type { AiStrategy, DeployMode, DeploymentStatus, StrategyDeployment } from '@/shared/ai-pro/types';
import { useMarketStore } from '@/shared/binance/marketStore';
import { openDesk } from '@/shared/layout/deskNavigation';
import { cn, formatPrice, formatSignedUsd, formatUsd } from '@/shared/lib/cn';
import { calcPositionMetrics, usePaperStore } from '@/shared/paper-engine/paperStore';
import { DeployApprovalModal } from './DeployApprovalModal';

interface MyStrategiesViewProps {
  marked: boolean;
  onEditStrategy: (strategyId: string) => void;
}

export function MyStrategiesView({ marked, onEditStrategy }: MyStrategiesViewProps) {
  const quota = useAiProStore(s => s.guardrails.maxConcurrentStrategies);
  const strategies = useAiProStore((s) => s.strategies);
  const deployments = useAiProStore((s) => s.deployments);
  const subAccounts = usePaperStore((s) => s.subAccounts);
  const killSwitchActive = useAiProStore((s) => s.killSwitchActive);
  const pauseDeployment = useAiProStore((s) => s.pauseDeployment);
  const resumeDeployment = useAiProStore((s) => s.resumeDeployment);
  const deactivateDeployment = useAiProStore((s) => s.deactivateDeployment);
  const runAutomatedCodeCheck = useAiProStore((s) => s.runAutomatedCodeCheck);

  const positions = usePaperStore((s) => s.positions);
  const tickers = useMarketStore((s) => s.tickers);
  const setActiveSymbol = useMarketStore((s) => s.setActiveSymbol);


  const [activeTab, setActiveTab] = useState<'DEPLOYED' | 'DRAFTS'>('DEPLOYED');
  const [statusFilter, setStatusFilter] = useState<'ALL' | DeploymentStatus>('ALL');
  const [modeFilter, setModeFilter] = useState<'ALL' | 'TRIAL' | DeployMode>('ALL');
  const [actionError, setActionError] = useState<string | null>(null);
  const [promoteStrategy, setPromoteStrategy] = useState<{ strategy: AiStrategy; source: StrategyDeployment } | null>(null);
  const [checking, setChecking] = useState<string>();
  const [manageLive, setManageLive] = useState(false);

  const activeDeployments = deployments.filter((d) => d.status !== 'DEACTIVATED');
  const draftStrategies = strategies
    .filter((s) => !deployments.some((d) => d.strategyId === s.id && d.status !== 'DEACTIVATED'))
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const runningCount = deployments.filter((d) => d.status === 'RUNNING').length;
  const trialCount = activeDeployments.filter(d => d.liveRehearsal).length;
  const paperCount = activeDeployments.filter((d) => d.mode === 'PAPER' && !d.liveRehearsal).length;
  const totalBudget = activeDeployments.reduce((acc, d) => acc + d.budgetUsd, 0);
  const totalRealizedPnl = deployments.reduce((acc, d) => acc + d.pnlUsd, 0);

  const totalUnrealizedPnl = positions
    .filter((p) => Boolean(p.deploymentId))
    .reduce((acc, pos) => {
      const px = tickers[pos.symbol]?.lastPrice || pos.entryPrice;
      return acc + calcPositionMetrics(pos, px).unrealizedPnl;
    }, 0);

  const filteredDeployments = deployments.filter((d) => {
    if (statusFilter !== 'ALL' && d.status !== statusFilter) return false;
    if (modeFilter !== 'ALL' && (d.liveRehearsal ? 'TRIAL' : d.mode) !== modeFilter) return false;
    return true;
  });

  function handleManualOpen(depId: string, side: 'LONG' | 'SHORT') {
    setActionError(null);
    const res = executeDeploymentSignal(depId, side);
    if (!res.ok && res.error) {
      setActionError(res.error);
    }
  }

  async function handlePromoteToLive(source: StrategyDeployment) {
    if (checking) return;
    setActionError(null);
    setChecking(source.id);
    try {
      const ok = await runAutomatedCodeCheck(source.strategyId);
      const strategy = useAiProStore.getState().strategies.find((s) => s.id === source.strategyId);
      if (!strategy || strategy.version !== source.strategyVersion) {
        setActionError('策略版本已更新或不存在，请从工作室重新核对并审批。');
      } else if (!ok) {
        setActionError(strategy.codeCheckLogs.find((line) => line.startsWith('[FAIL]')) ?? '策略检查未通过，请检查画布与账户风控。');
      } else {
        setPromoteStrategy({ strategy, source });
      }
    } finally {
      setChecking(undefined);
    }
  }

  function handlePauseAllRunning() {
    deployments.filter((d) => d.status === 'RUNNING').forEach((d) => pauseDeployment(d.id));
  }

  function handleCloseAllStrategyPositions() {
    deployments.forEach((d) => closeDeploymentPositions(d.id, '策略管理中心批量平仓'));
  }

  return (
    <div className="grid gap-4">
      {/* 顶部策略管理中心 KPI 概览 */}
      <div className="grid grid-cols-2 gap-3 rounded-xl border border-border bg-card p-4 @[820px]/studio:grid-cols-5 font-tabular">
        <div>
          <div className="text-[11px] text-muted-foreground">策略部署配额</div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="text-lg font-bold text-foreground">
              {activeDeployments.length} / {quota}
            </span>
            <span className="text-[10px] text-buy">{runningCount} 运行中</span>
          </div>
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div
              className={cn(
                'h-full rounded-full transition-all',
                activeDeployments.length >= quota ? 'bg-sell' : 'bg-buy'
              )}
              style={{
                width: `${Math.min(100, (activeDeployments.length / quota) * 100)}%`,
              }}
            />
          </div>
        </div>

        <div>
          <div className="text-[11px] text-muted-foreground">运行环境</div>
          <div className="mt-1 text-base font-bold text-foreground font-tabular">
            <span className="text-foreground">{paperCount + trialCount} 模拟</span>
            <span className="mx-1 text-muted-foreground">/</span>
            <button type="button" className="cursor-pointer text-sm text-warning hover:underline" disabled={!strategies.length} onClick={() => setManageLive(true)}>Toobit 实盘 ↗</button>
          </div>
          <div className="mt-0.5 text-[10px] text-muted-foreground">实盘余额与仓位单独查询</div>
        </div>

        <div>
          <div className="text-[11px] text-muted-foreground">活跃策略总预算</div>
          <div className="mt-1 text-base font-bold text-foreground">{formatUsd(totalBudget)} U</div>
          <div className="mt-0.5 text-[10px] text-muted-foreground">按子账户隔离管控</div>
        </div>

        <div>
          <div className="text-[11px] text-muted-foreground">策略未实现盈亏</div>
          <div
            className={cn(
              'mt-1 text-base font-bold',
              totalUnrealizedPnl >= 0 ? 'text-buy' : 'text-sell'
            )}
          >
            {formatSignedUsd(totalUnrealizedPnl)} U
          </div>
          <div className="mt-0.5 text-[10px] text-muted-foreground">与主界面实时同步</div>
        </div>

        <div>
          <div className="text-[11px] text-muted-foreground">策略累计已结算盈亏</div>
          <div
            className={cn(
              'mt-1 text-base font-bold',
              totalRealizedPnl >= 0 ? 'text-buy' : 'text-sell'
            )}
          >
            {formatSignedUsd(totalRealizedPnl)} U
          </div>
          <div className="mt-0.5 text-[10px] text-muted-foreground">含历史已停用策略</div>
        </div>
      </div>

      {/* 主 Tab（已部署策略 / 策略草稿） + 筛选与批量控制栏 */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-3.5 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center rounded-lg bg-muted p-0.5 font-tabular">
            <button
              type="button"
              onClick={() => setActiveTab('DEPLOYED')}
              className={cn(
                'rounded-md px-3 py-1 text-xs font-semibold transition-colors cursor-pointer',
                activeTab === 'DEPLOYED'
                  ? 'bg-card text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              已部署策略 ({deployments.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('DRAFTS')}
              className={cn(
                'rounded-md px-3 py-1 text-xs font-semibold transition-colors cursor-pointer',
                activeTab === 'DRAFTS'
                  ? 'bg-card text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              策略草稿 ({draftStrategies.length})
            </button>
          </div>

          {activeTab === 'DEPLOYED' && (
            <>
              <div className="hidden h-4 w-px bg-border sm:block" />
              <div className="inline-flex items-center rounded-lg bg-muted p-0.5">
                {(
                  [
                    { id: 'ALL', label: '全部状态' },
                    { id: 'RUNNING', label: '运行中' },
                    { id: 'PAUSED', label: '已暂停' },
                    { id: 'DEACTIVATED', label: '已停用' },
                  ] as const
                ).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setStatusFilter(s.id)}
                    className={cn(
                      'rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer',
                      statusFilter === s.id
                        ? 'bg-card text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {s.label}
                  </button>
                ))}
              </div>

              <div className="inline-flex items-center rounded-lg bg-muted p-0.5">
                {(
                  [
                    { id: 'ALL', label: '全部模式' },
                    ...(deployments.some(d => d.liveRehearsal) ? [{ id: 'TRIAL' as const, label: '历史演练' }] : []),
                    { id: 'PAPER', label: '模拟盘 PAPER' },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setModeFilter(m.id)}
                    className={cn(
                      'rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer',
                      modeFilter === m.id
                        ? 'bg-card text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>

        <div className="flex items-center gap-2">
          {runningCount > 0 && (
            <button
              type="button"
              onClick={handlePauseAllRunning}
              className="inline-flex items-center gap-1 rounded-lg border border-border bg-muted px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-secondary cursor-pointer"
            >
              <Pause className="h-3 w-3 text-warning" />
              暂停全部模拟 ({runningCount})
            </button>
          )}
          {positions.some((p) => Boolean(p.deploymentId)) && (
            <button
              type="button"
              onClick={handleCloseAllStrategyPositions}
              className="inline-flex items-center gap-1 rounded-lg bg-sell/15 px-2.5 py-1 text-[11px] font-medium text-sell ring-1 ring-sell/30 hover:bg-sell/25 cursor-pointer"
            >
              <XCircle className="h-3 w-3" />
              批量平仓模拟持仓
            </button>
          )}
        </div>
      </div>

      {actionError && (
        <div role="alert" className="rounded-lg border border-sell/40 bg-sell/10 px-3.5 py-2 text-xs text-sell">
          {actionError}
        </div>
      )}

      {killSwitchActive && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-sell/40 bg-sell/10 px-4 py-2.5 text-xs text-sell">
          <span className="flex items-center gap-2 font-medium">
            <AlertOctagon className="h-4 w-4" />
            全局紧急熔断 Kill Switch 已激活：已暂停模拟策略并禁止实盘新开仓。交易所持仓和已发订单请在 Toobit 核对。
          </span>
          <button
            type="button"
            onClick={() => openDesk('riskCenter')}
            className="rounded-md bg-sell px-2.5 py-1 text-xs font-semibold text-sell-foreground cursor-pointer"
          >
            前往风控中心
          </button>
        </div>
      )}

      {activeTab === 'DRAFTS' ? (
        draftStrategies.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-border p-10 text-center">
            <Workflow className="mb-2 h-8 w-8 text-muted-foreground/50" />
            <p className="text-xs font-medium text-foreground">暂无未部署的策略草稿</p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              可在「我的交易策略」新建策略并保存草稿。
            </p>
          </div>
        ) : (
          <div className="rounded-xl border border-border bg-card overflow-hidden">
            <div className="divide-y divide-border/70">
              {draftStrategies.map((draft) => (
                <div
                  key={draft.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs hover:bg-muted/20"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate font-semibold text-foreground">{draft.name}</span>
                      <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground font-tabular">
                        {draft.version}
                      </span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground font-tabular">
                      <span>{draft.symbol}</span>
                      <span>·</span>
                      <span>{draft.interval}</span>
                      <span>·</span>
                      <span>保存于 {new Date(draft.updatedAt).toLocaleTimeString()}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onEditStrategy(draft.id)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-border bg-muted/40 px-3 py-1.5 text-xs font-medium text-foreground hover:border-ring hover:text-foreground cursor-pointer"
                  >
                    <Workflow className="h-3.5 w-3.5 text-foreground" />
                    继续编辑画布
                  </button>
                </div>
              ))}
            </div>
          </div>
        )
      ) : filteredDeployments.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-border p-10 text-center">
          <ShieldAlert className="mb-2 h-8 w-8 text-muted-foreground/50" />
          <p className="text-xs font-medium text-foreground">
            {deployments.length === 0 ? '暂无已部署的 AI 策略' : '当前筛选条件下没有策略'}
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            请检查筛选条件或前往工作室审批部署。
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 @[940px]/studio:grid-cols-2">
          {filteredDeployments.map((dep) => {
            const sub = subAccounts.find((a) => a.id === dep.subAccountId);
            const livePositions = positions.filter((p) => p.deploymentId === dep.id);
            const liveUnrealizedPnl = livePositions.reduce((sum, pos) => {
              const px = tickers[pos.symbol]?.lastPrice || pos.entryPrice;
              return sum + calcPositionMetrics(pos, px).unrealizedPnl;
            }, 0);

            return (
              <div
                key={dep.id}
                className={cn(
                  'rounded-xl border border-border bg-card p-4 transition-opacity',
                  dep.status === 'DEACTIVATED' && 'opacity-55'
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={cn(
                          'rounded px-1.5 py-0.5 text-[10px] font-semibold',
                          dep.liveRehearsal || dep.mode === 'LIVE'
                            ? 'bg-warning/15 text-warning ring-1 ring-warning/30'
                            : 'bg-secondary text-foreground ring-1 ring-border'
                        )}
                      >
                        {dep.liveRehearsal ? '历史演练 · 模拟资金' : dep.mode === 'LIVE' ? '历史演示 LIVE · 未接实盘' : '模拟盘 PAPER'}
                      </span>
                      <span
                        className={cn(
                          'rounded px-1.5 py-0.5 text-[10px] font-medium',
                          dep.status === 'RUNNING' && 'bg-buy/15 text-buy',
                          dep.status === 'PAUSED' && 'bg-warning/15 text-warning',
                          dep.status === 'DEACTIVATED' && 'bg-muted text-muted-foreground'
                        )}
                      >
                        {dep.status === 'RUNNING'
                          ? '运行中'
                          : dep.status === 'PAUSED'
                            ? '已暂停（保留仓位和委托）'
                            : livePositions.length ? '已停用（等待行情平仓）' : '已停用（已平仓撤单）'}
                      </span>
                      <span className="text-[11px] text-muted-foreground font-tabular">
                        {dep.strategyVersion}
                      </span>
                    </div>
                    <div className={cn("mt-1 rounded p-1 text-[11px] text-muted-foreground", marked && "border border-dashed border-sell")} data-review="deployment-status">
                      {dep.paperRule ? `EMA${dep.paperRule.fast}/${dep.paperRule.slow} · ${dep.paperRule.interval} 收盘 · 授权至 ${new Date(dep.authorizedUntil ?? 0).toLocaleString()}` : '旧版实例无新授权；可停用，不会自动开仓。'}
                    </div>
                    <h3 className="mt-1.5 text-sm font-semibold text-foreground">
                      {dep.strategyName}
                    </h3>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                      <Wallet className="h-3 w-3" />
                      <span>{sub?.name ?? dep.subAccountId}</span>
                    </div>
                  </div>

                  <div className="text-right font-tabular">
                    <div className="text-[10px] text-muted-foreground">已结算 / 实时浮盈</div>
                    <div
                      className={cn(
                        'text-sm font-bold',
                        dep.pnlUsd >= 0 ? 'text-buy' : 'text-sell'
                      )}
                    >
                      {formatSignedUsd(dep.pnlUsd)} U
                    </div>
                    {livePositions.length > 0 && (
                      <div
                        className={cn(
                          'text-[11px] font-medium',
                          liveUnrealizedPnl >= 0 ? 'text-buy' : 'text-sell'
                        )}
                      >
                        浮盈 {formatSignedUsd(liveUnrealizedPnl)} U
                      </div>
                    )}
                  </div>
                </div>

                <div className="mt-3 grid grid-cols-2 @[510px]/studio:grid-cols-4 gap-2 rounded-lg bg-muted/50 p-2.5 text-[11px] font-tabular">
                  <div>
                    <div className="text-muted-foreground">标的 / 杠杆</div>
                    <div className="font-medium text-foreground">
                      {dep.symbol} · {dep.maxLeverage}x
                    </div>
                  </div>
                  <div>
                    <div className="text-muted-foreground">分配预算</div>
                    <div className="font-medium text-foreground">{formatUsd(dep.budgetUsd)} U</div>
                  </div>
                  <div>
                    <div className="text-muted-foreground">硬止损 / 日熔断</div>
                    <div className="font-medium text-foreground">
                      -{dep.stopLossPct}% / {dep.maxDailyLossUsd}U
                    </div>
                  </div>
                  <div>
                    <div className="text-muted-foreground">已执行开仓</div>
                    <div className="font-medium text-foreground">{dep.tradesCount} 笔</div>
                  </div>
                </div>

                {/* 交易台实时联动持仓明细 */}
                {livePositions.length > 0 && (
                  <div className="mt-2.5 space-y-1.5 rounded-lg border border-ring bg-secondary p-2.5 text-[11px] font-tabular">
                    <div className="flex items-center justify-between text-[10px] font-semibold text-foreground">
                      <span>交易台实时持仓（与主界面 Positions 同步）</span>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveSymbol(dep.symbol);
                          openDesk('chart');
                        }}
                        className="inline-flex items-center gap-0.5 hover:underline cursor-pointer"
                      >
                        前往交易台查看
                        <ArrowUpRight className="h-3 w-3" />
                      </button>
                    </div>
                    {livePositions.map((pos) => {
                      const markPx = tickers[pos.symbol]?.lastPrice || pos.entryPrice;
                      const { unrealizedPnl, roePercent } = calcPositionMetrics(pos, markPx);
                      return (
                        <div
                          key={pos.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded bg-card/80 px-2 py-1.5"
                        >
                          <div className="flex items-center gap-1.5">
                            <span
                              className={cn(
                                'rounded px-1 py-0.5 text-[10px] font-bold',
                                pos.side === 'LONG'
                                  ? 'bg-buy/15 text-buy'
                                  : 'bg-sell/15 text-sell'
                              )}
                            >
                              {pos.side === 'LONG' ? '多' : '空'} {pos.leverage}x
                            </span>
                            <span className="font-medium text-foreground">
                              {pos.size} {pos.symbol.replace('USDT', '')}
                            </span>
                            <span className="text-muted-foreground">
                              @ {formatPrice(pos.entryPrice, pos.symbol)}
                            </span>
                          </div>
                          <div
                            className={cn(
                              'font-semibold',
                              unrealizedPnl >= 0 ? 'text-buy' : 'text-sell'
                            )}
                          >
                            {formatSignedUsd(unrealizedPnl)} U ({roePercent >= 0 ? '+' : ''}
                            {roePercent.toFixed(1)}%)
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                  {/* 左侧：开/平仓 & 迭代入口 */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onEditStrategy(dep.strategyId)}
                      className="inline-flex items-center gap-1 rounded-lg border border-border bg-muted px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-secondary cursor-pointer"
                      title="在可视化策略画布中编辑并迭代此策略"
                    >
                      <Workflow className="h-3.5 w-3.5 text-foreground" />
                      编辑画布
                    </button>

                    {dep.status === 'RUNNING' && dep.mode === 'PAPER' && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleManualOpen(dep.id, 'LONG')}
                          className="inline-flex items-center gap-1 rounded-lg bg-buy/15 px-2.5 py-1.5 text-xs font-medium text-buy ring-1 ring-buy/30 hover:bg-buy/25 cursor-pointer"
                        >
                          <TrendingUp className="h-3.5 w-3.5" />
                          开多
                        </button>
                        <button
                          type="button"
                          onClick={() => handleManualOpen(dep.id, 'SHORT')}
                          className="inline-flex items-center gap-1 rounded-lg bg-sell/15 px-2.5 py-1.5 text-xs font-medium text-sell ring-1 ring-sell/30 hover:bg-sell/25 cursor-pointer"
                        >
                          <TrendingDown className="h-3.5 w-3.5" />
                          开空
                        </button>
                      </>
                    )}

                    {livePositions.length > 0 && (
                      <button
                        type="button"
                        onClick={() => closeDeploymentPositions(dep.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-warning/40 bg-warning/10 px-2.5 py-1.5 text-xs font-medium text-warning hover:bg-warning/20 cursor-pointer"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        平仓
                      </button>
                    )}
                  </div>

                  {/* 右侧：转实盘 & 生命周期控制 */}
                  {dep.status !== 'DEACTIVATED' && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {dep.mode === 'PAPER' && !dep.liveRehearsal && (
                        <button
                          type="button"
                          disabled={!!checking || killSwitchActive}
                          onClick={() => void handlePromoteToLive(dep)}
                          className="inline-flex items-center gap-1 rounded-lg bg-warning/15 px-2.5 py-1.5 text-xs font-semibold text-warning ring-1 ring-warning/30 hover:bg-warning/25 cursor-pointer"
                          title="核对 Toobit 真实账户和策略参数"
                        >
                          <Rocket className="h-3.5 w-3.5" />
                          {checking === dep.id ? '检查中…' : '接入 Toobit 实盘'}
                        </button>
                      )}

                      {dep.status === 'RUNNING' ? (
                        <button
                          type="button"
                          onClick={() => pauseDeployment(dep.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-border bg-muted px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-secondary cursor-pointer"
                        >
                          <Pause className="h-3.5 w-3.5 text-warning" />
                          暂停
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={dep.mode !== 'PAPER' || killSwitchActive || !dep.paperRule || (dep.authorizedUntil ?? 0) <= Date.now()}
                          onClick={() => resumeDeployment(dep.id)}
                          className="inline-flex items-center gap-1 rounded-lg bg-buy/15 px-2.5 py-1.5 text-xs font-medium text-buy ring-1 ring-buy/30 hover:bg-buy/25 disabled:opacity-40 cursor-pointer"
                        >
                          <Play className="h-3.5 w-3.5" />
                          恢复
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => { deactivateDeployment(dep.id); }}
                        className="inline-flex items-center gap-1 rounded-lg bg-sell/15 px-2.5 py-1.5 text-xs font-medium text-sell ring-1 ring-sell/30 hover:bg-sell/25 cursor-pointer"
                      >
                        <PowerOff className="h-3.5 w-3.5" />
                        停用
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {promoteStrategy && (
        <DeployApprovalModal
          strategy={promoteStrategy.strategy}
          source={promoteStrategy.source}
          onClose={() => setPromoteStrategy(null)}
        />
      )}
      {manageLive && strategies[0] && (
        <DeployApprovalModal strategy={strategies[0]} manageOnly onClose={() => setManageLive(false)} />
      )}
    </div>
  );
}
