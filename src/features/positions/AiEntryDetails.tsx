import { useDialogDrag } from '@/shared/ui/useDialogDrag';
import { useEffect, useId, useRef, useState } from 'react';
import { Check, Copy, X } from 'lucide-react';
import { AssistantMarkdown } from '@/features/ai-copilot';
import { formatPrice } from '@/shared/lib/cn';
import type { TradeRecord } from '@/shared/paper-engine/paperStore';
import { entrySummary, priceLossAtStop } from './entrySummary';

const moment = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

function Evidence({ lines }: { lines: string[] }) {
  return <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
    {lines.map((line, index) => <li key={index}>{line}</li>)}
  </ul>;
}

function EntrySummary({ record }: { record: TradeRecord }) {
  const markdown = entrySummary(record);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'manual'>('idle');
  useEffect(() => {
    if (copyState !== 'copied') return;
    const timer = window.setTimeout(() => setCopyState('idle'), 2000);
    return () => window.clearTimeout(timer);
  }, [copyState]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(markdown);
      setCopyState('copied');
    } catch {
      setCopyState('manual');
    }
  }

  return (
    <section className="space-y-2 text-[13px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">白话解读</h3>
        <button type="button" onClick={copy} aria-live="polite"
          className="flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-ring">
          {copyState === 'copied' ? <Check aria-hidden className="size-3.5 text-buy" /> : <Copy aria-hidden className="size-3.5" />}
          {copyState === 'copied' ? '已复制' : '复制 Markdown'}
        </button>
      </div>
      {copyState === 'manual' && (
        <label className="block text-xs text-muted-foreground">
          浏览器未允许自动复制，请选中下方 Markdown 手动复制。
          <textarea readOnly value={markdown} onFocus={event => event.currentTarget.select()}
            className="mt-2 h-28 w-full rounded-md border border-border bg-background p-2 text-foreground" />
        </label>
      )}
      <AssistantMarkdown content={markdown} />
    </section>
  );
}

