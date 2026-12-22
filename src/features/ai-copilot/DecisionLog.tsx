import { memo, useMemo, useRef, useState } from 'react';
import { Activity, ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, ListTree, Maximize2, Minimize2, Trash2 } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { cn } from '@/shared/lib/cn';
import { listItemVariants } from '@/shared/motion/presets';
import { type AutoTraderLog, type AutoTraderLogLevel, useAutoTraderStore } from './autoTraderStore';

const LOGS_PER_PAGE = 50;
const logDate = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit',
});
const logTime = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

const levels = {
  EXEC: { label: '执行', color: 'text-buy' },
  SKIP: { label: '跳过', color: 'text-muted-foreground' },
  RISK: { label: '风控', color: 'text-warning' },
  INFO: { label: '信息', color: 'text-ai' },
};
type LogFilter = 'all' | AutoTraderLogLevel;
const action = 'grid size-6 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:outline-ring disabled:cursor-default disabled:opacity-30';

export const DecisionLog = memo(function DecisionLog({ expanded, onExpand }: {
  expanded: boolean;
  onExpand: (value: boolean) => void;
}) {
  const logs = useAutoTraderStore(s => s.logs);
  const clearLogs = useAutoTraderStore(s => s.clearLogs);
  const running = useAutoTraderStore(s => s.running);
  const [filter, setFilter] = useState<LogFilter>('all');
  const [logPage, setLogPage] = useState(0);
  const logListRef = useRef<HTMLDivElement>(null);
  const filteredLogs = useMemo(
    () => filter === 'all' ? logs : logs.filter(log => log.level === filter),
    [logs, filter],
  );
  const lastLogPage = Math.max(0, Math.ceil(filteredLogs.length / LOGS_PER_PAGE) - 1);
  const page = Math.min(logPage, lastLogPage);
  const visibleLogDays = useMemo(() => {
    const days = new Map<string, AutoTraderLog[]>();
    for (const log of filteredLogs.slice(page * LOGS_PER_PAGE, (page + 1) * LOGS_PER_PAGE)) {
      const day = logDate.format(log.time);
      const rows = days.get(day) ?? [];
      rows.push(log);
      days.set(day, rows);
    }
    return [...days];
  }, [filteredLogs, page]);

  function goToLogPage(next: number) {
    setLogPage(next);
    logListRef.current?.scrollTo(0, 0);
  }

  const expandLabel = expanded ? '收起决策日志' : '展开决策日志';
  return (
    <section className={cn(
      '@container/log flex min-w-0 flex-1 flex-col bg-card px-3.5',
      expanded ? 'min-h-0' : [
        logs.length ? 'min-h-32' : 'min-h-24',
        'border-t border-border @min-[660px]/trader:min-h-0 @min-[660px]/trader:border-t-0 @min-[660px]/trader:border-l',
      ]
    )}>
      <div className="flex shrink-0 items-center gap-1.5 py-2 text-[11px] text-muted-foreground">
        <ListTree className="size-3.5 text-ai @max-[230px]/log:hidden" aria-hidden />
        <h3 className="text-xs font-semibold text-foreground">决策日志</h3>
        <span className="font-tabular @max-[250px]/log:hidden">{filteredLogs.length}</span>
        <label className="relative ml-auto">
          <select aria-label="日志类型" value={filter}
            onChange={event => {
              setFilter(event.currentTarget.value as LogFilter);
              goToLogPage(0);
            }}
            className="h-6 cursor-pointer appearance-none rounded-md bg-transparent pr-4 pl-1 hover:bg-muted hover:text-foreground focus-visible:outline-ring">
            <option value="all">全部</option>
            {Object.entries(levels).map(([key, { label }]) => <option key={key} value={key}>{label}</option>)}
          </select>
          <ChevronDown className="pointer-events-none absolute top-1.5 right-0.5 size-3" aria-hidden />
        </label>
        {!!logs.length && (
          <button type="button" aria-label="清空全部日志" title="清空全部日志" className={action}
            onClick={() => {
              if (!window.confirm('清空全部决策日志？此操作无法撤销，持仓和成交记录会保留。')) return;
              clearLogs();
              goToLogPage(0);
            }}>
            <Trash2 className="size-3.5" />
          </button>
        )}
        <button className={action} type="button" aria-label={expandLabel} title={expandLabel}
          aria-expanded={expanded} onClick={() => onExpand(!expanded)}>
          {expanded ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
        </button>
      </div>
      <div ref={logListRef} aria-label="决策日志" className="min-h-0 flex-1 overflow-y-auto pb-3">
        {filteredLogs.length === 0 ? (
          <div className="flex items-center gap-2.5 py-1 pr-11 text-[11px] text-muted-foreground">
            <div className="grid size-8 shrink-0 place-items-center rounded-full border border-dashed border-muted-foreground/35 bg-muted">
              <Activity aria-hidden className="size-4" />
            </div>
            {logs.length ? '暂无此类型的日志' :
              <div>
                <p className="mb-0.5 text-foreground/85">{running ? '等待新决策' : '等待启动'}</p>
                <p>执行、跳过和风控记录将显示在这里</p>
              </div>}
          </div>
        ) : (
          visibleLogDays.map(([day, rows]) => (
            <section key={day}>
              <h4 className="font-tabular sticky top-0 z-10 flex items-center gap-2 bg-card pb-1 text-[10px] text-muted-foreground">
                {day}<span aria-hidden className="h-px flex-1 bg-border" />
              </h4>
              <AnimatePresence key={filter + page} initial={false}>
                {rows.map(log => (
                  <motion.div key={log.id} variants={listItemVariants} initial="initial" animate="animate" exit="exit"
                    className="relative ml-1 border-l border-border pb-3 pl-3 text-[11px] last:border-transparent">
                    <div className={cn('mb-0.5 flex items-center gap-2', levels[log.level].color)}>
                      <span aria-hidden className="absolute top-1.5 -left-[3.5px] size-1.5 rounded-full bg-current ring-2 ring-card" />
                      <span className="font-medium">{levels[log.level].label}</span>
                      {log.symbol && <span className="font-medium text-foreground">{log.symbol.replace('USDT', '')}</span>}
                      <time className="font-tabular text-muted-foreground">{logTime.format(log.time)}</time>
                    </div>
                    <p className="font-tabular leading-relaxed text-foreground/80 [overflow-wrap:anywhere]">{log.message}</p>
                    {log.scoreNote && <p className="font-tabular mt-1 text-muted-foreground">{log.scoreNote}</p>}
                  </motion.div>
                ))}
              </AnimatePresence>
            </section>
          ))
        )}
      </div>
      {lastLogPage > 0 && (
        <nav aria-label="日志分页" className="font-tabular flex shrink-0 flex-wrap items-center justify-center gap-1 border-t border-border py-2 text-[10px] text-muted-foreground">
          {[
            { page: 0, label: '最新日志', icon: ChevronsLeft, disabled: page === 0 },
            { page: page - 1, label: '上一页', icon: ChevronLeft, disabled: page === 0 },
            { page: page + 1, label: '下一页', icon: ChevronRight, disabled: page === lastLogPage },
            { page: lastLogPage, label: '最早日志', icon: ChevronsRight, disabled: page === lastLogPage },
          ].map(({ page: target, label, icon: Icon, disabled }, index) => (
            <div key={label} className="flex items-center gap-1">
              {index === 2 && <span className="px-1" aria-live="polite">{page + 1} / {lastLogPage + 1}</span>}
              <button type="button" aria-label={label} title={label} disabled={disabled} onClick={() => goToLogPage(target)} className={action}>
                <Icon className="size-3.5" aria-hidden />
              </button>
            </div>
          ))}
        </nav>
      )}
    </section>
  );
});
