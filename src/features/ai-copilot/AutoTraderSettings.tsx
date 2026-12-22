import { useState } from 'react';
import { ChevronDown, Gauge, Minus, Plus, Radio, RotateCcw, ShieldCheck, SlidersHorizontal, Timer } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { cn } from '@/shared/lib/cn';
import { springSnappy } from '@/shared/motion/presets';
import { ADAPTIVE_PROFILES, type EntryPreview } from './adaptiveDecision';
import { ManagementSwitch, ProfilePreview } from './AdaptiveManagement';
import { useAutoTraderStore, type AutoTraderConfig } from './autoTraderStore';

const profiles = [
  { value: 'LOW', adaptive: '等待回踩', fixed: '限价挂单' },
  { value: 'MEDIUM', adaptive: '可顺势入场', fixed: '市价顺势' },
  { value: 'HIGH', adaptive: '可突破追击', fixed: '市价追击' },
] as const;

type NumericKey = {
  [K in keyof AutoTraderConfig]: AutoTraderConfig[K] extends number ? K : never
}[keyof AutoTraderConfig];

type Parameter = {
  field: NumericKey;
  label: string;
  unit: string;
  step?: number;
  min?: number;
  max?: number;
};

const hardLimits: Parameter[] = [
  { field: 'riskPerTradeUsd', label: '单笔最大亏损', unit: 'U', min: 20, max: 5000, step: 50 },
  { field: 'dailyLossLimit', label: '日内止损', unit: 'U', step: 100 },
  { field: 'maxLeverage', label: '最大杠杆', unit: '×', min: 2, max: 50 },
  { field: 'maxPositions', label: '最大持仓数', unit: '笔', min: 1 },
];

const advancedGroups: { title: string; Icon: typeof Gauge; fields: Parameter[] }[] = [
  {
    title: '信号门槛', Icon: Radio,
    fields: [
      { field: 'minImpact', label: '最低冲击度', unit: '/10', max: 10, step: 0.5 },
      { field: 'minConfidence', label: '最低置信度', unit: '分', max: 95 },
      { field: 'smartMoneyMinConsensus', label: '巨鲸否决阈值', unit: '%', min: 55, max: 95 },
    ],
  },
  {
    title: '执行规则', Icon: Timer,
    fields: [
      { field: 'cooldownMin', label: '同币冷却', unit: '分' },
      { field: 'limitOrderTtlMin', label: '挂单超时', unit: '分', min: 1 },
      { field: 'rescueMinImpact', label: '救援阈值', unit: '/10', min: 7.5, max: 10, step: 0.1 },
    ],
  },
];

function NumberControl({ field, label, unit, step = 1, min = 0, max }: Parameter) {
  const value = useAutoTraderStore(s => s.config[field]);
  const update = useAutoTraderStore(s => s.updateConfig);
  // 输入过程中不把尚未键入完整的数字交给正在运行的执行器。
  const [draft, setDraft] = useState<string>();
  function commit(next: number) {
    setDraft(undefined);
    if (!Number.isFinite(next)) return;
    const amount = field === 'maxPositions' || field === 'maxLeverage' ? Math.floor(next) : next;
    const clamped = Math.min(max ?? Infinity, Math.max(min, amount));
    if (clamped !== value) update({ [field]: clamped });
  }
  const stepClass = 'grid h-full w-5 shrink-0 cursor-pointer place-items-center text-muted-foreground hover:bg-ai/10 hover:text-ai disabled:cursor-default disabled:opacity-30 focus-visible:outline-ring focus-visible:-outline-offset-2';

  return (
    <div className="flex min-w-0 items-center justify-between gap-1.5 @min-[300px]/params:flex-col @min-[300px]/params:items-stretch">
      <span className="text-[11px] text-muted-foreground">{label}</span>
      <div className="flex h-8 w-[110px] shrink-0 items-center overflow-hidden rounded-lg border border-border bg-background/60 focus-within:border-ai/60 @min-[300px]/params:w-full">
        <button type="button" aria-label={`减少${label}`} disabled={value <= min}
          onClick={() => commit(Number((value - step).toFixed(8)))} className={stepClass}>
          <Minus size={11} aria-hidden />
        </button>
        <input
          type="number" aria-label={label} min={min} max={max} step={step}
          value={draft ?? value}
          onChange={event => setDraft(event.currentTarget.value)}
          onBlur={event => commit(event.currentTarget.valueAsNumber)}
          onKeyDown={event => {
            if (event.key === 'Enter') event.currentTarget.blur();
            if (event.key === 'Escape') {
              event.currentTarget.value = String(value);
              event.currentTarget.blur();
            }
          }}
          className="font-tabular h-full min-w-0 flex-1 appearance-none bg-transparent text-center font-medium text-foreground outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
        />
        <span className="font-tabular pr-0.5 text-[10px] text-muted-foreground">{unit}</span>
        <button type="button" aria-label={`增加${label}`} disabled={max !== undefined && value >= max}
          onClick={() => commit(Number((value + step).toFixed(8)))} className={stepClass}>
          <Plus size={11} aria-hidden />
        </button>
      </div>
    </div>
  );
}

