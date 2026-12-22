import { useId, useState } from 'react';
import { ArrowUpRight, ChevronDown, Sparkles } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { cn, formatPrice } from '@/shared/lib/cn';
import { springSnappy } from '@/shared/motion/presets';
import { ADAPTIVE_PROFILES, type EntryPreview } from './adaptiveDecision';
import { useAutoTraderStore, type AutoDecision } from './autoTraderStore';

const amount = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const quantity = new Intl.NumberFormat('en-US', { maximumFractionDigits: 8 });
const time = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

const dynamicText = {
  LOW: '只等回踩挂单。行情不明时减少风险预算或观望。',
  MEDIUM: '可等待回踩或顺势市价入场。波动放大时降低风险或观望。',
  HIGH: '可在突破确认后追击，也可等待回踩、顺势入场或观望。',
};

export function ManagementSwitch() {
  const enabled = useAutoTraderStore(s => s.config.dynamicManagement);
  const update = useAutoTraderStore(s => s.updateConfig);
  const reduced = useReducedMotion();
  return (
    <button
      type="button" role="switch" aria-label="AI 动态管理" aria-checked={enabled}
      title={enabled ? '关闭后按固定档位执行' : '开启后按行情调整入场、仓位和止盈止损'}
      onClick={() => update({ dynamicManagement: !enabled })}
      className="flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md text-[11px] font-medium focus-visible:outline-ring"
    >
      <Sparkles aria-hidden className={cn('size-3.5 @max-[250px]:hidden', enabled ? 'text-ai' : 'text-muted-foreground')} />
      AI 动态管理
      <span aria-hidden className={cn('w-7 rounded-full p-0.5', enabled ? 'bg-ai' : 'bg-muted-foreground/40')}>
        <motion.span className="block size-3 rounded-full bg-background" initial={false}
          animate={{ x: enabled ? 12 : 0 }} transition={reduced ? { duration: 0 } : springSnappy} />
      </span>
    </button>
  );
}

/** These are ceilings for a new entry, independent from the last decision's historical values. */
export function ProfilePreview({ limits }: { limits: EntryPreview }) {
  const config = useAutoTraderStore(s => s.config);
  const { dynamicManagement, riskProfile } = config;
  const { budget: risk, leverageCap: leverage, minConfidence: confidence } = limits;
  return (
    <div className="space-y-2">
      <p className="text-[11px] leading-relaxed text-foreground/80">
        {dynamicManagement ? dynamicText[riskProfile] : '按固定档位选择入场和止盈止损方案，仓位与杠杆仍受风控限制。'}
      </p>
      <dl className="font-tabular grid grid-cols-3 gap-1.5 text-[10px] text-muted-foreground [overflow-wrap:anywhere]" aria-label="当前开仓约束">
        <div>
          <dt title="基于当前剩余风险额度计算，实际下单可能进一步减额或观望">单笔<span className="@max-[250px]:hidden">预算</span>上限</dt>
          <dd className="mt-0.5 text-xs font-medium text-ai">{amount.format(risk)} U</dd>
        </div>
        <div><dt>杠杆上限</dt><dd className="mt-0.5 text-xs font-medium text-foreground">{leverage}×</dd></div>
        <div><dt>置信度门槛</dt><dd className="mt-0.5 text-xs font-medium text-foreground">≥ {confidence} 分</dd></div>
      </dl>
    </div>
  );
}