export function AiEntryDetails({
  record,
  onClose,
}: {
  record: TradeRecord;
  onClose: () => void;
}) {
  const dragHandle = useDialogDrag();
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const decision = record.aiDecision;
  const trace = decision?.trace;
  const signal = trace?.trigger;
  const auto = trace?.automatic;
  const isLong = record.action === 'OPEN_LONG';
  const quantity = record.size.toLocaleString('en-US', { maximumFractionDigits: 8 });
  const asset = record.symbol.replace(/USDT$/, '');
  const price = (value: number) => formatPrice(value, record.symbol);
  const projectedLoss = priceLossAtStop(record);

  return (
    <dialog
      data-draggable-dialog
      ref={dialog}
      onClose={onClose}
      aria-labelledby={headingId}
      className="fixed inset-0 m-auto max-h-[min(85dvh,42rem)] w-[min(38rem,calc(100%-2rem))] overflow-y-auto rounded-xl border border-border bg-popover p-0 text-foreground backdrop:bg-background/75"
    >
      <header {...dragHandle} className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-border bg-popover px-5 py-4">
        <div>
          <h2 id={headingId} className="text-sm font-semibold">AI 开仓依据</h2>
          <p className="mt-1 flex flex-wrap gap-x-2 text-xs text-muted-foreground font-tabular">
            <span>{record.symbol}</span>
            <span>{isLong ? '开多' : '开空'}</span>
            <span>{quantity} {asset}</span>
            {record.leverage !== undefined && <span>{record.leverage}×</span>}
            <span>@ {price(record.price)} USDT</span>
          </p>
        </div>
        <button
          type="button"
          aria-label="关闭"
          onClick={() => dialog.current?.close()}
          className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </header>

      <div className="font-tabular space-y-4 px-5 py-4 text-xs leading-relaxed [overflow-wrap:anywhere]">
        <EntrySummary key={record.id} record={record} />
        <details className="space-y-4 border-t border-border pt-3">
          <summary className="cursor-pointer font-medium text-ai">查看原始数据与计算明细</summary>
          {trace && decision ? (
            <>
              <section className="space-y-2 rounded-lg border border-border bg-muted/40 p-3">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <h3 className="font-semibold">{auto ? '自动交易' : '一键执行'} · {decision.planLabel}</h3>
                  <span className="text-ai">{trace.engine}</span>
                </div>
                <p>{signal?.title ?? '根据当前盘面生成方案'}</p>
                <p className="text-[11px] text-muted-foreground">
                  {signal && <>{signal.source} · {moment.format(signal.publishedAt)} {signal.kind === '快讯' ? '发布' : '信号时间'}<br /></>}
                  {moment.format(trace.evaluatedAt)} 研判 · {moment.format(record.timestamp)} 成交
                </p>
              </section>
              {signal && (
                <details className="space-y-2">
                  <summary className="cursor-pointer font-medium hover:text-ai">
                    {signal.kind}冲击分 {signal.impact} / 10
                    {auto?.signalMinimum != null && ` ≥ 快讯门槛 ${auto.signalMinimum}`}
                    <span className="ml-2 text-ai">评分明细</span>
                  </summary>
                  <Evidence lines={signal.details} />
                </details>
              )}
              <section className="space-y-2 border-t border-border pt-3">
                <h3 className="font-semibold">{isLong ? '为什么开多' : '为什么开空'}</h3>
                <Evidence lines={decision.directionEvidence.filter(line => line !== signal?.title)} />
                <details className="space-y-2">
                  <summary className="cursor-pointer text-ai">{trace.engine === '本地规则' ? '查看方向分公式' : '查看模型收到的盘面数据'}</summary>
                  <Evidence lines={trace.direction} />
                </details>
              </section>
              <section className="space-y-2 border-t border-border pt-3">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <h3 className="font-semibold">信号置信度为什么是 {decision.confidence} 分？</h3>
                  {auto && <span className="rounded bg-muted px-2 py-0.5">开仓门槛 {auto.minimum} 分</span>}
                </div>
                <Evidence lines={trace.scoring} />
                <p className="text-[11px] text-muted-foreground">置信度衡量信号强度，不能当作盈利概率。{!auto && '一键执行不经过自动交易的置信度门槛。'}</p>
              </section>
              {auto && (
                <details className="space-y-2 border-t border-border pt-3">
                  <summary className="cursor-pointer font-semibold hover:text-ai">
                    为什么用{auto.orderType === 'LIMIT' ? '限价' : '市价'}单？查看入场和风控检查
                  </summary>
                  <Evidence lines={auto.checks} />
                </details>
              )}
            </>
          ) : (
            <section className="space-y-1">
              <h3 className="font-semibold">{isLong ? '为什么开多' : '为什么开空'}</h3>
              {decision ? (
                <>
                  <p>{decision.planLabel} · 信号置信度 {decision.confidence} 分</p>
                  <Evidence lines={decision.directionEvidence} />
                </>
              ) : <p>{record.note || record.triggerTitle}</p>}
              <p className="text-muted-foreground">历史记录未保存完整评分明细，无法还原当时的分值来源和开仓门槛。</p>
            </section>
          )}

          <section className="border-t border-border pt-3">
            <h3 className="mb-1 font-semibold">数量怎么定</h3>
            <div className="space-y-1 text-muted-foreground font-tabular">
              {decision?.sizing.method === 'risk' && (
                <>
                  <p>{`计划风险预算 ${decision.sizing.riskBudgetUsd} USDT，根据止损距离计算数量，并按币种精度取整。`}</p>
                  {decision.sizing.unitRisk && <p>每 {asset} 止损风险约 {+decision.sizing.unitRisk.toPrecision(7)} USDT（含双边手续费），预算可覆盖约 {+(decision.sizing.riskBudgetUsd / decision.sizing.unitRisk).toPrecision(7)} {asset}。</p>}
                  {decision.sizing.marginCapped && <p>数量受{decision.sizing.accountCapped ? '账户单笔名义金额上限' : '可用余额 30% 的保证金上限'}限制{decision.sizing.notionalCap != null && `，名义金额上限 ${decision.sizing.notionalCap.toFixed(2)} USDT`}。</p>}
                </>
              )}
              {decision?.sizing.method === 'hedge' && <p>根据原持仓数量确定反向对冲规模。</p>}
              {projectedLoss !== undefined && <p>{`按实际成交价与初始止损价估算，价格亏损约 ${projectedLoss} USDT，未计手续费和滑点。`}</p>}
              {!decision && projectedLoss === undefined && <p>历史记录仅保存实际成交数量。</p>}
            </div>
          </section>

          <section className="border-t border-border pt-3">
            <h3 className="mb-1 font-semibold">{record.leverage === undefined ? '杠杆依据' : `为什么用 ${record.leverage} 倍杠杆`}</h3>
            <div className="space-y-1 text-muted-foreground font-tabular">
              {decision?.sizing.method === 'risk' && (
                <>
                  <p>{decision.sizing.baseFromModel
                    ? `以 DeepSeek 建议的 ${decision.sizing.baseLeverage} 倍作为基准。`
                    : `根据止损距离和信号置信度得到 ${decision.sizing.baseLeverage} 倍基准。`}</p>
                  <p>{`风险档调整至 ${decision.sizing.tierLeverage} 倍，再比较档位上限 ${decision.sizing.tierCap} 倍、止损安全上限 ${decision.sizing.stopCap} 倍和用户上限 ${decision.sizing.userCap} 倍，方案为 ${decision.plannedLeverage} 倍。`}</p>
                </>
              )}
              {decision?.sizing.method === 'hedge' && <p>{`对冲方案沿用原持仓的 ${decision.sizing.matchedLeverage} 倍杠杆。`}</p>}
              {decision && record.leverage !== undefined && decision.plannedLeverage !== record.leverage && (
                <p>{`执行时按自动交易杠杆上限调整为 ${record.leverage} 倍。`}</p>
              )}
              {!decision && <p>这笔历史成交未保存杠杆选择依据。</p>}
            </div>
          </section>

          <section className="border-t border-border pt-3">
            <h3 className="mb-2 font-semibold">止盈止损怎么设</h3>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 font-tabular">
              <dt className="text-muted-foreground">初始止损</dt>
              <dd>{record.stopLoss !== undefined ? `${price(record.stopLoss)} USDT` : '未记录'}</dd>
              <dt className="text-muted-foreground">最终止盈</dt>
              <dd>{record.takeProfit !== undefined ? `${price(record.takeProfit)} USDT` : '未记录'}</dd>
              {record.partialTpPrice !== undefined && (
                <>
                  <dt className="text-muted-foreground">分批止盈</dt>
                  <dd>{`到 ${price(record.partialTpPrice)} USDT 先平 50%，剩余仓位止损移至保本价。`}</dd>
                </>
              )}
            </dl>
            {decision && (
              <div className="mt-2 space-y-1 text-muted-foreground font-tabular">
                <p>{`方案以 ${price(decision.plannedEntry)} USDT 为入场参考，按 ATR 波动基准 ${decision.atrSwingPct}% 的 ${decision.stopAtrMultiple} 倍设止损距离。最终止盈设在盈利方向的 ${decision.targetR} 倍止损距离。`}</p>
                <p>{decision.invalidation}</p>
              </div>
            )}
          </section>
        </details>
      </div>
    </dialog>
  );
}
