import { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Bot,
  Check,
  Database,
  Rocket,
  Save,
  ShieldCheck,
  Sparkles,
  Workflow,
  Zap,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useAiProStore } from '@/shared/ai-pro/aiProStore';
import type { CanvasNodeKind, StrategyNode } from '@/shared/ai-pro/types';
import { useMarketStore } from '@/shared/binance/marketStore';
import { openDesk } from '@/shared/layout/deskNavigation';
import { cn, formatPrice } from '@/shared/lib/cn';
import type { StrategyExecutionType } from './StepCreateStrategy';

function NodeIcon({ kind }: { kind: CanvasNodeKind }) {
  if (kind === 'DATA_SOURCE') return <Database className="h-4 w-4" />;
  if (kind === 'SIGNAL') return <Activity className="h-4 w-4" />;
  if (kind === 'AI_RISK_FILTER') return <Bot className="h-4 w-4" />;
  if (kind === 'EXECUTION') return <Zap className="h-4 w-4" />;
  return <ShieldCheck className="h-4 w-4" />;
}

interface StrategyCanvasProps {
  executionType: StrategyExecutionType;
  onBackToCreate: () => void;
  onProceedToBacktest: () => void;
  onProceedToDeploy: () => void;
}

export function StrategyCanvas({
  executionType,
  onBackToCreate,
  onProceedToBacktest,
  onProceedToDeploy,
}: StrategyCanvasProps) {
  const strategies = useAiProStore((s) => s.strategies);
  const activeStrategyId = useAiProStore((s) => s.activeStrategyId);
  const selectedNodeId = useAiProStore((s) => s.selectedNodeId);
  const guardrails = useAiProStore((s) => s.guardrails);
  const setSelectedNode = useAiProStore((s) => s.setSelectedNode);
  const updateNodeParam = useAiProStore((s) => s.updateNodeParam);
  const toggleNodeEnabled = useAiProStore((s) => s.toggleNodeEnabled);
  const renameStrategy = useAiProStore((s) => s.renameStrategy);

  const tickers = useMarketStore((s) => s.tickers);
  const setActiveSymbol = useMarketStore((s) => s.setActiveSymbol);


  const [zoom, setZoom] = useState<number>(100);
  const [dryRunStep, setDryRunStep] = useState<number>(-1);
  const [draftSaved, setDraftSaved] = useState(false);

  const strategy = strategies.find((s) => s.id === activeStrategyId);

  useEffect(() => {
    if (dryRunStep < 0 || !strategy) return;
    if (dryRunStep >= strategy.nodes.length) {
      const done = window.setTimeout(() => setDryRunStep(-1), 600);
      return () => window.clearTimeout(done);
    }
    const timer = window.setTimeout(() => setDryRunStep((s) => s + 1), 380);
    return () => window.clearTimeout(timer);
  }, [dryRunStep, strategy]);

  if (!strategy) return null;

  const selectedNode: StrategyNode =
    strategy.nodes.find((n) => n.id === selectedNodeId) ?? strategy.nodes[0];
  const liveTicker = tickers[strategy.symbol];

  const currentSymbol = strategy.symbol;

  function getNodeRiskWarning(node: StrategyNode): string | null {
    if (node.id === 'node-data') {
      const sym = String(node.params.find((p) => p.key === 'symbol')?.value ?? currentSymbol);
      if (!guardrails.symbolWhitelist.includes(sym as typeof currentSymbol)) {
        return `标的 ${sym} 不在全局风控白名单中`;
      }
    }
    if (node.id === 'node-exec' && node.enabled) {
      const lev = Number(node.params.find((p) => p.key === 'leverage')?.value ?? 1);
      const budget = Number(node.params.find((p) => p.key === 'budgetUsd')?.value ?? 0);
      if (lev > guardrails.maxLeverage) {
        return `杠杆 ${lev}x 超出全局上限 ${guardrails.maxLeverage}x`;
      }
      if (budget > guardrails.maxSingleOrderUsd) {
        return `单笔预算 ${budget}U 超出上限 ${guardrails.maxSingleOrderUsd}U`;
      }
    }
    if (node.id === 'node-exit' && node.enabled) {
      const sl = Number(node.params.find((p) => p.key === 'stopLossPct')?.value ?? 0);
      if (sl <= 0) return '硬止损必须大于 0%';
    }
    return null;
  }

  const selectedWarning = getNodeRiskWarning(selectedNode);

  return (
    <section className="flex h-full min-h-0 flex-col rounded-xl border border-border bg-card">
      {/* 顶部画布工具栏 */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3.5 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <Workflow className="h-4 w-4 text-foreground" />
          <span className="text-xs font-semibold text-foreground">可视化策略画布</span>
          <span className="rounded bg-secondary px-2 py-0.5 text-[10px] font-medium text-foreground">
            {executionType === 'ONE_SHOT' ? '单笔交易' : '连续交易'}
          </span>
        </div>

        {/* 状态徽章与画布快捷操作 */}
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <div className="flex items-center gap-1.5 px-1 py-0.5">
            <button
              type="button"
              onClick={() => setDryRunStep(0)}
              disabled={dryRunStep >= 0}
              className="inline-flex items-center gap-1 rounded-md bg-secondary px-2 py-0.5 font-medium text-foreground ring-1 ring-border hover:bg-accent disabled:opacity-60 cursor-pointer"
              title="逐节点高亮模拟策略执行链路"
            >
              <Sparkles className="h-3 w-3" />
              {dryRunStep >= 0 ? '演练中...' : '全链路演练'}
            </button>
            <div className="hidden items-center gap-0.5 rounded-md border border-border bg-muted px-1 py-0.5 sm:inline-flex font-tabular">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(85, z - 10))}
                className="rounded p-0.5 text-muted-foreground hover:text-foreground cursor-pointer"
                title="缩小画布"
              >
                <ZoomOut className="h-3 w-3" />
              </button>
              <span className="px-1 text-[10px] text-muted-foreground">{zoom}%</span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(115, z + 10))}
                className="rounded p-0.5 text-muted-foreground hover:text-foreground cursor-pointer"
                title="放大画布"
              >
                <ZoomIn className="h-3 w-3" />
              </button>
            </div>
          </div>

          {strategy.needsReapproval && (
            <span className="rounded bg-warning/15 px-2 py-0.5 font-medium text-warning ring-1 ring-warning/30">
              修改后需重新审批
            </span>
          )}
        </div>
      </div>

      {/* 中间主体区 */}
      <div className="min-h-0 flex-1 overflow-auto">
        <div className="grid min-h-full grid-cols-1 @[760px]/studio:h-full @[760px]/studio:grid-cols-[minmax(0,1fr)_310px]">
            {/* 左侧：可视化节点画布 */}
            <div className="flex min-w-0 flex-col overflow-y-auto bg-background/50 p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                <span>选择节点编辑参数</span>
                <button
                  type="button"
                  onClick={() => {
                    setActiveSymbol(strategy.symbol);
                    openDesk('chart');
                  }}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 font-tabular text-foreground hover:text-foreground cursor-pointer"
                >
                  <span>
                    {strategy.symbol} 现价{' '}
                    <strong className={cn(liveTicker?.priceChangePercent >= 0 ? 'text-buy' : 'text-sell')}>
                      {formatPrice(liveTicker?.lastPrice, strategy.symbol)}
                    </strong>
                  </span>
                  <ArrowUpRight className="h-3 w-3" />
                </button>
              </div>

              {/* 节点流程图 */}
              <div
                className="mx-auto flex w-full max-w-xl flex-col items-center origin-top transition-transform duration-150"
                style={{ transform: `scale(${zoom / 100})` }}
              >
                {strategy.nodes.map((node, index) => {
                  const isSelected = node.id === selectedNode.id;
                  const isDryActive = dryRunStep === index;
                  const isDryPassed = dryRunStep > index;
                  const warn = getNodeRiskWarning(node);

                  return (
                    <div key={node.id} className="flex w-full flex-col items-center">
                      {index > 0 && (
                        <svg width="24" height="28" viewBox="0 0 24 28" className="my-0.5">
                          <line
                            x1="12"
                            y1="0"
                            x2="12"
                            y2="24"
                            stroke={
                              isDryPassed || isDryActive
                                ? 'var(--buy)'
                                : node.enabled
                                  ? 'var(--muted-foreground)'
                                  : 'var(--border)'
                            }
                            strokeWidth={isDryActive ? '2.5' : '2'}
                            strokeDasharray="4 4"
                            className={node.enabled ? 'flow-edge-live' : undefined}
                          />
                          <polygon
                            points="8,20 16,20 12,27"
                            fill={
                              isDryPassed || isDryActive
                                ? 'var(--buy)'
                                : node.enabled
                                  ? 'var(--muted-foreground)'
                                  : 'var(--border)'
                            }
                          />
                        </svg>
                      )}

                      <div
                        role="button"
                        tabIndex={0}
                        onClick={() => setSelectedNode(node.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') setSelectedNode(node.id);
                        }}
                        className={cn(
                          'group w-full rounded-xl border p-3.5 text-left transition-all cursor-pointer',
                          isDryActive
                            ? 'border-buy bg-buy/5 ring-2 ring-buy/40 shadow-lg'
                            : warn
                              ? 'border-sell/70 bg-card ring-1 ring-sell/30'
                              : isSelected
                                ? 'border-ring bg-card ring-1 ring-border shadow-lg'
                                : 'border-border bg-card/80 hover:border-ring',
                          !node.enabled && 'opacity-55'
                        )}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2.5">
                            <div
                              className={cn(
                                'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ring-1',
                                isDryActive || isDryPassed
                                  ? 'bg-buy/15 text-buy ring-buy/40'
                                  : node.kind === 'EXIT_GUARD'
                                    ? 'bg-buy/10 text-buy ring-buy/30'
                                    : node.kind === 'AI_RISK_FILTER'
                                      ? 'bg-secondary text-foreground ring-border'
                                      : node.kind === 'EXECUTION'
                                        ? 'bg-warning/15 text-warning ring-warning/30'
                                        : 'bg-secondary text-foreground ring-border'
                              )}
                            >
                              <NodeIcon kind={node.kind} />
                            </div>
                            <div>
                              <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-foreground">
                                <span>
                                  {index + 1}. {node.title}
                                </span>
                                {!node.enabled && (
                                  <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                                    已停用
                                  </span>
                                )}
                                {isDryActive && (
                                  <span className="rounded bg-buy/15 px-1.5 py-0.5 text-[10px] text-buy">
                                    执行校验中...
                                  </span>
                                )}
                                {isDryPassed && (
                                  <span className="rounded bg-buy/15 px-1.5 py-0.5 text-[10px] text-buy">
                                    ✓ 通过
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 text-[11px] text-muted-foreground font-tabular">
                                {node.subtitle}
                              </div>
                            </div>
                          </div>

                        </div>

                        {/* 关键参数胶囊预览 */}
                        <div className="mt-2.5 flex flex-wrap gap-1.5 p-1 font-tabular">
                          {node.params.slice(0, 4).map((p) => (
                            <span
                              key={p.key}
                              className="rounded bg-muted/80 px-1.5 py-0.5 text-[10px] text-muted-foreground"
                            >
                              {p.label}:{' '}
                              <strong className="font-medium text-foreground">
                                {typeof p.value === 'boolean'
                                  ? p.value
                                    ? '开启'
                                    : '关闭'
                                  : `${p.value}${p.unit ?? ''}`}
                              </strong>
                            </span>
                          ))}
                        </div>

                        {warn && (
                          <div className="mt-2 flex items-center gap-1.5 rounded-md bg-sell/10 px-2 py-1 text-[10px] text-sell">
                            <AlertTriangle className="h-3 w-3 shrink-0" />
                            <span>风控冲突：{warn}</span>
                          </div>
                        )}

                        {node.annotation && (
                          <div className="mt-2 rounded-md bg-secondary px-2 py-1 text-[10px] text-foreground">
                            批注指令：{node.annotation}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* 右侧：模块参数检查器 (Inspector) */}
            <aside className="flex min-h-0 flex-col border-t border-border bg-card @[760px]/studio:border-t-0 @[760px]/studio:border-l">
              <div className="flex items-center justify-between border-b border-border px-3.5 py-2.5">
                <div>
                  <div className="text-xs font-semibold text-foreground">{selectedNode.title}</div>
                  <div className="text-[11px] text-muted-foreground">节点参数</div>
                </div>
                {selectedNode.optional && (
                  <button
                    type="button"
                    onClick={() => toggleNodeEnabled(strategy.id, selectedNode.id)}
                    className={cn(
                      'rounded-md px-2 py-1 text-[11px] font-medium ring-1 cursor-pointer',
                      selectedNode.enabled
                        ? 'bg-buy/15 text-buy ring-buy/30'
                        : 'bg-muted text-muted-foreground ring-border'
                    )}
                  >
                    {selectedNode.enabled ? '已启用' : '已关闭'}
                  </button>
                )}
              </div>

              <div className="flex-1 space-y-3 overflow-y-auto p-3.5 text-xs">
                {selectedWarning && (
                  <div className="flex items-start gap-1.5 rounded-lg border border-sell/40 bg-sell/10 p-2.5 text-[11px] text-sell">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{selectedWarning}，请调低参数或在「账户风控」放宽上限。</span>
                  </div>
                )}

                {selectedNode.params.map((param) => (
                  <div key={param.key} className="space-y-1">
                    <div className="flex items-center justify-between">
                      <label className="text-[11px] text-muted-foreground">{param.label}</label>
                      {param.unit && (
                        <span className="text-[10px] text-muted-foreground/80">{param.unit}</span>
                      )}
                    </div>

                    {param.type === 'select' && (
                      <select
                        value={String(param.value)}
                        onChange={(e) =>
                          updateNodeParam(strategy.id, selectedNode.id, param.key, e.target.value)
                        }
                        className="w-full rounded-lg border border-input bg-muted px-2.5 py-1.5 text-xs text-foreground"
                      >
                        {param.options?.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    )}

                    {param.type === 'number' && (
                      <input
                        type="number"
                        min={param.min}
                        max={param.max}
                        step={param.step ?? 1}
                        value={Number(param.value)}
                        onChange={(e) =>
                          updateNodeParam(
                            strategy.id,
                            selectedNode.id,
                            param.key,
                            Number(e.target.value)
                          )
                        }
                        className="w-full rounded-lg border border-input bg-muted px-2.5 py-1.5 text-xs text-foreground font-tabular"
                      />
                    )}

                    {param.type === 'boolean' && (
                      <button
                        type="button"
                        onClick={() =>
                          updateNodeParam(strategy.id, selectedNode.id, param.key, !param.value)
                        }
                        className={cn(
                          'flex w-full items-center justify-between rounded-lg border px-2.5 py-1.5 text-xs transition-colors cursor-pointer',
                          param.value
                            ? 'border-buy/40 bg-buy/10 text-buy'
                            : 'border-border bg-muted text-muted-foreground'
                        )}
                      >
                        <span>{param.value ? '已开启' : '已关闭'}</span>
                        <span className="text-[10px]">点击切换</span>
                      </button>
                    )}
                  </div>
                ))}

              </div>
            </aside>
          </div>
      </div>

      {/* 底部步骤导航 */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/30 px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onBackToCreate}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-secondary cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            上一步：创建策略
          </button>

          <button
            type="button"
            onClick={() => {
              renameStrategy(strategy.id, strategy.name);
              setDraftSaved(true);
              window.setTimeout(() => setDraftSaved(false), 2500);
            }}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer',
              draftSaved
                ? 'border-buy/40 bg-buy/10 text-buy'
                : 'border-border bg-card text-foreground hover:bg-secondary'
            )}
          >
            {draftSaved ? <Check className="h-3.5 w-3.5" /> : <Save className="h-3.5 w-3.5" />}
            {draftSaved ? '已保存草稿（可在策略管理中心查看）' : '保存策略草稿'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onProceedToDeploy}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer"
          >
            <Rocket className="h-3.5 w-3.5" />
            跳过回测，直接审批
          </button>
          <button
            type="button"
            onClick={onProceedToBacktest}
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-1.5 text-xs font-semibold text-primary-foreground hover:opacity-90 cursor-pointer"
          >
            下一步：策略回测
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </section>
  );
}
