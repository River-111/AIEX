import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronLeft, Play, ShieldCheck, Square, Zap } from 'lucide-react';
import { motion } from 'motion/react';
import { useMarketStore } from '@/shared/binance/marketStore';
import { cn, formatSignedUsd } from '@/shared/lib/cn';
import { useDeepSeekStore } from '@/shared/llm/deepseekStore';
import { useNewsStore } from '@/shared/news-feed/newsStore';
import { calcPositionMetrics, usePaperStore } from '@/shared/paper-engine/paperStore';
import { getActiveMacroWindow, getTodayStart } from './autoTraderEngine';
import { useAutoTraderStore } from './autoTraderStore';
import { freeRiskStatus, goalStatus } from './tradingGoal';
import { entryPreview } from './adaptiveDecision';
import { AdaptiveManagement } from './AdaptiveManagement';
import { canObserve } from './positionManager';
import { PositionManagement } from './PositionManagement';
import { startAutoTraderWithSweep } from './startAutoTraderWithSweep';
import { GoalControls } from './GoalControls';
import { TradingCore } from './TradingCore';
import { TradingSignals } from './TradingSignals';
import { AutoTraderSettings } from './AutoTraderSettings';
import { DecisionLog } from './DecisionLog';

const scanClock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
const amount = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

function RunControl({ disabled }: { disabled: boolean }) {
  const running = useAutoTraderStore(s => s.running);
  const stop = useAutoTraderStore(s => s.stop);
  const Icon = running ? Square : Play;
  return (
    <motion.button
      type="button"
      aria-label="AI 自动交易"
      aria-pressed={running}
      disabled={!running && disabled}
      whileTap={{ scale: 0.96 }}
      onClick={event => running ? stop() : void startAutoTraderWithSweep(event.currentTarget)}
      className={cn(
        'relative flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full px-4 text-xs font-semibold transition-colors focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-45 @max-[290px]:px-3',
        running
          ? 'bg-sell/10 text-sell ring-1 ring-sell/35 hover:bg-sell/20'
          : 'bg-foreground text-background hover:bg-foreground/85'
      )}
    >
      <Icon className="size-3 fill-current" aria-hidden />
      {running ? '停止' : '启动'}
    </motion.button>
  );
}

function EngineHeader({ disabled, halted }: { disabled: boolean; halted: boolean }) {
  const running = useAutoTraderStore(s => s.running);
  const tick = useAutoTraderStore(s => s.lastTickAt);
  const model = useDeepSeekStore(s => s.enabled && !!s.apiKey.trim() ? 'DeepSeek' : '本地策略');
  const state = halted ? '已熔断' : running ? '运行中' : '待机';
  return (
    <div className="relative flex h-[84px] items-center justify-between px-4 pb-3 @max-[280px]:px-3">
      <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_47%_78%_at_50%_48%,var(--ai),transparent)] opacity-[0.18]" />
        <div className="absolute inset-0 bg-[radial-gradient(var(--ai)_0.7px,transparent_0.9px)] bg-size-[8px_8px] opacity-25 mask-radial-from-10% mask-radial-to-55%" />
        <TradingCore running={running} tick={tick} />
      </div>
      <div className="relative">
        <h2 className="text-[15px] font-semibold tracking-tight @max-[285px]:text-[13px]">AI 自动交易</h2>
        <div className="font-tabular mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <span className={cn('size-1.5 rounded-full', halted ? 'bg-warning' : running ? 'bg-buy' : 'bg-muted-foreground')} />
          <span className={cn(halted && 'text-warning', running && 'text-buy')}>{state}</span>
          <span className="@max-[300px]:hidden" title={running ? model + ' · 上次扫描' : '决策引擎'}>
            {running && tick ? scanClock.format(tick) : model}
          </span>
        </div>
      </div>
      <RunControl disabled={disabled} />
    </div>
  );
}

