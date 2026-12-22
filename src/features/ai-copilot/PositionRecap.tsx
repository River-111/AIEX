import { useMemo, useState } from 'react';
import { ChevronDown, History } from 'lucide-react';
import { cn, formatPrice, formatSignedUsd } from '@/shared/lib/cn';
import { usePaperStore, type TradeRecord } from '@/shared/paper-engine/paperStore';

const time = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const tone = (pnl: number) => pnl > 0 ? 'text-buy' : pnl < 0 ? 'text-sell' : 'text-foreground';

// Group by the ledger id, never by symbol. Older/truncated history may have
// exits but no entry, in which case even the total from partials is uncertain.
export function completedPositions(history: TradeRecord[]) {
  const groups = new Map<string, TradeRecord[]>();
  for (const r of history) {
    if (r.source !== 'AI_AGENT' || r.deploymentId) continue;
    const key = r.positionId ?? r.id;
    const fills = groups.get(key) ?? [];
    fills.push(r);
    groups.set(key, fills);
  }
  return Array.from(groups.values()).flatMap(fills => {
    const exit = fills.find(r => r.action.startsWith('CLOSE_'));
    if (!exit) return [];
    fills.reverse();
    const entry = fills.find(r => r.action.startsWith('OPEN_'));
    const net = +fills.reduce((sum, r) => sum + (r.realizedPnl ?? 0), 0).toFixed(4);
    return [{ exit, entry, net, fills }];
  }).sort((a, b) => b.exit.timestamp - a.exit.timestamp);
}

export function PositionRecap() {
  const history = usePaperStore(s => s.tradeHistory);
  const closed = useMemo(() => completedPositions(history), [history]);
  const [limit, setLimit] = useState(10);
  if (!closed.length) return (
    <div className="mx-auto flex max-w-72 flex-col items-center gap-2 py-10 text-center">
      <History className="size-8 text-ai" />
      <strong className="text-sm">暂无已平仓的 AI 订单</strong>
      <p className="text-xs leading-relaxed text-muted-foreground">仓位平完后，可以在这里对照开仓依据、每次减仓和最终净盈亏。预演不会写入交易记录。</p>
    </div>
  );
  return (
    <div className="font-tabular space-y-2">
      <p className="mb-3 text-[11px] text-muted-foreground">按 AI 仓位合并分批成交，净盈亏已扣手续费。不含独立部署的策略。</p>
      {closed.slice(0, limit).map(({ exit, entry, net, fills }) => (
        <details key={exit.id} className="group rounded-xl border border-border bg-background/40 open:border-ai/30">
          <summary className="flex cursor-pointer list-none items-center gap-2 p-3 focus-visible:outline-ring">
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-1 text-xs font-semibold">{exit.symbol}
                <span className={exit.action === 'CLOSE_LONG' ? 'text-buy' : 'text-sell'}>{exit.action === 'CLOSE_LONG' ? '多' : '空'}</span>
                {!entry && <span className="text-[10px] text-warning">记录不全</span>}
              </p>
              <p className="mt-1 truncate text-[10px] text-muted-foreground">{time.format(exit.timestamp)} · {exit.note || '已平仓'}</p>
            </div>
            <span className={cn('text-xs font-medium', tone(net))}>{formatSignedUsd(net)} U</span>
            <ChevronDown className="size-3.5 shrink-0 text-muted-foreground group-open:rotate-180" />
          </summary>
          <div className="mx-3 space-y-2 border-t border-border py-3 text-[11px] text-muted-foreground">
            {entry?.aiDecision && <p className="text-ai">{entry.aiDecision.planLabel} · 置信度 {entry.aiDecision.confidence}%</p>}
            {!entry && <p>未找到开仓记录，金额仅合计留存的成交。</p>}
            {exit.lastTrail && <p className="rounded-lg bg-ai/10 p-2 leading-relaxed">
              <span className="text-ai">最近移损 · {time.format(exit.lastTrail.time)}</span>
              <br />{formatPrice(exit.lastTrail.from, exit.symbol)} → {formatPrice(exit.lastTrail.to, exit.symbol)} · {exit.lastTrail.reason}
            </p>}
            {fills.map(r => (
              <div key={r.id} className="border-l-2 border-ai/35 pl-2">
                <p className="flex flex-wrap items-center gap-1.5 text-foreground">
                  <span>{r.action.startsWith('OPEN_') ? '开仓' : r === exit ? '平仓' : '减仓'}</span>
                  <span>{formatPrice(r.price, r.symbol)} × {r.size}</span>
                  {r.realizedPnl != null && <span className={cn('ml-auto', tone(r.realizedPnl))}>{formatSignedUsd(r.realizedPnl)} U</span>}
                </p>
                <p className="mt-0.5 text-[10px]">{time.format(r.timestamp)}{r.stopLoss && <> · 止损 {formatPrice(r.stopLoss, r.symbol)}</>}</p>
                <p className="mt-0.5 leading-relaxed [overflow-wrap:anywhere]">{r.note ?? r.triggerTitle}</p>
                {r.riskWarning && !r.note?.includes(r.riskWarning) && <p className="text-warning">{r.riskWarning}</p>}
              </div>
            ))}
          </div>
        </details>
      ))}
      {closed.length > limit && <button type="button" className="w-full cursor-pointer py-2 text-xs text-ai" onClick={() => setLimit(limit + 10)}>加载更多</button>}
    </div>
  );
}