export function AutoTraderSettings({ limits }: { limits: EntryPreview }) {
  const config = useAutoTraderStore(s => s.config);
  const update = useAutoTraderStore(s => s.updateConfig);
  const reset = useAutoTraderStore(s => s.resetConfig);
  const reduced = useReducedMotion();
  const protections = [
    { field: 'enablePartialTp', label: '分批止盈', detail: '浮盈达 1R 时平仓 50%，剩余止损移至保本价。' },
    { field: 'autoRescue', label: '自动救援', detail: `反向快讯冲击度 ≥ ${config.rescueMinImpact} 或模型明确建议平仓时，可平掉对应 AI 持仓。` },
  ] as const;

  return (
    <div className="@container/params divide-y divide-border/70 pb-4 text-xs text-foreground">
      <section className="pb-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 font-semibold"><Gauge size={14} className="text-ai" />风险偏好</h3>
          <button type="button" onClick={reset} title="恢复自动交易参数和信号开关的默认值"
            className="flex cursor-pointer items-center gap-1 rounded-md py-1 text-[11px] text-muted-foreground hover:text-foreground focus-visible:outline-ring">
            <RotateCcw size={12} aria-hidden />恢复默认
          </button>
        </div>
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-background/70 p-1" role="group" aria-label="风险偏好">
          {profiles.map(({ value, adaptive, fixed }, index) => {
            const { label } = ADAPTIVE_PROFILES[value];
            const selected = config.riskProfile === value;
            return (
              <button key={value} type="button" aria-label={label} aria-pressed={selected}
                onClick={() => update({ riskProfile: value })}
                className={cn(
                  'flex cursor-pointer flex-col items-center gap-1 rounded-lg border py-2 focus-visible:outline-ring',
                  selected ? 'border-ai/30 bg-linear-to-b from-ai/20 to-ai/5 text-ai' : 'border-transparent text-muted-foreground hover:bg-muted hover:text-foreground'
                )}>
                <span className="flex items-center gap-1.5 font-semibold">
                  <span className="flex items-end gap-0.5" aria-hidden>
                    {['h-1', 'h-2', 'h-3'].map((height, i) => (
                      <span key={height} className={cn('w-0.5 rounded-full bg-current', height, i > index && 'opacity-25')} />
                    ))}
                  </span>
                  {label}
                </span>
                <span className="text-[10px] text-muted-foreground">{config.dynamicManagement ? adaptive : fixed}</span>
              </button>
            );
          })}
        </div>
        <div className="mt-2 rounded-xl border border-ai/15 bg-linear-to-br from-ai/10 to-transparent px-3 pb-2.5">
          <div className="mb-0.5 flex flex-wrap items-center justify-between gap-x-1">
            <ManagementSwitch />
            <span className="text-[10px] text-muted-foreground">{config.dynamicManagement ? '按行情调整' : '固定策略'}</span>
          </div>
          <ProfilePreview limits={limits} />
          {limits.note && <p className="mt-1.5 text-[11px] text-warning">{limits.note}</p>}
        </div>
      </section>
      <section className="py-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-1">
          <h3 className="flex items-center gap-1.5 font-semibold"><ShieldCheck size={14} className="text-ai" />硬性风控</h3>
          <span className="text-[10px] text-muted-foreground">AI 无法提高上限</span>
        </div>
        <div className="grid gap-2 @min-[300px]/params:grid-cols-2 @min-[500px]/params:grid-cols-4">
          {hardLimits.map(param => <NumberControl key={param.field} {...param} />)}
        </div>
      </section>
      <details className="group py-3">
        <summary className="flex cursor-pointer list-none items-center gap-1.5 font-semibold focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
          <SlidersHorizontal size={14} className="text-ai" />高级参数
          <span className="ml-auto text-[10px] font-normal text-muted-foreground @max-[240px]/params:hidden">信号门槛与执行规则</span>
          <ChevronDown size={14} className="text-muted-foreground group-open:rotate-180 @max-[240px]/params:ml-auto" />
        </summary>
        <p className="font-tabular mt-2 text-[11px] leading-relaxed text-muted-foreground">
          最低冲击度只用于筛选快讯。置信度由本地规则或 DeepSeek 给出，启用聪明钱后可同向加分或反向否决。当前开仓至少需要 {limits.minConfidence} 分，分数不代表胜率。
        </p>
        {advancedGroups.map(({ title, Icon, fields }) => (
          <section key={title} className="mt-3">
            <h4 className="mb-2 flex items-center gap-1.5 font-medium"><Icon size={13} className="text-ai" />{title}</h4>
            <div className="grid gap-2 @min-[300px]/params:grid-cols-3">
              {fields.map(param => <NumberControl key={param.field} {...param} />)}
            </div>
          </section>
        ))}
      </details>
      {protections.map(({ field, label, detail }) => (
        <button key={field} type="button" role="switch" aria-checked={config[field]}
          onClick={() => update({ [field]: !config[field] })}
          className="flex w-full cursor-pointer items-center justify-between gap-3 py-2.5 text-left hover:text-ai focus-visible:outline-ring">
          <span>
            <span className="font-medium">{label}</span>
            <span className="font-tabular mt-0.5 block text-[11px] leading-relaxed text-muted-foreground">{detail}</span>
          </span>
          <span aria-hidden className={cn('w-8 shrink-0 rounded-full p-0.5', config[field] ? 'bg-ai' : 'bg-muted-foreground/40')}>
            <motion.span className="block size-3.5 rounded-full bg-background" initial={false}
              animate={{ x: config[field] ? 14 : 0 }} transition={reduced ? { duration: 0 } : springSnappy} />
          </span>
        </button>
      ))}
    </div>
  );
}