function DecisionDetails({ decision }: { decision: AutoDecision }) {
  const { symbol, market, action, side, reason, leverage, riskUsd, size, weights, stopAtr, targetR, rawAtrPct, atrPct } = decision;
  const { prices, trigger } = decision;
  const metrics = [
    { label: '风险预算 / 上限', value: riskUsd != null && `${amount.format(riskUsd)} / ${amount.format(decision.maxRiskUsd)} U` },
    { label: '杠杆 / 上限', value: leverage != null && `${leverage}× / ${decision.maxLeverage}×` },
    { label: '数量', value: size != null && `${quantity.format(size)} ${symbol.replace(/USDT$/, '')}` },
    { label: '置信度', value: decision.confidence != null && `${amount.format(decision.confidence)} 分` },
    { label: '1m ATR', value: rawAtrPct != null && `${rawAtrPct.toFixed(3)}%` },
    { label: '波动基准', value: atrPct != null && `${atrPct.toFixed(2)}%` },
    { label: '止损距离', value: stopAtr != null && `${amount.format(stopAtr)} × 波动基准` },
    { label: '止盈目标', value: targetR != null && `${amount.format(targetR)} R` },
  ].filter(metric => metric.value);
  return (
    <div className="font-tabular space-y-2 text-[11px] text-muted-foreground">
      <div className="flex flex-wrap items-center justify-between gap-1 text-[10px]">
        <span>最近判断 · {decision.engine} · {ADAPTIVE_PROFILES[decision.profile].label}{decision.dynamic ? '动态' : '固定'}</span>
        <time dateTime={new Date(decision.time).toISOString()}>{time.format(decision.time)}</time>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <strong className="text-xs text-foreground">{symbol}</strong>
        <span>{market}</span>
        <span className="ml-auto font-medium text-ai">{action}</span>
        {side && <span className={side === 'LONG' ? 'text-buy' : 'text-sell'}>{side === 'LONG' ? '多' : '空'}</span>}
      </div>
      {trigger && <p className="truncate text-[10px]" title={trigger}>信号 · {trigger}</p>}
      <p className="leading-relaxed text-foreground/80 [overflow-wrap:anywhere]">{reason}</p>
      {decision.scoreNote && <p>{decision.scoreNote}</p>}
      {prices && (
        <dl className="grid grid-cols-2 gap-2 rounded-lg bg-background/55 p-2 text-[10px] @min-[340px]:grid-cols-4">
          {[
            { label: '委托价', value: prices.entry },
            { label: '止损', value: prices.stop },
            { label: '1R 减仓', value: prices.partial },
            { label: '止盈', value: prices.target },
          ].map(({ label, value }) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd className="mt-0.5 font-medium text-foreground [overflow-wrap:anywhere]">{value ? formatPrice(value, symbol) : '关闭'}</dd>
            </div>
          ))}
        </dl>
      )}
      {!!metrics.length && (
        <dl className="grid grid-cols-2 gap-2 border-t border-border pt-2">
          {metrics.map(({ label, value }) => (
            <div key={label}>
              <dt className="text-[10px]">{label}</dt>
              <dd className="font-medium text-foreground [overflow-wrap:anywhere]">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {weights && (
        <div className="space-y-1.5 pt-1" aria-label="信号权重">
          <div aria-hidden className="flex h-1 gap-0.5 overflow-hidden rounded-full">
            <span className="bg-ai" style={{ flex: weights.signal }} />
            <span className="bg-ai/55" style={{ flex: weights.trend }} />
            <span className="bg-muted-foreground/55" style={{ flex: weights.book }} />
          </div>
          <div className="flex flex-wrap justify-between gap-1 text-[10px]">
            <span>信号 {weights.signal}%</span>
            <span>趋势 {weights.trend}%</span>
            <span>盘口 {weights.book}%</span>
          </div>
        </div>
      )}
    </div>
  );
}

export function AdaptiveManagement({ limits, count, onManage }: {
  limits: EntryPreview; count: number; onManage: () => void;
}) {
  const decision = useAutoTraderStore(s => s.lastDecision);
  const managing = useAutoTraderStore(s => s.config.managePositions);
  const enabled = useAutoTraderStore(s => s.config.dynamicManagement);
  const running = useAutoTraderStore(s => s.running);
  const [expanded, setExpanded] = useState(false);
  const id = useId();

  return (
    <section className={cn(
      'mx-3 mt-2 rounded-[10px] border px-2.5',
      enabled ? 'border-ai/15 bg-linear-to-r from-ai/10 to-ai/3' : 'border-border bg-muted/50'
    )}>
      <div className="flex items-center justify-between gap-1.5 @max-[295px]:flex-wrap @max-[295px]:gap-y-0">
        <ManagementSwitch />
        <button
          type="button" aria-expanded={expanded} aria-controls={id} aria-label="查看最近判断"
          onClick={() => setExpanded(open => !open)}
          className="ml-auto flex h-8 min-w-0 cursor-pointer items-center justify-end gap-1 rounded-md text-[11px] text-muted-foreground hover:text-foreground focus-visible:outline-ring"
        >
          <span className="truncate">
            {decision ? <>上次 {decision.symbol.replace(/USDT$/, '')} · {decision.action}</> :
              enabled ? running ? '等待信号' : '开仓条件' : '固定策略'}
          </span>
          <ChevronDown size={14} aria-hidden className={cn('shrink-0', expanded && 'rotate-180')} />
        </button>
        <button type="button" aria-label="持仓管理" onClick={onManage}
          title={managing ? '已开启自动执行持仓管理，随自动交易运行' : '仅观察 · 持仓跟踪、场景预演与交易复盘'}
          className="flex h-8 shrink-0 cursor-pointer items-center gap-1 text-[11px] font-medium text-ai hover:text-foreground focus-visible:outline-ring @max-[295px]:w-full @max-[295px]:border-t @max-[295px]:border-border">
          <span aria-hidden className="mr-1 h-3 border-l border-muted-foreground/30 @max-[295px]:hidden" />
          {managing && <span aria-hidden className="size-1.5 rounded-full bg-buy" />}
          持仓管理{count > 0 && <span className="font-tabular">{count}</span>}
          <ArrowUpRight aria-hidden size={13} className="ml-auto" />
        </button>
      </div>
      <div id={id} hidden={!expanded} className="border-t border-border py-2.5">
        {expanded && (decision ? <DecisionDetails decision={decision} /> : (
          <>
            <ProfilePreview limits={limits} />
            <p className="mt-2 text-[10px] text-muted-foreground">收到交易信号后，这里会显示最近一次判断及依据。</p>
          </>
        ))}
      </div>
    </section>
  );
}
