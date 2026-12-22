import { Popover, PopoverContent, PopoverTrigger } from '@ui-sdk/react/popover';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, Bot, ChevronDown, TrendingUp, Wallet } from 'lucide-react';
import { cn, formatSignedUsd, formatUsd } from '@/shared/lib/cn';
import { subAccountCash, usePaperStore } from '@/shared/paper-engine/paperStore';
import { AccountTransferModal } from './AccountTransferModal';

import { RETURN_SOURCES, summarizeTradeOrigins, type ReturnSource } from './tradeReturnBreakdown';

const chartH = 72;
const padX = 6;
const padY = 6;

const pointTimeFormat = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const winRateFormat = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 });

interface CurvePoint {
  label: string;
  cumPnl: number;
}

function getLocalDayKey(ts: number): string {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatDayLabel(dayKey: string, todayKey: string): string {
  if (dayKey === todayKey) return '今天';
  return dayKey.slice(5); // MM-DD
}

export function EquityPnlPopover({
  compact,
  hasPositions,
  totalEquity,
  frozenOrderMargin,
  totalUnrealizedPnl,
}: {
  compact: boolean;
  hasPositions: boolean;
  totalEquity: number;
  frozenOrderMargin: number;
  totalUnrealizedPnl: number;
}) {
  const subCash = usePaperStore(subAccountCash);
  const mainBalance = usePaperStore((s) => s.mainBalance);
  const availableBalance = usePaperStore((s) => s.availableBalance);
  const aiCapitalBase = usePaperStore((s) => s.aiCapitalBase);
  const accountPnl = +(totalEquity - aiCapitalBase).toFixed(2);
  const tradeHistory = usePaperStore((s) => s.tradeHistory);

  const assetBarRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [chartElement, setChartElement] = useState<SVGSVGElement | null>(null);
  const [chartW, setChartW] = useState(380);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  function changeOpen(nextOpen: boolean) {
    setOpen(nextOpen);
    if (!nextOpen) setHoverIdx(null);
  }

  function openTransfer() {
    changeOpen(false);
    setTransferOpen(true);
  }

  useEffect(() => {
    if (!chartElement) return;
    const updateWidth = (width: number) => {
      if (width > padX * 2) setChartW(Math.round(width));
    };
    updateWidth(chartElement.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) => updateWidth(entry.contentRect.width));
    observer.observe(chartElement);
    return () => observer.disconnect();
  }, [chartElement]);

  const history = useMemo(() => {
    const closedRecords = summarizeTradeOrigins(tradeHistory);
    const sourceTotals = new Map<ReturnSource, { profit: number; loss: number; count: number; wins: number }>();
    const emptyTotals = { profit: 0, loss: 0, count: 0, wins: 0 };
    for (const { origin, realized } of closedRecords) {
      const totals = sourceTotals.get(origin) ?? { ...emptyTotals };
      totals.profit += Math.max(0, realized);
      totals.loss += Math.min(0, realized);
      totals.count++;
      if (realized > 0) totals.wins++;
      sourceTotals.set(origin, totals);
    }
    const sourceRows = RETURN_SOURCES
      .map(({ id, label }) => {
        const totals = sourceTotals.get(id) ?? emptyTotals;
        return { id, label, ...totals, net: totals.profit + totals.loss };
      })
      .sort((a, b) => Number(b.count > 0) - Number(a.count > 0) || b.net - a.net);

    const points: CurvePoint[] = [{ label: '起始', cumPnl: 0 }];
    const dailyMap = new Map<string, { realized: number; trades: number }>();
    let running = 0;
    let maxIdx = 0;
    let minIdx = 0;
    for (const { trade, realized } of closedRecords) {
      running += realized;
      const cumPnl = +running.toFixed(2);
      if (cumPnl > points[maxIdx].cumPnl) maxIdx = points.length;
      if (cumPnl < points[minIdx].cumPnl) minIdx = points.length;
      points.push({ label: pointTimeFormat.format(trade.timestamp), cumPnl });

      const key = getLocalDayKey(trade.timestamp);
      const day = dailyMap.get(key) ?? { realized: 0, trades: 0 };
      day.realized += realized;
      day.trades++;
      dailyMap.set(key, day);
    }

    const days = [...dailyMap].sort(([a], [b]) => b.localeCompare(a)).slice(0, 10);
    const wins = sourceRows.reduce((sum, row) => sum + row.wins, 0);
    return {
      points, days, maxIdx, minIdx, realized: running, closedCount: closedRecords.length, sourceRows,
      winRate: closedRecords.length ? winRateFormat.format(wins / closedRecords.length) : '—',
      maxPnl: points[maxIdx].cumPnl,
      minPnl: points[minIdx].cumPnl,
    };
  }, [tradeHistory]);

  const todayKey = getLocalDayKey(Date.now());
  const dailyList = useMemo(() => {
    const days = history.days.some(([key]) => key === todayKey)
      ? history.days
      : [[todayKey, { realized: 0, trades: 0 }] as const, ...history.days.slice(0, 9)];
    return days.map(([dayKey, day]) => ({ ...day, dayKey, label: formatDayLabel(dayKey, todayKey) }));
  }, [history.days, todayKey]);
  const maxAbsDaily = Math.max(1, ...dailyList.map((day) => Math.abs(day.realized)));
  const currentRealized = history.points[history.points.length - 1].cumPnl;
  const documentedPnl = +(history.realized + totalUnrealizedPnl).toFixed(2);
  const reconciliationDifference = +(accountPnl - documentedPnl).toFixed(2);

  const { coords, zeroY, linePath, areaPath, isPositive } = useMemo(() => {
    const pts = history.points;
    const minV = Math.min(0, history.minPnl);
    const maxV = Math.max(0, history.maxPnl);
    const span = maxV - minV || 100;
    const plotW = chartW - padX * 2;
    const plotH = chartH - padY * 2;

    const toY = (v: number) => padY + ((maxV - v) / span) * plotH;
    const toX = (idx: number) =>
      pts.length <= 1 ? padX + plotW / 2 : padX + (idx / (pts.length - 1)) * plotW;

    const mapped = pts.map((pt, idx) => ({
      x: toX(idx),
      y: toY(pt.cumPnl),
      pt,
    }));

    const zY = toY(0);
    const line = mapped
      .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
      .join(' ');
    const area =
      mapped.length > 1
        ? `${line} L ${mapped[mapped.length - 1].x.toFixed(1)} ${zY.toFixed(1)} L ${mapped[0].x.toFixed(1)} ${zY.toFixed(1)} Z`
        : '';

    return {
      coords: mapped,
      zeroY: zY,
      linePath: line,
      areaPath: area,
      isPositive: currentRealized >= 0,
    };
  }, [history, currentRealized, chartW]);

  const activePoint =
    hoverIdx !== null && coords[hoverIdx] ? coords[hoverIdx] : coords[coords.length - 1];
  const strokeColor = isPositive ? 'var(--buy)' : 'var(--sell)';
  const rangeSpan = history.maxPnl - history.minPnl;
  const toRangePercent = (pnl: number) =>
    rangeSpan > 0 ? ((pnl - history.minPnl) / rangeSpan) * 100 : 50;
  const currentPercent = toRangePercent(currentRealized);
  const zeroPercent = toRangePercent(0);
  const currentPnlLabel = `累计已实现盈亏 ${formatSignedUsd(currentRealized)} U`;

  return (
    <>
      <Popover open={open} onOpenChange={changeOpen} openOnHover delay={120} closeDelay={180}>
        <div
          ref={assetBarRef}
          className={cn(
            'flex min-w-0 items-center gap-2 rounded-full bg-muted/80 px-2.5 py-1.5 transition-colors',
            open ? 'bg-secondary' : 'hover:bg-secondary'
          )}
        >
          <PopoverTrigger
            type="button"
            title="点击或悬停查看双账户资金、收益趋势与每日收益明细"
            className="flex min-w-0 items-center gap-2.5 whitespace-nowrap rounded-md cursor-pointer text-left"
          >
            <div className="flex items-center gap-1 text-xs">
              <span className="text-muted-foreground">AI 账户</span>
              <span className="text-[13px] font-semibold tracking-tight text-foreground">{formatUsd(totalEquity)} U</span>
            </div>
            {!compact && <>
            {[
              { label: '已实现盈亏', value: history.realized },
              ...(hasPositions ? [{ label: '未实现盈亏', value: totalUnrealizedPnl }] : []),
            ].map(({ label, value }) => (
              <div key={label} className={cn("hidden items-center gap-1 border-l border-border pl-2.5 text-xs",
                label === "已实现盈亏" ? "min-[1200px]:flex" : "min-[900px]:flex")}>
                <span className="text-muted-foreground">{label}</span>
                <span className={cn(
                  'font-tabular whitespace-nowrap text-[13px] font-semibold tracking-tight',
                  value > 0 ? 'text-buy' : value < 0 ? 'text-sell' : 'text-foreground'
                )}>
                  {formatSignedUsd(value)} U
                </span>
              </div>
            ))}
            <div className="hidden items-center gap-1 border-l border-border pl-2.5 text-xs min-[1440px]:flex">
              <span className="text-muted-foreground">胜率</span>
              <span className="font-tabular text-[13px] font-semibold tracking-tight text-foreground">
                {history.winRate}
              </span>
            </div>
            </>}
            <ChevronDown
              className={cn(
                'size-3 shrink-0 text-muted-foreground transition-transform duration-150',
                open && 'rotate-180'
              )}
              aria-hidden="true"
            />
          </PopoverTrigger>

          {!compact && <>
          <div className="hidden h-3.5 w-px bg-secondary sm:block" />

          <button
            type="button"
            onClick={openTransfer}
            title="主账户 ⇄ AI 交易账户 资金划转"
            className="hidden shrink-0 items-center gap-1 rounded-md bg-ai/15 px-2 py-0.5 text-[11px] font-medium text-ai ring-1 ring-ai/30 transition-colors hover:bg-ai/25 cursor-pointer sm:inline-flex"
          >
            <ArrowLeftRight className="h-3 w-3" />
            <span>划转</span>
          </button>
          </>}
        </div>

        <PopoverContent
          aria-label="双账户资金概览"
          anchor={assetBarRef.current}
          side="bottom"
          align="end"
          sideOffset={8}
          collisionPadding={12}
          initialFocus="content"
          className="z-50 w-[420px] max-w-[min(calc(100vw-1.5rem),var(--available-width,100vw))] rounded-xl border border-border bg-popover/85 text-popover-foreground shadow-2xl backdrop-blur-md backdrop-saturate-125 motion-safe:transition-opacity motion-safe:duration-150 data-[starting-style]:opacity-0 data-[ending-style]:opacity-0"
        >
          <div className="max-h-[min(calc(100dvh-5rem),var(--available-height,100dvh))] overflow-y-auto rounded-xl p-3">
            {/* 双账户资金总览 + 一键划转 */}
            <div className="mb-2.5 rounded-lg border border-border bg-muted/50 p-2.5 font-tabular">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[10px] font-medium text-muted-foreground">
                  双账户资金概览
                </span>
                <button
                  type="button"
                  onClick={openTransfer}
                  className="inline-flex items-center gap-1 rounded bg-ai/15 px-1.5 py-0.5 text-[10px] font-medium text-ai hover:bg-ai/25 transition-colors cursor-pointer"
                >
                  <ArrowLeftRight className="h-2.5 w-2.5" />
                  资金划转
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="rounded-md bg-background/60 px-2 py-1.5">
                  <div className="flex items-center gap-1 text-[10px] text-muted-foreground">
                    <Wallet className="h-2.5 w-2.5 text-warning" />
                    <span>主账户</span>
                  </div>
                  <div className="mt-0.5 font-semibold text-foreground">
                    {formatUsd(mainBalance)} U
                  </div>
                </div>
                <div className="rounded-md bg-background/60 px-2 py-1.5 ring-1 ring-ai/25">
                  <div className="flex items-center gap-1 text-[10px] text-ai">
                    <Bot className="h-2.5 w-2.5" />
                    <span>AI 交易账户</span>
                  </div>
                  <div className="mt-0.5 font-semibold text-foreground">
                    {formatUsd(totalEquity)} U
                  </div>
                  <div className="text-[9.5px] text-muted-foreground">
                    可用 {formatUsd(availableBalance)} U
                  </div>
                  {subCash > 0 && <div className="text-[10px] text-muted-foreground">子账户可用 {formatUsd(subCash)} U</div>}
                  {frozenOrderMargin > 0 && (
                    <div className="text-[9.5px] text-muted-foreground">
                      挂单冻结 {formatUsd(frozenOrderMargin)} U
                    </div>
                  )}
                </div>
              </div>
            </div>

            <h2 className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <TrendingUp className="h-3.5 w-3.5 text-buy" />
              已实现盈亏趋势
            </h2>

            <dl className="mb-2 grid grid-cols-3 gap-1.5 rounded-lg border border-border bg-muted/45 p-2 text-[10px] font-tabular">
              <div className="min-w-0">
                <dt className="text-muted-foreground">已实现盈亏</dt>
                <dd className={history.realized >= 0 ? 'text-buy' : 'text-sell'}>{formatSignedUsd(history.realized)} U</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-muted-foreground">未实现盈亏</dt>
                <dd className={totalUnrealizedPnl >= 0 ? 'text-buy' : 'text-sell'}>{formatSignedUsd(totalUnrealizedPnl)} U</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-muted-foreground">结算笔数</dt>
                <dd className="text-foreground">{history.closedCount}</dd>
              </div>
            </dl>

            <div className="mb-2.5 px-2 pt-1 font-tabular">
              <div className="mb-1.5 flex items-baseline justify-between gap-2">
                <span className="text-xs font-medium text-foreground">
                  {formatSignedUsd(history.minPnl)} U
                </span>
                <span className="text-center text-[10px] text-muted-foreground">历史已实现盈亏范围</span>
                <span className="text-xs font-medium text-foreground">
                  {formatSignedUsd(history.maxPnl)} U
                </span>
              </div>
              <div
                role="meter"
                aria-label="历史已实现盈亏范围"
                aria-valuemin={history.minPnl}
                aria-valuemax={history.maxPnl}
                aria-valuenow={currentRealized}
                aria-valuetext={currentPnlLabel}
                title={currentPnlLabel}
                className="relative h-4"
              >
                <div className="relative h-1.5 overflow-hidden rounded-full bg-muted">
                  <span
                    className={cn('absolute inset-y-0', isPositive ? 'bg-buy' : 'bg-sell')}
                    style={{
                      left: `${Math.min(zeroPercent, currentPercent)}%`,
                      width: `${Math.abs(currentPercent - zeroPercent)}%`,
                    }}
                  />
                </div>
                <span
                  className="absolute top-2 h-1.5 w-2.5 -translate-x-1/2 bg-foreground [clip-path:polygon(50%_0%,100%_100%,0%_100%)]"
                  style={{ left: `${currentPercent}%` }}
                />
              </div>
            </div>

            {/* 收益趋势折线图（悬停可看各节点收益） */}
            <div className="mb-3 rounded-lg border border-border/80 bg-background/60 p-1.5">
              <div className="mb-1 flex items-center justify-between text-[10px] font-tabular">
                <span className="text-muted-foreground">
                  {history.closedCount ? activePoint?.pt.label : '暂无结算记录'}
                </span>
                <span
                  className={cn(
                    'font-semibold',
                    (activePoint?.pt.cumPnl ?? 0) >= 0 ? 'text-buy' : 'text-sell'
                  )}
                >
                  累计已实现 {formatSignedUsd(activePoint?.pt.cumPnl ?? 0)} USDT
                </span>
              </div>

              <svg
                ref={setChartElement}
                viewBox={`0 0 ${chartW} ${chartH}`}
                className="h-[72px] w-full overflow-visible select-none"
                onMouseLeave={() => setHoverIdx(null)}
                onMouseMove={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  if (rect.width <= 0 || coords.length <= 1) return;
                  const scale = Math.min(rect.width / chartW, rect.height / chartH);
                  if (scale <= 0) return;
                  const padding = (rect.width - chartW * scale) / 2;
                  const x = (e.clientX - rect.left - padding) / scale;
                  const fraction = (x - padX) / (chartW - padX * 2);
                  setHoverIdx(Math.max(0, Math.min(coords.length - 1, Math.round(fraction * (coords.length - 1)))));
                }}
              >
                <defs>
                  <linearGradient id="equity-pnl-area" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={strokeColor} stopOpacity="0.28" />
                    <stop offset="100%" stopColor={strokeColor} stopOpacity="0.02" />
                  </linearGradient>
                </defs>

                {/* 0 轴基准虚线 */}
                <line
                  x1={padX}
                  y1={zeroY}
                  x2={chartW - padX}
                  y2={zeroY}
                  stroke="var(--border)"
                  strokeDasharray="3 3"
                  strokeWidth="1"
                />

                {/* 渐变面积 + 折线 */}
                {areaPath && <path d={areaPath} fill="url(#equity-pnl-area)" />}
                {linePath && (
                  <path
                    d={linePath}
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth="1.75"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                )}

                {/* 最高点与最低点标记 */}
                {coords[history.maxIdx] && history.maxPnl > 0 && (
                  <circle
                    cx={coords[history.maxIdx].x}
                    cy={coords[history.maxIdx].y}
                    r="3"
                    fill="var(--buy)"
                  />
                )}
                {coords[history.minIdx] && history.minPnl < 0 && (
                  <circle
                    cx={coords[history.minIdx].x}
                    cy={coords[history.minIdx].y}
                    r="3"
                    fill="var(--sell)"
                  />
                )}

                {/* 当前悬停 / 最新节点指示 */}
                {activePoint && history.closedCount > 0 && (
                  <>
                    <line
                      x1={activePoint.x}
                      y1={padY}
                      x2={activePoint.x}
                      y2={chartH - padY}
                      stroke="var(--muted-foreground)"
                      strokeOpacity="0.35"
                      strokeDasharray="2 2"
                      strokeWidth="1"
                    />
                    <circle
                      cx={activePoint.x}
                      cy={activePoint.y}
                      r="4"
                      fill={strokeColor}
                      stroke="var(--popover)"
                      strokeWidth="1.5"
                    />
                  </>
                )}
              </svg>
            </div>

            <details className="mb-3 rounded-lg border border-border bg-muted/35 px-2.5 py-2 text-[10px] font-tabular">
              <summary className="cursor-pointer text-muted-foreground">
                <span className="ml-1">账户权益盈亏</span>
                <strong className={cn('ml-1.5', accountPnl >= 0 ? 'text-buy' : 'text-sell')}>{formatSignedUsd(accountPnl)} U</strong>
                {reconciliationDifference !== 0 && (
                  <span className="ml-2 text-warning">对账差额 {formatSignedUsd(reconciliationDifference)} U</span>
                )}
              </summary>
              <dl className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 border-t border-border pt-2">
                <dt className="text-muted-foreground">当前账户权益</dt>
                <dd className="text-right">{formatUsd(totalEquity)} U</dd>
                <dt className="text-muted-foreground">净投入本金</dt>
                <dd className="text-right">{formatUsd(aiCapitalBase)} U</dd>
                <dt className="text-muted-foreground">已实现与未实现盈亏合计</dt>
                <dd className="text-right">{formatSignedUsd(documentedPnl)} U</dd>
              </dl>
              {reconciliationDifference !== 0 && (
                <p className="mt-2 leading-relaxed text-muted-foreground">差额为「账户权益减净投入本金」与「本地已实现加当前未实现盈亏」之差。现有成交明细无法完整解释这部分差额。</p>
              )}
            </details>

            <div className="mb-3 font-tabular">
              <div className="mb-1.5 flex items-baseline justify-between gap-2">
                <h3 className="text-[11px] font-medium text-foreground">按来源结算明细</h3>
                <span className="text-[10px] text-muted-foreground">USDT</span>
              </div>
              <div className="overflow-x-auto">
                <table aria-label="按来源结算明细" className="w-full min-w-[22rem] text-[10px]">
                  <thead className="border-b border-border text-muted-foreground">
                    <tr>
                      <th scope="col" className="py-1 pr-1.5 text-left font-normal">来源</th>
                      <th scope="col" aria-sort="descending" className="px-1 py-1 text-right font-semibold text-foreground">净盈亏</th>
                      <th scope="col" className="px-1 py-1 text-right font-normal">胜率</th>
                      <th scope="col" className="px-1 py-1 text-right font-normal">盈利合计</th>
                      <th scope="col" className="px-1 py-1 text-right font-normal">亏损合计</th>
                      <th scope="col" className="py-1 pl-1.5 text-right font-normal">结算笔数</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70">
                    {history.sourceRows.map(({ id, label, profit, loss, count, wins, net }) => (
                      <tr key={id}>
                        <th scope="row" className={cn('py-1.5 pr-1.5 text-left font-medium', count ? 'text-foreground' : 'text-muted-foreground')}>
                          {label}
                        </th>
                        <td className={cn('px-1 py-1.5 text-right font-semibold whitespace-nowrap', net > 0 ? 'text-buy' : net < 0 ? 'text-sell' : 'text-muted-foreground')}>
                          {formatSignedUsd(net)}
                        </td>
                        <td className={cn('px-1 py-1.5 text-right whitespace-nowrap', count ? 'text-foreground' : 'text-muted-foreground')}>
                          {count ? winRateFormat.format(wins / count) : '—'}
                        </td>
                        <td className={cn('px-1 py-1.5 text-right whitespace-nowrap', profit > 0 ? 'text-buy' : 'text-muted-foreground')}>
                          {formatSignedUsd(profit)}
                        </td>
                        <td className={cn('px-1 py-1.5 text-right whitespace-nowrap', loss < 0 ? 'text-sell' : 'text-muted-foreground')}>
                          {formatSignedUsd(loss)}
                        </td>
                        <td className={cn('py-1.5 pl-1.5 text-right', count ? 'text-foreground' : 'text-muted-foreground')}>
                          {count}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* 每日收益明细 */}
            <div>
              <div className="mb-1.5 flex items-center justify-between text-[10px] text-muted-foreground">
                <span>每日已实现盈亏</span>
                <span className="font-tabular">共 {history.closedCount} 笔已结算</span>
              </div>
              <div className="max-h-40 space-y-1 overflow-y-auto pr-0.5 font-tabular">
                {dailyList.map((day) => {
                  const barPct = Math.min(
                    100,
                    Math.max(4, Math.round((Math.abs(day.realized) / maxAbsDaily) * 100))
                  );
                  const positive = day.realized >= 0;
                  return (
                    <div
                      key={day.dayKey}
                      className="rounded-md bg-muted/45 px-2 py-1.5 text-[11px]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span className="font-medium text-foreground">{day.label}</span>
                          <span className="text-[10px] text-muted-foreground">
                            {day.trades} 笔
                          </span>
                        </div>
                        <span
                          className={cn(
                            'font-semibold',
                            positive ? 'text-buy' : 'text-sell'
                          )}
                        >
                          {formatSignedUsd(day.realized)} U
                        </span>
                      </div>
                      <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-secondary/70">
                        <div
                          style={{ width: `${barPct}%` }}
                          className={cn(
                            'h-full rounded-full transition-all',
                            positive ? 'bg-buy/75' : 'bg-sell/75'
                          )}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </PopoverContent>
      </Popover>

      <AccountTransferModal
        open={transferOpen}
        onClose={() => setTransferOpen(false)}
        aiTotalEquity={totalEquity}
      />
    </>
  );
}
