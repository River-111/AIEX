import { TAKER_FEE_RATE, usePaperStore } from '@/shared/paper-engine/paperStore';
import { useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Lock,
  Play,
  Plus,
  Rocket,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { useAiProStore } from '@/shared/ai-pro/aiProStore';
import { paperRuleFor } from '@/shared/ai-pro/paperSignal';
import type { AiStrategy } from '@/shared/ai-pro/types';
import { openDesk } from '@/shared/layout/deskNavigation';
import { cn, formatUsd } from '@/shared/lib/cn';
import { DeployApprovalModal } from './DeployApprovalModal';
import type { StrategyExecutionType } from './StepCreateStrategy';

interface StepDeployApprovalProps {
  strategy: AiStrategy;
  executionType: StrategyExecutionType;
  onBackToBacktest: () => void;
  onDeployed: () => void;
}

export function StepDeployApproval({
  strategy,
  executionType,
  onBackToBacktest,
  onDeployed,
}: StepDeployApprovalProps) {
  const subAccounts = usePaperStore((s) => s.subAccounts);
  const guardrails = useAiProStore((s) => s.guardrails);
  const deployments = useAiProStore((s) => s.deployments);
  const deployStrategy = useAiProStore((s) => s.deployStrategy);
  const createSubAccount = useAiProStore((s) => s.createSubAccount);


  const execNode = strategy.nodes.find((n) => n.id === 'node-exec');
  const exitNode = strategy.nodes.find((n) => n.id === 'node-exit');
  const filterNode = strategy.nodes.find((n) => n.id === 'node-ai-filter');

  const [live, setLive] = useState(false);
  const [durationHours, setDurationHours] = useState(executionType === 'ONE_SHOT' ? 24 : 8);
  const [subAccountId, setSubAccountId] = useState(
    subAccounts.find(a => a.allowFutures && a.balanceUsd > 0)?.id ?? subAccounts[0]?.id ?? ''
  );
  const [budgetUsd, setBudgetUsd] = useState(
    Number(execNode?.params.find((p) => p.key === 'budgetUsd')?.value ?? 1500)
  );
  const [maxLeverage, setMaxLeverage] = useState(
    Number(execNode?.params.find((p) => p.key === 'leverage')?.value ?? 5)
  );
  const [stopLossPct, setStopLossPct] = useState(
    Number(exitNode?.params.find((p) => p.key === 'stopLossPct')?.value ?? 2.0)
  );
  const [maxDailyLossUsd, setMaxDailyLossUsd] = useState(
    Number(filterNode?.params.find((p) => p.key === 'maxDailyLossUsd')?.value ?? 600)
  );

  const isFutures = strategy.marketType === 'USDS_M_FUTURES';
  const [futuresSecondConfirm, setFuturesSecondConfirm] = useState(!isFutures);
  const [explicitApproved, setExplicitApproved] = useState(false);
  const [newSubName, setNewSubName] = useState('');
  const [creatingSub, setCreatingSub] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submitted = useRef(false);

  const selectedSub = subAccounts.find((a) => a.id === subAccountId);
  const rule = paperRuleFor(strategy);
  const metrics = strategy.backtestMetrics;

  const estNotional = budgetUsd;
  const margin = isFutures && maxLeverage <= 0 ? 0 : estNotional / (isFutures ? maxLeverage : 1);
  const estimatedFee = estNotional * TAKER_FEE_RATE;
  const estMaxSingleLossUsd = (estNotional * stopLossPct) / 100;
  const subRunningCount = deployments.filter(
    (d) => d.subAccountId === subAccountId && d.status !== 'DEACTIVATED'
  ).length;

  function handleQuickCreateSub() {
    const res = createSubAccount(
      newSubName.trim() || `AI 策略子账户 #0${subAccounts.length + 1}`,
      isFutures
    );
    if (res.ok && res.id) {
      setSubAccountId(res.id);
      setExplicitApproved(false);
      setNewSubName('');
      setCreatingSub(false);
    } else if (res.error) {
      setError(res.error);
    }
  }

  function applyBalanceRatio(ratio: number) {
    if (!selectedSub) return;
    const val = Math.max(50, Math.floor((selectedSub.balanceUsd * ratio) / 10) * 10);
    setBudgetUsd(Math.min(val, guardrails.maxSingleOrderUsd));
    setExplicitApproved(false);
  }

  function handleSubmit() {
    if (submitted.current) return;
    setError(null);
    if (isFutures && !futuresSecondConfirm) {
      setError('合约交易属于高风险操作，请先勾选合约权限二次确认');
      return;
    }
    if (!explicitApproved) {
      setError('请先勾选显式风险告知与人工审批确认');
      return;
    }
    submitted.current = true;
    const res = deployStrategy({
      strategyId: strategy.id,
      approvedVersion: strategy.version,
      durationHours,
      mode: 'PAPER',
      subAccountId,
      budgetUsd,
      maxLeverage,
      stopLossPct,
      maxDailyLossUsd,
    });
    if (!res.ok) {
      submitted.current = false;
      setError(res.error ?? '部署失败');
      return;
    }
    onDeployed();
  }

  return (
    <div className="mx-auto max-w-[1160px]">
      {live && <DeployApprovalModal strategy={strategy} onClose={() => setLive(false)} />}
      <div className="grid items-start gap-4 @[890px]/studio:grid-cols-[minmax(0,1fr)_340px]">
        {/* 左侧：配置表单 */}
        <div className="min-w-0 space-y-6 rounded-xl border border-border bg-card p-5 text-xs">
          {/* 1. 运行模式 */}
          <section>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-semibold text-foreground">
                运行模式
              </span>
              <span className="text-[11px] text-muted-foreground">
                模拟与实盘账户隔离
              </span>
            </div>
            <div className="grid grid-cols-1 gap-2.5 @[590px]/studio:grid-cols-2">
              <button
                type="button"
                onClick={() => {
                  setExplicitApproved(false);
                  setFuturesSecondConfirm(!isFutures);
                  setLive(false);
                  setError(null);
                }}
                className={cn(
                  'rounded-xl border p-3.5 text-left transition-all cursor-pointer',
                  !live
                    ? 'border-foreground/60 bg-secondary'
                    : 'border-border bg-muted/30 hover:border-ring'
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                    <Play className="h-3.5 w-3.5 text-buy" />
                    模拟盘 (Paper Trading)
                  </span>
                  <span className="rounded bg-buy/15 px-1.5 py-0.5 text-[10px] font-medium text-buy">
                    推荐
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  使用子账户可用余额，可暂停或停用。
                </p>
              </button>

              <button
                type="button"
                onClick={() => {
                  setExplicitApproved(false);
                  setFuturesSecondConfirm(!isFutures);
                  setLive(true);
                  setError(null);
                }}
                className={cn(
                  'rounded-xl border p-3.5 text-left transition-all cursor-pointer',
                  live
                    ? 'border-foreground/60 bg-secondary'
                    : 'border-border bg-muted/30 hover:border-ring'
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-warning">
                    <Rocket className="h-3.5 w-3.5" />
                    Toobit 实盘
                  </span>
                  <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                    真实资金
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  连接独立账户，核对实盘委托或授权一次 EMA 开仓。
                </p>
              </button>
            </div>
          </section>

          {/* 2. 选择执行账户 */}
          <section>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-semibold text-foreground">
                执行子账户
              </span>
              <button
                type="button"
                onClick={() => setCreatingSub((v) => !v)}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-foreground hover:underline cursor-pointer"
              >
                <Plus className="h-3 w-3" />
                新建子账户
              </button>
            </div>

            {creatingSub && (
              <div className="mb-2.5 flex gap-2">
                <input
                  value={newSubName}
                  onChange={(e) => setNewSubName(e.target.value)}
                  placeholder="输入子账户名称，如 AI 趋势子账户 #03"
                  className="min-w-0 flex-1 rounded-lg border border-input bg-muted px-3 py-1.5 text-xs text-foreground"
                />
                <button
                  type="button"
                  onClick={handleQuickCreateSub}
                  className="rounded-lg bg-secondary px-3 py-1.5 text-xs font-medium text-foreground hover:bg-accent cursor-pointer"
                >
                  创建
                </button>
              </div>
            )}

            <select
              aria-label="执行子账户"
              value={subAccountId}
              onChange={(e) => {
                setSubAccountId(e.target.value);
                setExplicitApproved(false);
              }}
              className="w-full rounded-lg border border-input bg-muted px-3 py-2 text-xs text-foreground font-tabular"
            >
              {!subAccountId && <option value="">请选择或新建子账户</option>}
              {subAccounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name} · 可用余额 {formatUsd(acc.balanceUsd)} USDT
                </option>
              ))}
            </select>

            {selectedSub ? (
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/50 px-3 py-2 text-[11px]">
                <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                  <Lock className={cn('h-3.5 w-3.5', selectedSub.allowFutures ? 'text-buy' : 'text-warning')} />
                  {selectedSub.allowFutures ? '已授权合约' : '合约权限关闭'} · 已部署 {subRunningCount} 个策略
                </span>
                <button
                  type="button"
                  onClick={() => openDesk('riskCenter')}
                  className="inline-flex items-center gap-1 font-medium text-foreground hover:underline cursor-pointer"
                >
                  <Wallet className="h-3 w-3" />
                  管理账户与划转
                </button>
              </div>
            ) : (
              <button type="button" onClick={() => openDesk('riskCenter')} className="mt-2 text-muted-foreground hover:text-foreground hover:underline">
                前往账户风控创建子账户并划转资金
              </button>
            )}
          </section>

          {/* 3. 资金、杠杆与运行时长 */}
          <section>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-semibold text-foreground">
                资金与执行参数
              </span>
              <span className="text-[11px] text-muted-foreground font-tabular">
                全局上限：单笔 ≤ {guardrails.maxSingleOrderUsd} U / 杠杆 ≤ {guardrails.maxLeverage}x
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 @[590px]/studio:grid-cols-2 font-tabular">
              <div className="rounded-xl border border-border bg-muted/30 p-3">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="text-[11px] text-muted-foreground">
                    单笔名义预算 (USDT)
                  </span>
                  <div className="flex gap-1">
                    {[0.1, 0.25, 0.5].map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => applyBalanceRatio(r)}
                        className="rounded bg-card px-1.5 py-0.5 text-[10px] text-muted-foreground ring-1 ring-border hover:text-foreground cursor-pointer"
                      >
                        {r * 100}%
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  type="number"
                  min={10}
                  max={guardrails.maxSingleOrderUsd}
                  step={50}
                  value={budgetUsd}
                  onChange={(e) => {
                    setBudgetUsd(Number(e.target.value));
                    setExplicitApproved(false);
                  }}
                  className="mt-1.5 w-full rounded-lg border border-input bg-card px-2.5 py-1.5 text-xs text-foreground"
                />
              </div>

              <div className="rounded-xl border border-border bg-muted/30 p-3">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="text-[11px] text-muted-foreground">杠杆倍数</span>
                  <span className="text-[11px] text-muted-foreground">逐仓模拟</span>
                </div>
                <input
                  type="number"
                  min={1}
                  max={guardrails.maxLeverage}
                  disabled={!isFutures}
                  value={isFutures ? maxLeverage : 1}
                  onChange={(e) => {
                    setMaxLeverage(Number(e.target.value));
                    setExplicitApproved(false);
                  }}
                  className="mt-1.5 w-full rounded-lg border border-input bg-card px-2.5 py-1.5 text-xs text-foreground disabled:opacity-50"
                />
              </div>

              <label className="rounded-xl border border-border bg-muted/30 p-3">
                <span className="text-[11px] text-muted-foreground">单笔硬止损 (%)</span>
                <input
                  type="number"
                  min={0.1}
                  step={0.1}
                  value={stopLossPct}
                  onChange={(e) => {
                    setStopLossPct(Number(e.target.value));
                    setExplicitApproved(false);
                  }}
                  className="mt-1.5 w-full rounded-lg border border-input bg-card px-2.5 py-1.5 text-xs text-foreground"
                />
              </label>

              <label className="rounded-xl border border-border bg-muted/30 p-3">
                <span className="text-[11px] text-muted-foreground">单日最大亏损熔断 (USDT)</span>
                <input
                  type="number"
                  min={50}
                  max={guardrails.maxDailyLossUsd}
                  step={0.01}
                  value={maxDailyLossUsd}
                  onChange={(e) => {
                    setMaxDailyLossUsd(Number(e.target.value));
                    setExplicitApproved(false);
                  }}
                  className="mt-1.5 w-full rounded-lg border border-input bg-card px-2.5 py-1.5 text-xs text-foreground"
                />
              </label>
            </div>

            <div className="mt-3 flex items-center justify-between rounded-xl border border-border bg-muted/20 px-3.5 py-2.5">
              <span className="text-[11px] text-muted-foreground">
                连续运行授权周期（到期自动暂停并保留当前持仓）
              </span>
              <select
                value={durationHours}
                onChange={(e) => {
                  setDurationHours(Number(e.target.value));
                  setExplicitApproved(false);
                }}
                className="rounded-lg border border-input bg-card px-2.5 py-1 text-xs text-foreground"
              >
                <option value={1}>1 小时</option>
                <option value={8}>8 小时</option>
                <option value={24}>24 小时</option>
              </select>
            </div>

          </section>


        </div>

        {/* 右侧：Sticky 审批核对摘要卡 */}
        <aside className="min-w-0 space-y-4 rounded-xl border border-border bg-card p-5 text-xs">
          <div className="space-y-3.5 overflow-y-auto">
            <div className="flex items-center justify-between border-b border-border pb-2.5">
              <span className="font-semibold text-foreground">运行前核对摘要</span>
              <span className="rounded bg-secondary px-1.5 py-0.5 text-[10px] font-medium text-foreground font-tabular">
                {strategy.version}
              </span>
            </div>

            <div className="space-y-1.5 rounded-lg border border-border bg-card p-3 font-tabular">
              <div className="flex justify-between">
                <span className="text-muted-foreground">策略名称</span>
                <span className="max-w-[170px] truncate font-medium text-foreground">
                  {strategy.name}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">模拟子账户</span>
                <span className="max-w-[170px] truncate font-medium">{selectedSub?.name ?? '未选择'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">授权时长</span>
                <span className="font-medium text-foreground">{durationHours} 小时</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">标的与周期</span>
                <span className="font-medium text-foreground">
                  {strategy.symbol} · {strategy.interval}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">运行模式</span>
                <span className="font-semibold text-buy">
                  模拟盘 (Paper)
                </span>
              </div>
            </div>

            <div className="space-y-1.5 rounded-lg border border-border bg-card p-3 font-tabular">
              <div className="text-[11px] font-semibold text-foreground">资金与单笔风险预估</div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">预计保证金</span>
                <span className="font-medium text-foreground">{formatUsd(margin)} U</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">单笔名义金额</span>
                <span className="font-medium text-foreground">{formatUsd(estNotional)} U</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">预计开仓费</span>
                <span>{formatUsd(estimatedFee)} U</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">止损价差预估亏损</span>
                <span className="font-semibold text-sell">
                  -{formatUsd(estMaxSingleLossUsd)} U
                </span>
              </div>
            </div>

            {rule && <p className="text-[11px] leading-5 text-muted-foreground font-tabular">
              收盘检查 EMA {rule.fast}/{rule.slow} 交叉，反向交叉平仓，止盈 {rule.takeProfitPct}%。
              {executionType === 'ONE_SHOT' && <span className="block text-warning">单笔草稿按现有模拟规则在授权期内持续运行，可能多次开仓。</span>}
            </p>}
            {selectedSub && selectedSub.balanceUsd < margin + estimatedFee && (
              <p className="text-warning">子账户余额不足以支付保证金和开仓费，请先划入资金。</p>
            )}
            {/* 回测摘要背书 */}
            {metrics ? (
              <div className="rounded-lg border border-buy/30 bg-buy/5 p-3 font-tabular">
                <div className="mb-1 flex items-center gap-1 text-[11px] font-semibold text-buy">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  已完成历史回测
                </div>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div>
                    <div className="text-[10px] text-muted-foreground">净收益</div>
                    <div className={cn('font-semibold', metrics.netReturnPct >= 0 ? 'text-buy' : 'text-sell')}>
                      {metrics.netReturnPct >= 0 ? '+' : ''}
                      {metrics.netReturnPct.toFixed(1)}%
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-muted-foreground">胜率</div>
                    <div className="font-semibold text-foreground">
                      {metrics.winRatePct.toFixed(0)}%
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-muted-foreground">最大回撤</div>
                    <div className="font-semibold text-sell">
                      -{metrics.maxDrawdownPct.toFixed(1)}%
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-2.5 text-[11px] text-warning">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>当前版本尚未运行历史回测，建议先返回第 3 步评估最大回撤与胜率。</span>
              </div>
            )}

            {/* 显式勾选 */}
            <div className="space-y-2 rounded-lg border border-border bg-card p-3">
              {isFutures && (
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={futuresSecondConfirm}
                    onChange={(e) => setFuturesSecondConfirm(e.target.checked)}
                    className="mt-0.5 accent-warning"
                  />
                  <span className="text-[11px] text-warning">
                    我已知晓合约与杠杆强平风险，仅在所选子账户预算内执行。
                  </span>
                </label>
              )}
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={explicitApproved}
                  onChange={(e) => setExplicitApproved(e.target.checked)}
                  className="mt-0.5 accent-buy"
                />
                <span className="text-[11px] text-muted-foreground">
                  我已核对策略、账户和预算，确认启动模拟盘。暂停保留持仓，停用发起平仓撤单。
                </span>
              </label>
            </div>
          </div>

          <div className="mt-3 space-y-2 border-t border-border pt-3">
            {error && <p className="leading-5 text-sell" role="alert">{error}</p>}
            {!guardrails.symbolWhitelist.includes(strategy.symbol) && <p className="text-warning">{strategy.symbol} 未加入 AI 交易白名单</p>}
            {!rule && <p className="text-warning">模拟运行需要有效的合约 EMA 信号、执行和退出节点。</p>}
            <button
              type="button"
              disabled={!rule || !explicitApproved || !futuresSecondConfirm || !selectedSub?.allowFutures || !guardrails.symbolWhitelist.includes(strategy.symbol)}
              onClick={handleSubmit}
              className={cn(
                'inline-flex w-full items-center justify-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-45 cursor-pointer',
                'bg-primary text-primary-foreground'
              )}
            >
              <CheckCircle2 className="h-4 w-4" />
              批准并启动模拟盘运行
            </button>
            <button
              type="button"
              onClick={onBackToBacktest}
              className="inline-flex w-full items-center justify-center gap-1 rounded-lg border border-border bg-card px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              返回第 3 步修改回测
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}
