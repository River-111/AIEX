import { useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Crosshair,
  LayoutTemplate,
  Loader2,
  Repeat,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { useAiProStore } from '@/shared/ai-pro/aiProStore';
import { HUB_TEMPLATES } from '@/shared/ai-pro/strategyCompiler';
import type { StrategyInterval } from '@/shared/ai-pro/types';
import type { SymbolCode } from '@/shared/binance/types';
import { cn, formatUsd } from '@/shared/lib/cn';
import { openDesk } from '@/shared/layout/deskNavigation';
import { usePaperStore } from '@/shared/paper-engine/paperStore';

export type StrategyExecutionType = 'ONE_SHOT' | 'CONTINUOUS';
type CreateMode = 'prompt' | 'wizard' | 'template';

interface AiStrategyProposal {
  suggestedName: string;
  symbol: SymbolCode;
  interval: StrategyInterval;
  leverage: number;
  budgetUsd: number;
  stopLossPct: number;
  takeProfitPct: number;
  summary: string;
  compiledPrompt: string;
}

interface StepCreateStrategyProps {
  executionType: StrategyExecutionType;
  onExecutionTypeChange: (type: StrategyExecutionType) => void;
  onProceedToCanvas: () => void;
}

const SYMBOLS: SymbolCode[] = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'];
const INTERVALS: StrategyInterval[] = ['15m', '1h', '4h'];

const STYLE_PRESETS = [
  {
    id: 'conservative',
    label: '稳健风控',
    summary: '3x 杠杆 · 止损 1.2% · 止盈 3%',
    promptTail: '保守稳健风格，3x 杠杆，单笔预算 800 USDT，硬止损 1.2%，止盈 3%，单日最大亏损熔断 300 USDT',
  },
  {
    id: 'balanced',
    label: '均衡趋势',
    summary: '5x 杠杆 · 止损 1.8% · 止盈 5%',
    promptTail: '均衡趋势风格，5x 杠杆，单笔预算 1500 USDT，硬止损 1.8%，止盈 5%，单日最大亏损熔断 500 USDT',
  },
  {
    id: 'aggressive',
    label: '积极波段',
    summary: '10x 杠杆 · 止损 2.5% · 止盈 8%',
    promptTail: '积极波段风格，10x 杠杆，单笔预算 2500 USDT，硬止损 2.5%，止盈 8%，开启 1R 落袋保本',
  },
] as const;

function generateAiStrategyProposal(
  rawPrompt: string,
  executionType: StrategyExecutionType
): AiStrategyProposal {
  const upper = rawPrompt.toUpperCase();
  const symbol: SymbolCode = upper.includes('ETH')
    ? 'ETHUSDT'
    : upper.includes('SOL')
      ? 'SOLUSDT'
      : 'BTCUSDT';
  const coin = symbol.replace('USDT', '');

  const isHedge = /对冲|套保|现货/.test(rawPrompt);
  const isReversion = /反转|震荡|超卖|超买|RSI|抄底/.test(rawPrompt);

  const interval: StrategyInterval = /4h|4小时/i.test(rawPrompt)
    ? '4h'
    : /1h|1小时/i.test(rawPrompt) || isHedge
      ? '1h'
      : '15m';

  const levMatch = rawPrompt.match(/(\d+)\s*[xX倍]/);
  const leverage = levMatch ? Math.min(15, Math.max(1, Number(levMatch[1]))) : isHedge ? 2 : isReversion ? 3 : 5;

  const wanMatch = rawPrompt.match(/(\d+(?:\.\d+)?)\s*万/);
  const uMatch = rawPrompt.match(/(\d+(?:\.\d+)?)\s*[uU]/);
  const mentionedUsd = wanMatch
    ? Math.round(Number(wanMatch[1]) * 10000)
    : uMatch
      ? Math.round(Number(uMatch[1]))
      : 1500;
  // 控制在演示风控单笔上限内，同时保留对冲说明
  const budgetUsd = Math.min(5000, Math.max(200, isHedge ? Math.min(5000, Math.round(mentionedUsd * 0.05)) : mentionedUsd));

  const slMatch = rawPrompt.match(/止损\s*(\d+(?:\.\d+)?)\s*%?/);
  const tpMatch = rawPrompt.match(/止盈\s*(\d+(?:\.\d+)?)\s*%?/);
  const stopLossPct = slMatch ? Number(slMatch[1]) : isHedge ? 1.5 : 1.8;
  const takeProfitPct = tpMatch ? Number(tpMatch[1]) : isHedge ? 4.0 : 5.0;

  const modeLabel = executionType === 'ONE_SHOT' ? '单笔' : '连续';

  if (isHedge) {
    return {
      suggestedName: `${coin} 现货合约动态对冲策略`,
      symbol,
      interval,
      leverage,
      budgetUsd,
      stopLossPct,
      takeProfitPct,
      summary: `针对 ${mentionedUsd.toLocaleString()} U ${coin} 现货仓位，当 ${interval} 周期跌破 EMA20/50 趋势转弱时自动开启 ${leverage}x 永续合约空单对冲下行风险；趋势转强或触发止盈 ${takeProfitPct}% / 止损 ${stopLossPct}% 时自动平仓释放保证金。`,
      compiledPrompt: `构建 ${symbol} ${interval} ${modeLabel}合约对冲策略：EMA20/50 趋势转弱开空对冲，${leverage}x 杠杆，单笔预算 ${budgetUsd} USDT，硬止损 ${stopLossPct}%，止盈 ${takeProfitPct}%，单日最大亏损熔断 600 USDT`,
    };
  }

  if (isReversion) {
    return {
      suggestedName: `${coin} ${interval} 均值回归策略`,
      symbol,
      interval,
      leverage,
      budgetUsd,
      stopLossPct,
      takeProfitPct,
      summary: `在 ${symbol} ${interval} 周期结合 EMA 偏离与 RSI 超买超卖区间捕捉波段反转，采用 ${leverage}x 杠杆、单笔预算 ${budgetUsd} U，严格执行 ${stopLossPct}% 硬止损与 ${takeProfitPct}% 止盈。`,
      compiledPrompt: `构建 ${symbol} ${interval} ${modeLabel}均值回归策略：EMA12/26 与 RSI 过滤，${leverage}x 杠杆，单笔预算 ${budgetUsd} USDT，硬止损 ${stopLossPct}%，止盈 ${takeProfitPct}%`,
    };
  }

  return {
    suggestedName: `${coin} ${interval} 顺势突破策略`,
    symbol,
    interval,
    leverage,
    budgetUsd,
    stopLossPct,
    takeProfitPct,
    summary: `在 ${symbol} ${interval} 周期监听 EMA12/26 趋势交叉信号顺势入场，使用 ${leverage}x 杠杆、单笔预算 ${budgetUsd} U，配置 ${stopLossPct}% 硬止损与 ${takeProfitPct}% 目标止盈。`,
    compiledPrompt: `构建 ${symbol} ${interval} ${modeLabel}趋势策略：EMA12/26 交叉触发，${leverage}x 杠杆，单笔预算 ${budgetUsd} USDT，硬止损 ${stopLossPct}%，止盈 ${takeProfitPct}%`,
  };
}

export function StepCreateStrategy({
  executionType,
  onExecutionTypeChange,
  onProceedToCanvas,
}: StepCreateStrategyProps) {
  const createStarterDraft = useAiProStore((s) => s.createStarterDraft);
  const renameStrategy = useAiProStore((s) => s.renameStrategy);
  const sendPromptToStrategy = useAiProStore((s) => s.sendPromptToStrategy);
  const cloneFromHub = useAiProStore((s) => s.cloneFromHub);

  const [strategyName, setStrategyName] = useState('');
  const [createMode, setCreateMode] = useState<CreateMode>('wizard');
  const [promptInput, setPromptInput] = useState('');
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiProposal, setAiProposal] = useState<AiStrategyProposal | null>(null);
  const [draftSaved, setDraftSaved] = useState(false);

  const [symbol, setSymbol] = useState<SymbolCode>('BTCUSDT');
  const [interval, setInterval] = useState<StrategyInterval>('15m');
  const [styleId, setStyleId] = useState<(typeof STYLE_PRESETS)[number]['id']>('balanced');
  const [selectedTemplateIdx, setSelectedTemplateIdx] = useState<number>(0);

  const modeHint =
    executionType === 'ONE_SHOT'
      ? '单笔交易草稿（批准模拟运行后会在授权期内持续检查信号）'
      : '连续交易策略（按周期持续监听信号并自动循环开平仓）';

  function handleAiAutoGenerate() {
    const text = promptInput.trim();
    if (!text || aiGenerating) return;
    setAiGenerating(true);
    window.setTimeout(() => {
      const proposal = generateAiStrategyProposal(text, executionType);
      setAiProposal(proposal);
      if (!strategyName.trim()) {
        setStrategyName(proposal.suggestedName);
      }
      setAiGenerating(false);
    }, 450);
  }

  function createDraftStrategy() {
    const customName = strategyName.trim();

    if (createMode === 'template') {
      const tpl = HUB_TEMPLATES[selectedTemplateIdx] ?? HUB_TEMPLATES[0];
      const created = cloneFromHub(tpl, 'CUSTOMIZE');
      if (customName) renameStrategy(created.id, customName);
      return created;
    }

    const created = createStarterDraft('CUSTOM');
    if (createMode === 'prompt' && promptInput.trim()) {
      const proposal = aiProposal ?? generateAiStrategyProposal(promptInput.trim(), executionType);
      sendPromptToStrategy(proposal.compiledPrompt);
      renameStrategy(created.id, customName || proposal.suggestedName);
    } else {
      const preset = STYLE_PRESETS.find((p) => p.id === styleId) ?? STYLE_PRESETS[1];
      sendPromptToStrategy(
        `构建 ${symbol} ${interval} ${modeHint}：EMA12/26 信号触发，${preset.promptTail}`
      );
      if (customName) {
        renameStrategy(created.id, customName);
      }
    }
    return created;
  }

  function handleSaveDraft() {
    createDraftStrategy();
    setDraftSaved(true);
    window.setTimeout(() => setDraftSaved(false), 3000);
  }

  function handleGenerate() {
    createDraftStrategy();
    onProceedToCanvas();
  }

  const limits = useAiProStore(s => s.guardrails);
  const permissions = useAiProStore(s => s.permissions);
  const halted = useAiProStore(s => s.killSwitchActive);
  const accounts = usePaperStore(s => s.subAccounts);
  const selectedSymbol = createMode === 'template' ? HUB_TEMPLATES[selectedTemplateIdx]?.symbol
    : createMode === 'prompt' ? aiProposal?.symbol : symbol;
  const allowed = selectedSymbol && limits.symbolWhitelist.includes(selectedSymbol);
  const ready = accounts.filter(a => a.allowFutures && a.balanceUsd > 0);
  const selection = 'border-foreground/60 bg-secondary text-foreground';
  const idle = 'border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground';

  return (
    <div className="mx-auto grid max-w-[1120px] items-start gap-4 text-xs @[900px]/studio:grid-cols-[minmax(0,1fr)_296px]">
      <div className="min-w-0 rounded-xl border border-border bg-card">
        <div className="space-y-5 p-4 @[600px]/studio:p-6">
          <h1 className="text-lg font-semibold tracking-tight">创建策略</h1>
          <label className="block">
            <span className="mb-2 block font-medium">策略名称</span>
            <input type="text" value={strategyName} onChange={e => setStrategyName(e.target.value)}
              placeholder="留空则自动命名"
              className="w-full rounded-lg border border-border bg-muted px-3 py-2.5 text-sm focus:border-ring focus:outline-none" />
          </label>
          <div>
            <h2 className="mb-2 font-medium">执行类型</h2>
            <div className="grid gap-2 @[520px]/studio:grid-cols-2">
              {([
                { id: 'ONE_SHOT', label: '单笔交易策略', hint: '按一次信号配置交易', Icon: Crosshair },
                { id: 'CONTINUOUS', label: '连续交易策略', hint: '按周期持续监听开平仓信号', Icon: Repeat },
              ] as const).map(({ id, label, hint, Icon }) => (
                <button key={id} aria-pressed={executionType === id} onClick={() => onExecutionTypeChange(id)}
                  className={cn('flex items-center gap-3 rounded-xl border p-3.5 text-left transition-colors',
                    executionType === id ? selection : idle)}>
                  <Icon size={19} strokeWidth={1.6} className="shrink-0" />
                  <span className="flex-1">
                    <span className="block text-[13px] font-semibold text-foreground">{label}</span>
                    <span className="mt-1 block text-[11px] text-muted-foreground">{hint}</span>
                  </span>
                  <span className={cn('grid size-4 shrink-0 place-items-center rounded-full border',
                    executionType === id ? 'border-foreground' : 'border-muted-foreground/50')}>
                    {executionType === id && <span className="size-2 rounded-full bg-foreground" />}
                  </span>
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap gap-x-5 gap-y-1 border-b border-border">
            {([
              { id: 'wizard', label: '参数向导', Icon: SlidersHorizontal },
              { id: 'prompt', label: '自然语言描述', Icon: Sparkles },
              { id: 'template', label: '使用模板', Icon: LayoutTemplate },
            ] as const).map(({ id, label, Icon }) => (
              <button key={id} type="button" aria-pressed={createMode === id} onClick={() => setCreateMode(id)}
                className={cn('inline-flex items-center gap-1.5 border-b-2 py-2.5 font-medium transition-colors',
                  createMode === id ? 'border-foreground text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')}>
                <Icon size={14} />{label}
              </button>
            ))}
          </div>
          <section>
            {createMode === 'wizard' && (
              <div className="space-y-5">
                <div className="grid gap-4 @[600px]/studio:grid-cols-2">
                  {(['symbol', 'interval'] as const).map(key => (
                    <div key={key}>
                      <h3 className="mb-2 font-medium">{key === 'symbol' ? '交易标的' : 'K 线周期'}</h3>
                      <div className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1">
                        {(key === 'symbol' ? SYMBOLS : INTERVALS).map(value => {
                          const active = value === (key === 'symbol' ? symbol : interval);
                          return (
                            <button key={value} type="button" aria-pressed={active}
                              onClick={() => key === 'symbol' ? setSymbol(value) : setInterval(value as StrategyInterval)}
                              className={cn('rounded-md py-2 font-medium font-tabular transition-colors',
                                active ? 'bg-secondary text-foreground shadow-sm ring-1 ring-border' : 'text-muted-foreground hover:text-foreground')}>
                              {value.replace('USDT', '')}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
                <div>
                  <h3 className="mb-2 font-medium">风控风格</h3>
                  <div className="grid gap-2 @[580px]/studio:grid-cols-3">
                    {STYLE_PRESETS.map(preset => (
                      <button key={preset.id} aria-pressed={styleId === preset.id} onClick={() => setStyleId(preset.id)}
                        className={cn('rounded-lg border p-3 text-left transition-colors', styleId === preset.id ? selection : idle)}>
                        <span className="flex justify-between gap-1 font-medium text-foreground">
                          {preset.label}{styleId === preset.id && <Check size={14} />}
                        </span>
                        <span className="mt-1.5 block text-[11px] leading-5 text-muted-foreground font-tabular">{preset.summary}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
            {/* Tab 2: 自然语言描述 + AI 自动生成策略 */}
            {createMode === 'prompt' && (
              <div className="space-y-3">
                <textarea
                  rows={4}
                  value={promptInput}
                  onChange={(e) => {
                    setPromptInput(e.target.value);
                    if (aiProposal) setAiProposal(null);
                  }}
                  placeholder="描述你的持仓或交易想法，例如：我现在现货开仓 10 万 U 的 BTC，给我一个合约对冲策略"
                  className="w-full resize-none rounded-lg border border-input bg-card p-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-ring focus:outline-none"
                />

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                    <span className="text-muted-foreground">示例</span>
                    {[
                      '现货开仓 10 万 U 的 BTC，给我一个合约对冲策略',
                      'ETH 1h RSI 超卖反弹，3x 杠杆，止损 1.5%，止盈 4%',
                    ].map((sample) => (
                      <button
                        key={sample}
                        type="button"
                        onClick={() => {
                          setPromptInput(sample);
                          setAiProposal(null);
                        }}
                        className="rounded-md border border-border bg-card px-2 py-1 text-muted-foreground hover:border-ring hover:text-foreground cursor-pointer"
                      >
                        {sample}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    disabled={!promptInput.trim() || aiGenerating}
                    onClick={handleAiAutoGenerate}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-1.5 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-45 cursor-pointer"
                  >
                    {aiGenerating ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" />
                    )}
                    {aiGenerating ? 'AI 生成中...' : 'AI 自动生成策略'}
                  </button>
                </div>

                {/* AI 生成结果预览卡 */}
                {aiProposal && (
                  <div className="rounded-xl border border-border bg-muted p-3.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-semibold text-foreground">
                        <CheckCircle2 className="h-4 w-4 text-buy" />
                        AI 已生成策略方案：{aiProposal.suggestedName}
                      </div>
                      <button
                        type="button"
                        onClick={handleAiAutoGenerate}
                        className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
                      >
                        <RotateCcw className="h-3 w-3" />
                        重新生成
                      </button>
                    </div>
                    <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
                      {aiProposal.summary}
                    </p>
                    <div className="mt-2.5 flex flex-wrap gap-1.5 text-[10px] font-tabular">
                      <span className="rounded bg-card px-2 py-0.5 text-foreground ring-1 ring-border">
                        标的：{aiProposal.symbol}
                      </span>
                      <span className="rounded bg-card px-2 py-0.5 text-foreground ring-1 ring-border">
                        周期：{aiProposal.interval}
                      </span>
                      <span className="rounded bg-card px-2 py-0.5 text-foreground ring-1 ring-border">
                        杠杆：{aiProposal.leverage}x
                      </span>
                      <span className="rounded bg-card px-2 py-0.5 text-foreground ring-1 ring-border">
                        单笔预算：{aiProposal.budgetUsd} U
                      </span>
                      <span className="rounded bg-card px-2 py-0.5 text-sell ring-1 ring-border">
                        硬止损：-{aiProposal.stopLossPct}%
                      </span>
                      <span className="rounded bg-card px-2 py-0.5 text-buy ring-1 ring-border">
                        目标止盈：+{aiProposal.takeProfitPct}%
                      </span>
                    </div>
                  </div>
                )}
              </div>
            )}

            {createMode === 'template' && (
              <div className="grid gap-2">
                {HUB_TEMPLATES.slice(0, 3).map((tpl, index) => (
                  <button key={tpl.id} aria-pressed={index === selectedTemplateIdx} onClick={() => setSelectedTemplateIdx(index)}
                    className={cn('rounded-lg border p-3 text-left', index === selectedTemplateIdx ? selection : idle)}>
                    <span className="flex items-center justify-between gap-2 font-medium text-foreground">
                      {tpl.name} {index === selectedTemplateIdx && <Check size={14} />}
                    </span>
                    <span className="mt-1 block text-[11px] leading-5 text-muted-foreground">{tpl.symbol} · {tpl.interval} · {tpl.summary}</span>
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>
        <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-border p-4 @[600px]/studio:px-6">
          <button onClick={handleSaveDraft} className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3.5 py-2.5 font-medium hover:bg-secondary">
            {draftSaved ? <Check size={14} /> : <Save size={14} />}{draftSaved ? '已保存草稿' : '保存策略草稿'}
          </button>
          <button onClick={handleGenerate} className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2.5 font-semibold text-primary-foreground hover:opacity-90">
            生成策略画布 <ArrowRight size={14} />
          </button>
        </footer>
      </div>
      <aside className="space-y-4 rounded-xl border border-border bg-card p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">账户风控</h2>
          <button onClick={() => openDesk('riskCenter')} className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground">
            管理 <ArrowRight size={13} />
          </button>
        </div>
        <div className="space-y-2.5 border-y border-border py-4">
          <div className="flex justify-between gap-2">
            <span className="text-muted-foreground">合约开仓</span>
            {halted || !permissions.allowFuturesTrading || !permissions.futuresConfirmed
              ? <span className="text-warning">{halted ? '已熔断' : '已关闭'}</span>
              : <span className="inline-flex items-center gap-1 text-buy"><CheckCircle2 size={13} />已授权</span>}
          </div>
          <div className="flex justify-between gap-2"><span className="text-muted-foreground">可用子账户</span>{ready.length} / {accounts.length}</div>
          {selectedSymbol && <div className="flex justify-between gap-2">
            <span className="text-muted-foreground">{selectedSymbol}</span>
            <span className={allowed ? 'text-foreground' : 'text-warning'}>{allowed ? '已在白名单' : '未加入白名单'}</span>
          </div>}
        </div>
        <dl className="space-y-3 font-tabular">
          <div className="flex justify-between gap-2"><dt className="text-muted-foreground">单笔名义上限</dt><dd>{formatUsd(limits.maxSingleOrderUsd)} U</dd></div>
          <div className="flex justify-between gap-2"><dt className="text-muted-foreground">合约杠杆上限</dt><dd>{limits.maxLeverage}×</dd></div>
          <div className="flex justify-between gap-2"><dt className="text-muted-foreground">单日亏损上限</dt><dd>{formatUsd(limits.maxDailyLossUsd)} U</dd></div>
        </dl>
        {!ready.length && <p className="rounded-lg bg-muted p-3 text-[11px] leading-5 text-muted-foreground">
          模拟部署前，请先为已授权合约的子账户划入资金。
        </p>}
      </aside>
    </div>
  );
}