function TradingMetrics({ status }: { status: ReturnType<typeof goalStatus> }) {
  const logs = useAutoTraderStore(s => s.logs);
  const executions = useMemo(() => logs.filter(log => log.level === 'EXEC' && log.time >= status.start).length, [logs, status.start]);
  const positions = usePaperStore(s => s.positions);
  const floating = useMarketStore(s => positions.reduce((sum, position) => {
    if (position.source !== 'AI_AGENT') return sum;
    const price = s.tickers[position.symbol]?.lastPrice;
    return sum + calcPositionMetrics(position, price).unrealizedPnl;
  }, 0));
  const { cap, remaining: left, reserved } = status;
  const available = cap > 0 ? Math.min(1, left / cap) : 0;

  return (
    <div className="font-tabular px-3.5 pt-3.5 pb-3 text-[11px] text-muted-foreground">
      <dl className="grid grid-cols-[1fr_1fr_auto] gap-2">
        {[{ label: '今日已实现', value: status.net }, { label: '浮动盈亏', value: floating }].map(({ label, value }) => (
          <div key={label} className="min-w-0">
            <dt>{label}<span className="ml-1 text-[10px] @max-[260px]:hidden">U</span></dt>
            <dd className={cn(
              'mt-0.5 truncate text-[15px] leading-5 font-semibold tracking-tight @max-[300px]:text-[13px]',
              !value ? 'text-foreground' : value > 0 ? 'text-buy' : 'text-sell'
            )} title={formatSignedUsd(value) + ' U'}>
              {formatSignedUsd(value)}
            </dd>
          </div>
        ))}
        <div className="text-right">
          <dt>今日执行</dt>
          <dd className="mt-0.5 text-[15px] leading-5 font-semibold text-foreground @max-[300px]:text-[13px]">
            {executions}<span className="ml-1 text-[10px] font-normal text-muted-foreground">次</span>
          </dd>
        </div>
      </dl>
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-1">
        <span className="flex items-center gap-1" title={Number.isFinite(reserved) ? `扣除今日已实现亏损和持仓、挂单预留风险 ${amount.format(reserved)} U` : 'AI 持仓或挂单缺少止损，暂停开仓'}>
          <ShieldCheck className="size-3.5" />日内可用风险额度
        </span>
        <span><b className="font-medium text-foreground">{amount.format(left)}</b> / {amount.format(cap)} U</span>
      </div>
      <div className="mt-1.5 h-1 overflow-hidden rounded-xs bg-accent [mask-image:repeating-linear-gradient(to_right,currentColor_0_8px,transparent_8px_10px)]">
        <motion.div className={cn('h-full', available <= 0.25 ? 'bg-warning' : 'bg-linear-to-r from-ai/55 to-ai')}
          initial={false} animate={{ width: available * 100 + '%' }} />
      </div>
    </div>
  );
}

