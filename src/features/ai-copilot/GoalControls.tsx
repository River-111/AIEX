import { useState, useEffect } from 'react';
import { Infinity as InfinityIcon, SlidersHorizontal, Target, PencilLine } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { springSnappy } from '@/shared/motion/presets';
import { cn } from '@/shared/lib/cn';
import { usePaperStore } from '@/shared/paper-engine/paperStore';
import { ADAPTIVE_PROFILES, entryPreview, type EntryPreview } from './adaptiveDecision';
import { getActiveMacroWindow } from './autoTraderEngine';
import { useAutoTraderStore } from './autoTraderStore';
import { goalStatus, validGoal, type TradingGoal } from './tradingGoal';

const fields = [['profit', '盈利目标'], ['loss', '亏损上限'], ['perTrade', '单笔风险']] as const;

export function GoalEditor({ goal, onDone, assistant = false, expires }: {
  goal: TradingGoal; onDone: (message?: string) => void; assistant?: boolean; expires?: number;
}) {
  const [draft, setDraft] = useState({ profit: String(goal.profit), loss: goal.loss ? String(goal.loss) : '', perTrade: goal.perTrade ? String(goal.perTrade) : '' });
  const next = { profit: Number(draft.profit), loss: Number(draft.loss), perTrade: Number(draft.perTrade) };
  const valid = validGoal(next);
  const running = useAutoTraderStore(s => s.running);
  const config = useAutoTraderStore(s => s.config);
  const positions = usePaperStore(s => s.positions);
  const openOrders = usePaperStore(s => s.openOrders);
  const history = usePaperStore(s => s.tradeHistory);
  const status = goalStatus(next, config, { positions, openOrders, tradeHistory: history });
  const error = !draft.loss || !draft.perTrade ? '请补充亏损上限和单笔风险后再确认' : !valid ? '金额须为正数，最多两位小数，单笔风险不能超过亏损上限' : status.reason;
  function save(start: boolean) {
    if (!valid) return;
    const state = useAutoTraderStore.getState();
    if (expires && Date.now() >= expires) return onDone('已跨日，请重新设置今天的目标。');
    const current = goalStatus(next, state.config, usePaperStore.getState());
    if (start && current.reason) return onDone(current.reason + '，未启动。');
    state.configureGoal(true, next);
    if (start) state.start();
    onDone(`已${start ? '启动' : '保存'}今日目标交易 · 盈利目标 ${next.profit} U，亏损上限 ${next.loss} U，单笔风险上限 ${next.perTrade} U。${start ? '达标、触限或午夜停止。' : '当前未运行。'}`);
  }
  return (
    <div className="space-y-2 rounded-xl border border-ai/20 bg-ai/5 p-2.5 text-[11px]">
      <div className="grid grid-cols-3 gap-2">
        {fields.map(([key, label]) => <label key={key} className="min-w-0 text-muted-foreground">
          {label} (U)
          <input type="number" aria-label={label} min="0.01" step="0.01" value={draft[key]}
            onChange={e => setDraft({ ...draft, [key]: e.target.value })}
            className="mt-1 w-full rounded-md border border-border bg-card px-2 py-1.5 text-xs text-foreground outline-none focus:border-ai font-tabular" />
        </label>)}
      </div>
      <p className="text-muted-foreground">按本地当天全部 AI 已实现净盈亏计算，含启动前成交。达标、触限或午夜停止，撤销目标挂单，保留持仓。止损可能因跳价超额。</p>
      {valid && <p className="font-tabular">今日净收益 {status.net.toFixed(2)} U · 生效亏损上限 {status.cap} U · 档位单笔上限 {entryPreview(config, status, !!getActiveMacroWindow()).budget} U</p>}
      {running && <p className="text-warning">确认后将替换正在运行的计划，撤销原目标挂单。</p>}
      {error && <p role="status" className="text-warning">{error}</p>}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <button type="button" className="px-1 text-muted-foreground" onClick={() => onDone()}>取消</button>
        <button type="button" disabled={!valid} className="rounded-md border border-border bg-card px-2 py-1.5 disabled:opacity-40" onClick={() => save(false)}>仅保存</button>
        {assistant && <button type="button" disabled={!!error} className="rounded-md bg-ai px-2 py-1.5 font-medium text-ai-foreground disabled:opacity-40" onClick={() => save(true)}>确认并启动模拟交易</button>}
      </div>
    </div>
  );
}