export function AutoTraderCard({ standalone = false, embedded = false }: {
  standalone?: boolean;
  embedded?: boolean;
}) {
  const [editingGoal, editGoal] = useState(false);
  const [view, setView] = useState<'main' | 'settings' | 'log' | 'management'>('main');
  const expandLog = useCallback((expanded: boolean) => setView(expanded ? 'log' : 'main'), []);
  const goal = useAutoTraderStore(s => s.goal);
  const goalMode = useAutoTraderStore(s => s.goalMode);
  const config = useAutoTraderStore(s => s.config);
  const halted = usePaperStore(s => s.aiHalted);
  const positions = usePaperStore(s => s.positions);
  const openOrders = usePaperStore(s => s.openOrders);
  const observable = useMemo(() => positions.filter(canObserve), [positions]);
  const tradeHistory = usePaperStore(s => s.tradeHistory);
  useNewsStore(s => s.calendarEvents);
  // Check date boundaries and macro windows even when there are no incoming quotes.
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 5000);
    return () => window.clearInterval(timer);
  }, []);
  const todayStart = getTodayStart();
  const macro = getActiveMacroWindow(now);
  const status = useMemo(() => {
    const book = { positions, openOrders, tradeHistory };
    return goalMode ? goalStatus(goal, config, book, todayStart) : freeRiskStatus(config, book, todayStart);
  }, [goalMode, goal, config, positions, openOrders, tradeHistory, todayStart]);
  const limits = entryPreview(config, status, !!macro);
  const warnings = tradeHistory.filter(r => r.riskWarning && r.timestamp >= todayStart);
  const disabled = halted || !!status.reason || (goalMode && editingGoal);

  return (
    <div className={cn(
      '@container/trader flex min-h-0 flex-1 flex-col text-foreground',
      !embedded && (standalone ? 'rounded-xl border border-border bg-card' : 'mt-3 min-h-[420px] rounded-lg border border-border bg-card')
    )}>
      {view !== 'main' && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3 py-2">
          <button type="button" onClick={() => setView('main')} aria-label="返回自动交易"
            className="flex cursor-pointer items-center gap-1 text-xs font-medium hover:text-ai focus-visible:outline-ring">
            <ChevronLeft size={16} />{view === 'management' ? '持仓管理' : view === 'settings' ? '自动交易参数' : '自动交易'}
          </button>
          {view === 'management'
            ? <span className="text-[10px] text-muted-foreground">模拟账户 · 本地规则</span>
            : <RunControl disabled={disabled} />}
        </div>
      )}
      {view === 'management' && <PositionManagement positions={observable} />}
      {view === 'settings' && (
        <motion.div className="min-h-0 flex-1 overflow-y-auto px-3 pt-2 pb-12" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
          <AutoTraderSettings limits={limits} />
        </motion.div>
      )}
      <div className={cn(
        'flex min-h-0 flex-1 flex-col overflow-auto @min-[660px]/trader:flex-row',
        (view === 'settings' || view === 'management') && 'hidden'
      )}>
        <div className={cn(
          '@container shrink-0 @min-[660px]/trader:w-[48%] @min-[660px]/trader:overflow-y-auto',
          view !== 'main' && 'hidden'
        )}>
          {view === 'main' && <EngineHeader disabled={disabled} halted={halted} />}
          <TradingSignals />
          {warnings.length > 0 && (
            <details open className="font-tabular mx-3 mt-2 rounded-lg bg-warning/10 p-2 text-[11px] text-warning">
              <summary className="cursor-pointer">今日超预算平仓 · {warnings.length} 笔</summary>
              {warnings.map(row => <p key={row.id} className="mt-1 leading-relaxed">{scanClock.format(row.timestamp)} · {row.riskWarning}</p>)}
            </details>
          )}
          {macro && (
            <p className="font-tabular mx-3 mt-2 flex gap-1.5 rounded-lg bg-warning/10 p-2 text-[11px] text-warning">
              <Zap className="size-3.5 shrink-0" />重大数据窗口 · {macro.countryLabel} {macro.titleZh ?? macro.title} · {scanClock.format(macro.timestamp).slice(0, 5)}
              {config.enableMacroHunter && '（15 秒波动 ≥ 0.3% 触发）'}
            </p>
          )}
          {!config.enableMacroHunter && !config.enableTechScanner && (
            <p className="mx-3 mt-2 text-[11px] text-warning">开启新闻或 K 线巡航才能寻找开仓信号。巨鲸门仅筛选信号。</p>
          )}
          <GoalControls limits={limits} status={status} editing={editingGoal} edit={editGoal} onSettings={() => setView('settings')} />
          <AdaptiveManagement limits={limits} count={observable.length} onManage={() => setView('management')} />
          {limits.note && !goalMode && <p role="status" className="mx-3 mt-1.5 text-[11px] text-warning">{limits.note}</p>}
          <TradingMetrics status={status} />
        </div>
        <DecisionLog expanded={view === 'log'} onExpand={expandLog} />
      </div>
    </div>
  );
}