export function GoalControls({ limits, status, editing, edit, onSettings }: {
  limits: EntryPreview;
  onSettings: () => void;
  status: ReturnType<typeof goalStatus>; editing: boolean; edit: (value: boolean) => void;
}) {
  const reduced = useReducedMotion();
  const enabled = useAutoTraderStore(s => s.goalMode);
  const running = useAutoTraderStore(s => s.running);
  const goal = useAutoTraderStore(s => s.goal);
  const config = useAutoTraderStore(s => s.config);
  useEffect(() => { edit(false); }, [running, enabled, goal, edit]);
  const profile = ADAPTIVE_PROFILES[config.riskProfile];
  const threshold = limits.minConfidence;
  const progress = Math.min(100, Math.max(0, status.net / goal.profit * 100));
  const plan = limits.note || (!config.enableMacroHunter && !config.enableTechScanner
    ? '请开启新闻或 K 线巡航' : '等待符合条件的信号');
  function switchMode(goalMode: boolean) {
    if (goalMode === enabled) return;
    if (running && !window.confirm('切换模式会先停止自动交易并撤销目标挂单，已有持仓保留。继续切换？')) return;
    edit(false);
    useAutoTraderStore.getState().configureGoal(goalMode);
  }

  return <div className="mx-3 mt-3 space-y-2 text-[11px]">
    <div className="flex items-center justify-between gap-1.5">
      <div role="group" aria-label="交易模式" className="relative isolate grid grid-cols-2 rounded-[10px] bg-background/80 p-[3px]">
        <motion.span aria-hidden initial={false} animate={{ x: enabled ? '100%' : '0%' }}
          transition={reduced ? { duration: 0 } : springSnappy}
          className="absolute inset-y-[3px] left-[3px] -z-10 w-[calc(50%-3px)] rounded-lg bg-accent ring-1 ring-foreground/10" />
        {[
          { goalMode: false, label: '自由交易', Icon: InfinityIcon },
          { goalMode: true, label: '目标交易', Icon: Target },
        ].map(({ goalMode, label, Icon }) => (
          <button
            key={label}
            type="button"
            aria-pressed={goalMode === enabled}
            onClick={() => switchMode(goalMode)}
            className={cn(
              'flex h-7 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2.5 text-xs whitespace-nowrap transition-colors focus-visible:outline-ring @max-[320px]:px-2 @max-[225px]:px-1',
              goalMode === enabled ? 'font-medium text-foreground' : 'text-muted-foreground hover:text-foreground'
            )}
          >
            <Icon aria-hidden className="size-3.5 @max-[270px]:hidden" />
            {label}
          </button>
        ))}
      </div>
      <button type="button" title="自动交易参数" aria-label="自动交易参数" onClick={onSettings}
        className="font-tabular flex h-8 cursor-pointer items-center justify-end gap-1.5 rounded-lg px-1 text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:outline-ring">
        <span className="whitespace-nowrap @max-[270px]:hidden">{profile.label}<span className="@max-[342px]:hidden"> · 置信度 ≥ {threshold}%</span></span>
        <SlidersHorizontal aria-hidden className="size-3.5 text-foreground/85" />
      </button>
    </div>
    {enabled && (editing && !running ? <GoalEditor goal={goal} onDone={() => edit(false)} /> :
      <div className="font-tabular space-y-2 rounded-xl border border-ai/20 bg-linear-to-br from-ai/10 to-card p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <Target size={14} className="text-ai" />
          <span className="text-xs font-medium">今日盈利目标</span>
          <span className="text-muted-foreground">午夜结束</span>
          {!running && (
            <button type="button" className="ml-auto flex cursor-pointer items-center gap-1 text-ai" onClick={() => edit(true)}>
              <PencilLine size={12} /> 调整目标
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-baseline gap-1.5">
          <strong className={cn('text-base', status.net < 0 ? 'text-sell' : 'text-foreground')}>{status.net.toFixed(2)}</strong>
          <span className="text-muted-foreground">/ {goal.profit} U</span>
          <span className="ml-auto text-ai">{progress.toFixed(1)}%</span>
        </div>
        <div className="h-1 overflow-hidden rounded-full bg-accent">
          <motion.div className="h-full rounded-full bg-ai" initial={false} animate={{ width: progress + '%' }} />
        </div>
        <div className="flex flex-wrap justify-between gap-1 text-muted-foreground">
          <span>还差 {Math.max(0, goal.profit - status.net).toFixed(2)} U</span><span>单笔预算上限 {limits.budget} U</span>
        </div>
        {(running || limits.note) && <p className={limits.note ? 'text-warning' : 'text-ai'}>{plan}</p>}
        <p className="text-[10px] leading-relaxed text-muted-foreground">按今日全部 AI 已实现盈亏计算。达标、触限或午夜停止，撤销目标挂单，保留持仓。跳价可能使亏损超出上限。</p>
      </div>)}
  </div>;
}
