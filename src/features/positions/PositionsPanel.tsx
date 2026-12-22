import { PanelHeaderSlot } from '@/shared/ui/panelHeaderSlot';
import './positions.css';
import { GlassLayer } from '@/components/liquid-glass/glass-layer';
import { usePositionSelection } from '@/shared/paper-engine/positionSelection';
import { useContext, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bot, GitBranch, List, User, XCircle } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useMarketStore } from '@/shared/binance/marketStore';
import { cn, formatPrice, formatSignedUsd, formatUsd } from '@/shared/lib/cn';
import { listItemVariants } from '@/shared/motion/presets';
import {
  calcBreakevenStop,
  calcPositionMetrics,
  calcPositionSettlement,
  type Position,
  type TradeRecord,
  usePaperStore,
} from '@/shared/paper-engine/paperStore';
import { AiEntryDetails } from './AiEntryDetails';
import { PositionProtection } from './PositionProtection';
import { TradeHistoryFlow } from './TradeHistoryFlow';
import { isClosingTrade, TradeHistoryReturns } from './TradeHistoryReturns';

type BottomTab = 'positions' | 'orders' | 'history';
type HistoryViewMode = 'flow' | 'table';

const historyDateTime = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

function PositionExitPreview({ position, price, stop = false, edit }: {
  position: Position; price?: number; stop?: boolean; edit: () => void;
}) {
  const hasPrice = price !== undefined && Number.isFinite(price) && price > 0;
  const net = hasPrice ? calcPositionSettlement(position, price).netRealizedPnl : undefined;
  return (
    <div className="pos-exit flex flex-col items-end gap-0.5">
      <span className="pos-exit-name text-muted-foreground">{stop ? '止损' : '止盈'}</span>
      <button type="button" aria-label={position.symbol + (stop ? ' 设置止损' : ' 设置止盈')}
        onClick={event => { event.stopPropagation(); edit(); }}
        className={cn('cursor-pointer whitespace-nowrap rounded underline-offset-4 hover:underline',
          hasPrice ? (!stop || position.breakevenMoved ? 'text-buy' : 'text-sell')
            : 'border border-border bg-secondary px-1.5 py-0.5 font-medium text-foreground hover:bg-accent')}>
        {hasPrice ? formatPrice(price, position.symbol) : '去设置'}
      </button>
      {net !== undefined && (
        <span className={cn('text-[10px]', net === 0 ? 'text-muted-foreground' : net > 0 ? 'text-buy' : 'text-sell')}>
          <span className="pos-estimate text-muted-foreground">预计盈亏 </span>{formatSignedUsd(net)}
        </span>
      )}
    </div>
  );
}

function formatBreakevenTime(ts: number): string {
  return new Date(ts).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

function BreakevenBadge({
  pos,
  partialRecord,
}: {
  pos: Position;
  partialRecord?: TradeRecord;
}) {
  const badgeRef = useRef<HTMLSpanElement>(null);
  const [anchor, setAnchor] = useState<{ x: number; y: number; placeBelow: boolean } | null>(null);

  const info = pos.breakevenInfo;
  const triggeredAt = info?.triggeredAt ?? partialRecord?.timestamp;
  const triggerPrice = info?.triggerPrice ?? partialRecord?.price;
  const closedSize = info?.closedSize ?? partialRecord?.size;
  const closeRatioPct = Math.round((info?.closeRatio ?? 0.5) * 100);
  const initialMargin = info?.initialMargin ?? pos.margin * 2;
  const releasedMargin = info?.releasedMargin ?? Math.max(0, initialMargin - pos.margin);
  const realizedPnl = info?.realizedPnl ?? partialRecord?.realizedPnl;
  const baseAsset = pos.symbol.replace('USDT', '');

  const openTip = () => {
    const rect = badgeRef.current?.getBoundingClientRect();
    if (!rect) return;
    const centerX = rect.left + rect.width / 2;
    const clampedX = Math.max(160, Math.min(window.innerWidth - 160, centerX));
    const placeBelow = rect.top < 240;
    setAnchor({
      x: clampedX,
      y: placeBelow ? rect.bottom + 8 : rect.top - 8,
      placeBelow,
    });
  };

  const closeTip = () => setAnchor(null);

  return (
    <>
      <span
        ref={badgeRef}
        tabIndex={0}
        onMouseEnter={openTip}
        onMouseLeave={closeTip}
        onFocus={openTip}
        onBlur={closeTip}
        className="cursor-help rounded bg-buy/15 px-1 py-px text-[9px] font-medium text-buy transition-colors hover:bg-buy/25 focus:outline-none focus:ring-1 focus:ring-buy/50"
      >
        🛡️已保本
      </span>
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {anchor && (
              <div
                style={{
                  position: 'fixed',
                  left: anchor.x,
                  top: anchor.y,
                  transform: anchor.placeBelow
                    ? 'translate(-50%, 0)'
                    : 'translate(-50%, -100%)',
                }}
                className="pointer-events-none z-50"
              >
                <motion.div
                  initial={{ opacity: 0, y: anchor.placeBelow ? -4 : 4, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: anchor.placeBelow ? -4 : 4, scale: 0.97 }}
                  transition={{ duration: 0.14 }}
                  className="w-76 rounded-lg border border-border bg-popover p-3 text-[11px] text-popover-foreground shadow-xl"
                >
                  {/* 标题 + 触发时间 */}
                  <div className="mb-2 flex items-center justify-between gap-2 border-b border-border/70 pb-2">
                    <div className="flex items-center gap-1.5 font-semibold text-buy">
                      <span>🛡️</span>
                      <span>已落袋保本 ({closeRatioPct}%)</span>
                    </div>
                    <span className="text-[10px] text-muted-foreground font-tabular">
                      {triggeredAt ? formatBreakevenTime(triggeredAt) : '已触发'}
                    </span>
                  </div>

                  {/* 核心账单数据 */}
                  <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-[11px] font-tabular">
                    <div>
                      <div className="text-[10px] text-muted-foreground">初始本金 (保证金)</div>
                      <div className="font-medium text-foreground">
                        {formatUsd(initialMargin)} U
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-muted-foreground">已收回 / 剩余本金</div>
                      <div className="font-medium text-foreground">
                        {formatUsd(releasedMargin)} / {formatUsd(pos.margin)} U
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-muted-foreground">保本已平仓</div>
                      <div className="font-medium text-foreground">
                        {closedSize !== undefined ? `${closedSize} ${baseAsset}` : `${closeRatioPct}% 仓位`}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-muted-foreground">已落袋净利</div>
                      <div className="font-semibold text-buy">
                        {realizedPnl !== undefined ? `${formatSignedUsd(realizedPnl)} U` : '已锁定利润'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-muted-foreground">开仓均价 / 触发价</div>
                      <div className="font-medium text-foreground">
                        {formatPrice(pos.entryPrice, pos.symbol)}
                        {triggerPrice !== undefined
                          ? ` → ${formatPrice(triggerPrice, pos.symbol)}`
                          : ''}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-muted-foreground">当前止损价</div>
                      <div className="font-semibold text-buy">
                        {pos.stopLoss !== undefined
                          ? formatPrice(pos.stopLoss, pos.symbol)
                          : '--'}
                      </div>
                    </div>
                  </div>

                  {/* 底部大白话结论 */}
                  <div className="mt-2.5 rounded-md bg-muted/70 px-2 py-1.5 text-[10px] leading-relaxed text-muted-foreground">
                    剩余 <span className="font-medium text-foreground font-tabular">{pos.size} {baseAsset}</span>{' '}
                    止损已移至保本价或进一步收紧，实际平仓盈亏按触发时的行情结算。
                  </div>
                </motion.div>
              </div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </>
  );
}

export function PositionsPanel({ view: tab, fullPage = false }: { view: BottomTab; fullPage?: boolean }) {
  const [historyView, setHistoryView] = useState<HistoryViewMode>(fullPage ? 'table' : 'flow');
  const [showAllTrades, setShowAllTrades] = useState(false);
  const tickers = useMarketStore((s) => tab === 'positions' ? s.tickers : undefined);

  const selectedId = usePositionSelection(s => s.selected?.id);
  function selectPosition(pos: Position) {
    const market = useMarketStore.getState();
    if (market.activeSymbol !== pos.symbol) market.setActiveSymbol(pos.symbol);
    usePositionSelection.getState().select(pos);
  }

  const positions = usePaperStore((s) => s.positions);
  const subAccounts = usePaperStore(s => s.subAccounts);
  const accountLabel = (id?: string) => id && (
    <div className="mt-1 max-w-44 truncate text-[11px] font-normal text-muted-foreground">
      {subAccounts.find(a => a.id === id)?.name ?? '子账户'}
    </div>
  );
  const [editing, setEditing] = useState<{ id: string; focus: 'takeProfit' | 'stopLoss' }>();
  const target = editing && positions.find(p => p.id === editing.id);
  const openOrders = usePaperStore((s) => s.openOrders);
  const tradeHistory = usePaperStore((s) => s.tradeHistory);
  const firstEntries = useMemo(() => {
    const entries = new Map<string, TradeRecord>();
    // Newest first, so the original entry wins over additions at the same timestamp.
    for (const rec of tradeHistory) {
      if (rec.positionId && rec.action.startsWith('OPEN_')) entries.set(rec.positionId, rec);
    }
    return entries;
  }, [tradeHistory]);
  const [opening, setOpening] = useState<TradeRecord>();
  function showEntry(fill: TradeRecord) {
    usePositionSelection.getState().selectEntry(fill.id);
    setOpening(fill);
  }
  const visibleTrades = fullPage && historyView === 'table' && !showAllTrades
    ? tradeHistory.filter(isClosingTrade)
    : tradeHistory;
  const closePosition = usePaperStore((s) => s.closePosition);
  const cancelOrder = usePaperStore((s) => s.cancelOrder);

  const headerSlot = useContext(PanelHeaderSlot);
  const viewSwitch = tab === 'history' && (
    <div className="inline-flex items-center rounded-md border border-border bg-muted/50 p-0.5 text-[11px]">
      <button
        type="button"
        data-glass-host={fullPage ? undefined : ''}
        aria-pressed={historyView === 'flow'}
        onClick={() => setHistoryView('flow')}
        className={cn(
          'inline-flex items-center gap-1 rounded px-2 py-0.5 transition-colors cursor-pointer',
          historyView === 'flow'
            ? 'bg-card text-foreground font-medium shadow-xs'
            : 'text-muted-foreground hover:text-foreground'
        )}
      >
        {!fullPage && <GlassLayer material="tinted" pull={false} />}
        <GitBranch className="h-3 w-3" /> 节点视图
      </button>
      <button
        type="button"
        data-glass-host={fullPage ? undefined : ''}
        aria-pressed={historyView === 'table'}
        onClick={() => setHistoryView('table')}
        className={cn(
          'inline-flex items-center gap-1 rounded px-2 py-0.5 transition-colors cursor-pointer',
          historyView === 'table'
            ? 'bg-card text-foreground font-medium shadow-xs'
            : 'text-muted-foreground hover:text-foreground'
        )}
      >
        {!fullPage && <GlassLayer material="tinted" pull={false} />}
        <List className="h-3 w-3" /> 列表视图
      </button>
    </div>
  );

  return (
    <section className={cn('flex h-full min-h-0 min-w-0 w-full flex-col overflow-hidden', tab === 'positions' && 'positions-panel', fullPage && 'rounded-xl border border-border bg-card')}>
      {fullPage && tab === 'history' && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h1 className="text-base font-semibold text-foreground">交易记录</h1>
            <span className="text-xs text-muted-foreground font-tabular">{`共 ${tradeHistory.length} 条成交`}</span>
          </div>
          {viewSwitch}
        </div>
      )}
      {!fullPage && headerSlot && createPortal(viewSwitch, headerSlot)}

      {tab === 'positions' && target && editing && (
        <PositionProtection key={target.id} position={target} focus={editing.focus} close={() => setEditing(undefined)} />
      )}
      {/* 内容区：节点画布全幅铺满，表格保留内边距 */}
      <div
        className={cn(
          'min-h-0 min-w-0 flex-1 font-tabular',
          tab === 'history' && historyView === 'flow' ? 'overflow-hidden p-0' : 'overflow-auto p-3'
        )}
      >
        {tab === 'positions' && (
          <>
            {positions.length === 0 ? (
              <div className="py-8 text-center text-xs text-muted-foreground/80">
                暂无持仓 · 可在右侧点击「一键执行 AI 策略」或手动下单体验实时盈亏跳动
              </div>
            ) : (
              <table className="positions-table w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border text-[11px] text-muted-foreground/80">
                    <th className="pb-2.5 pl-1 pr-4 font-normal whitespace-nowrap">合约 / 来源</th>
                    <th className="pb-2.5 px-3 text-right font-normal whitespace-nowrap">持仓数量</th>
                    <th className="pb-2.5 px-3 text-right font-normal whitespace-nowrap">开仓均价</th>
                    <th className="pb-2.5 px-3 text-right font-normal whitespace-nowrap">当前最新价</th>
                    <th className="pb-2.5 px-3 text-right font-normal whitespace-nowrap">预估强平价</th>
                    <th className="pb-2.5 px-3 text-right font-normal whitespace-nowrap">保证金 (USDT)</th>
                    <th className="pb-2.5 px-4 font-normal whitespace-nowrap">
                      止盈 / 止损
                      <span
                        className="mt-0.5 block text-[10px] text-muted-foreground"
                        title="按触发价平掉剩余仓位估算，含开平仓手续费"
                      >
                        预计盈亏 (USDT)
                      </span>
                    </th>
                    <th className="pb-2.5 px-3 text-right font-normal whitespace-nowrap">保本止损价</th>
                    <th className="pb-2.5 px-3 text-right font-normal whitespace-nowrap">未实现盈亏 (ROE%)</th>
                    <th className="pb-2.5 pl-3 pr-1 text-right font-normal whitespace-nowrap">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  <AnimatePresence initial={false}>
                    {positions.map((pos) => {
                      const ticker = tickers?.[pos.symbol];
                      const marketPrice = ticker && ticker.lastPrice > 0 ? ticker.lastPrice : (ticker?.markPrice ?? 0);
                      const priced = Number.isFinite(marketPrice) && marketPrice > 0;
                      const currentPrice = priced ? marketPrice : pos.entryPrice;
                      const { unrealizedPnl, roePercent, liqPrice } = calcPositionMetrics(
                        pos,
                        currentPrice
                      );
                      const isProfit = unrealizedPnl >= 0;
                      const firstFill = firstEntries.get(pos.id);

                      return (
                        <motion.tr
                          key={pos.id}
                          variants={listItemVariants}
                          initial="initial"
                          animate="animate"
                          exit="exit"
                          onClick={() => selectPosition(pos)}
                          className="group cursor-pointer"
                        >
                          <td className="pos-contract py-3 pl-1 pr-4 whitespace-nowrap">
                            <div className="flex items-center gap-2">
                              <button type="button" aria-pressed={selectedId === pos.id} title="在 K 线上查看持仓" className="cursor-pointer font-semibold text-foreground group-hover:text-ai aria-pressed:text-ai aria-pressed:underline aria-pressed:underline-offset-4">
                                {pos.symbol}
                              </button>
                              <span
                                className={cn(
                                  'rounded px-1.5 py-0.5 text-[10px] font-semibold',
                                  pos.side === 'LONG'
                                    ? 'bg-buy/15 text-buy'
                                    : 'bg-sell/15 text-sell'
                                )}
                              >
                                {pos.side === 'LONG' ? '多' : '空'} {pos.leverage}x
                              </span>
                              {pos.source === 'AI_AGENT' && firstFill?.timestamp === pos.openedAt ? (
                                <button type="button" title={pos.aiReason} aria-label="查看 AI 开仓依据"
                                  onClick={event => { event.stopPropagation(); showEntry(firstFill); }}
                                  className="inline-flex cursor-pointer items-center gap-1 rounded bg-ai/15 px-1.5 py-0.5 text-[10px] text-ai hover:bg-ai/25">
                                  <Bot className="size-3" /> 开仓依据
                                </button>
                              ) : pos.source === 'AI_AGENT' ? (
                                <span
                                  title={pos.aiReason}
                                  className="inline-flex items-center gap-0.5 rounded bg-ai/20 px-1.5 py-0.5 text-[10px] text-ai"
                                >
                                  <Bot className="h-2.5 w-2.5" /> AI
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-0.5 rounded bg-secondary px-1.5 py-0.5 text-[10px] text-muted-foreground">
                                  <User className="h-2.5 w-2.5" /> 手动
                                </span>
                              )}
                            </div>
                            {accountLabel(pos.subAccountId)}
                          </td>
                          <td className="pos-size py-3 px-3 text-right text-foreground whitespace-nowrap">
                            <span className="pos-label text-muted-foreground">持仓量 ({pos.symbol.replace('USDT', '')})</span>
                            {pos.size}
                          </td>
                          <td className="pos-entry py-3 px-3 text-right text-foreground/80 whitespace-nowrap">
                            <span className="pos-label text-muted-foreground">开仓均价</span>
                            {formatPrice(pos.entryPrice, pos.symbol)}
                          </td>
                          <td className="pos-last py-3 px-3 text-right text-foreground whitespace-nowrap">
                            <span className="pos-label text-muted-foreground">当前最新价</span>
                            {priced ? formatPrice(currentPrice, pos.symbol) : '等待行情'}
                          </td>
                          <td className="pos-liq py-3 px-3 text-right text-warning/90 whitespace-nowrap">
                            <span className="pos-label text-muted-foreground">预估强平价</span>
                            {formatPrice(liqPrice, pos.symbol)}
                          </td>
                          <td className="pos-margin py-3 px-3 text-right text-foreground/80 whitespace-nowrap">
                            <span className="pos-label text-muted-foreground">保证金 (USDT)</span>
                            {formatUsd(pos.margin)}
                          </td>
                          <td className="pos-exits py-3 px-4 text-[11px] whitespace-nowrap">
                            <span className="pos-label text-muted-foreground">止盈 / 止损 · 预计盈亏 (USDT)</span>
                            <div className="inline-grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start gap-1.5">
                              <PositionExitPreview position={pos} price={pos.takeProfit}
                                edit={() => setEditing({ id: pos.id, focus: 'takeProfit' })} />
                              <span className="pos-slash text-muted-foreground/50">/</span>
                              <PositionExitPreview position={pos} price={pos.stopLoss} stop
                                edit={() => setEditing({ id: pos.id, focus: 'stopLoss' })} />
                            </div>
                          </td>
                          <td className="pos-breakeven py-3 px-3 text-right whitespace-nowrap">
                            <span className="pos-label text-muted-foreground">保本止损价</span>
                            <div className="flex flex-col items-end gap-1">
                              <span className="font-tabular">
                                {formatPrice(calcBreakevenStop(pos), pos.symbol)}
                              </span>
                              {pos.breakevenMoved ? (
                                <BreakevenBadge
                                  pos={pos}
                                  partialRecord={tradeHistory.find(
                                    (r) =>
                                      r.positionId === pos.id &&
                                      r.managementAction !== 'REDUCE' &&
                                      (r.action === 'PARTIAL_CLOSE_LONG' ||
                                        r.action === 'PARTIAL_CLOSE_SHORT')
                                  )}
                                />
                              ) : (
                                <span className="rounded bg-muted px-1 py-px text-[9px] text-muted-foreground">
                                  {pos.partialTpPrice
                                    ? `待触发 · ${formatPrice(pos.partialTpPrice, pos.symbol)} 平 50%`
                                    : '未启用'}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="pos-pnl py-3 px-3 text-right whitespace-nowrap">
                            <span className="pos-label text-muted-foreground">未实现盈亏 (USDT)</span>
                            <div
                              className={cn(
                                'inline-flex items-baseline gap-1.5 font-semibold tracking-tight',
                                isProfit ? 'text-buy' : 'text-sell'
                              )}
                            >
                              <span>{formatSignedUsd(unrealizedPnl)}</span>
                              <span className="text-[11px] font-medium opacity-85">
                                ({isProfit ? '+' : ''}
                                {roePercent.toFixed(2)}%)
                              </span>
                            </div>
                          </td>
                          <td className="pos-action py-3 pl-3 pr-1 text-right whitespace-nowrap">
                            <button
                              type="button"
                              disabled={!priced || !!pos.pendingCloseReason}
                              onClick={(event) => {
                                event.stopPropagation();
                                closePosition(pos.id, currentPrice, '手动市价平仓');
                              }}
                              className="cursor-pointer disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap rounded-md border border-sell/45 bg-sell/12 px-2.5 py-1 text-[11px] font-semibold text-sell transition-colors hover:border-sell hover:bg-sell/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sell"
                            >
                              {pos.pendingCloseReason ? '待行情恢复平仓' : '市价平仓'}
                            </button>
                          </td>
                        </motion.tr>
                      );
                    })}
                  </AnimatePresence>
                </tbody>
              </table>
            )}
          </>
        )}

        {tab === 'orders' && (
          <>
            {openOrders.length === 0 ? (
              <div className="py-8 text-center text-xs text-muted-foreground/80">当前没有未成交的限价挂单</div>
            ) : (
              <table className="w-full min-w-[640px] text-left text-xs">
                <thead>
                  <tr className="border-b border-border text-[11px] text-muted-foreground/80">
                    <th className="pb-2 font-normal">时间</th>
                    <th className="pb-2 font-normal">合约 / 方向</th>
                    <th className="pb-2 font-normal">委托价格</th>
                    <th className="pb-2 font-normal">数量</th>
                    <th className="pb-2 font-normal">止盈 / 止损</th>
                    <th className="pb-2 text-right font-normal">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {openOrders.map((ord) => (
                    <tr key={ord.id}>
                      <td className="py-2 text-muted-foreground">
                        {new Date(ord.createdAt).toLocaleTimeString('zh-CN', { hour12: false })}
                      </td>
                      <td className="py-2">
                        <span
                          className={cn(
                            'mr-1.5 rounded px-1.5 py-0.5 text-[10px] font-semibold',
                            ord.side === 'LONG'
                              ? 'bg-buy/15 text-buy'
                              : 'bg-sell/15 text-sell'
                          )}
                        >
                          {ord.side === 'LONG' ? '限价开多' : '限价开空'} {ord.leverage}x
                        </span>
                        <span className="text-foreground">{ord.symbol}</span>{accountLabel(ord.subAccountId)}
                      </td>
                      <td className="py-2 text-foreground">{formatPrice(ord.price, ord.symbol)}</td>
                      <td className="py-2 text-foreground">{ord.size}</td>
                      <td className="py-2 text-muted-foreground">
                        {ord.takeProfit ?? '--'} / {ord.stopLoss ?? '--'}
                      </td>
                      <td className="py-2 text-right">
                        <button
                          type="button"
                          onClick={() => cancelOrder(ord.id)}
                          className="inline-flex items-center gap-1 rounded bg-secondary px-2 py-1 text-[11px] text-foreground/80 hover:text-sell cursor-pointer"
                        >
                          <XCircle className="h-3 w-3" /> 撤单
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        )}

        {tab === 'history' && (
          <>
            {historyView === 'flow' ? (
              <TradeHistoryFlow tradeHistory={tradeHistory} positions={positions} />
            ) : (
              <>
                {fullPage && (
                  <>
                    <TradeHistoryReturns records={tradeHistory} />
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="inline-flex rounded-md border border-border bg-muted/50 p-0.5 text-xs" role="group" aria-label="成交筛选">
                        {[false, true].map((all) => (
                          <button
                            key={String(all)}
                            type="button"
                            aria-pressed={showAllTrades === all}
                            onClick={() => setShowAllTrades(all)}
                            className={cn(
                              'cursor-pointer rounded px-3 py-1.5',
                              showAllTrades === all ? 'bg-card font-medium text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'
                            )}
                          >
                            {all ? '全部' : '仅平仓'}
                          </button>
                        ))}
                      </div>
                      <span className="text-xs text-muted-foreground">{`显示 ${visibleTrades.length} 条成交`}</span>
                    </div>
                  </>
                )}
                {visibleTrades.length === 0 ? (
                  <div className="py-8 text-center text-xs text-muted-foreground/80">
                    {fullPage && !showAllTrades ? '暂无平仓记录' : '暂无历史成交流水'}
                  </div>
                ) : (
                  <table className="w-full min-w-[680px] text-left text-xs">
                    <thead className={fullPage ? 'sticky top-0 z-10 bg-card' : undefined}>
                      <tr className="border-b border-border text-[11px] text-muted-foreground/80">
                        <th className="pb-2 font-normal">成交时间</th>
                        <th className="pb-2 font-normal">合约</th>
                        <th className="pb-2 font-normal">动作 / 来源</th>
                        <th className="pb-2 font-normal">成交均价</th>
                        <th className="pb-2 font-normal">成交数量</th>
                        <th className="pb-2 font-normal">已实现盈亏</th>
                        <th className="pb-2 font-normal">备注 / AI 策略摘要</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {visibleTrades.map((rec) => (
                        <tr key={rec.id}>
                          <td className="py-2 whitespace-nowrap text-muted-foreground">
                            {historyDateTime.format(rec.timestamp)}
                          </td>
                          <td className="py-2 font-medium text-foreground">{rec.symbol}{accountLabel(rec.subAccountId)}</td>
                          <td className="py-2">
                            <span
                              className={cn(
                                'mr-1.5 text-[11px] font-medium',
                                rec.action.includes('LONG') ? 'text-buy' : 'text-sell'
                              )}
                            >
                              {rec.action === 'OPEN_LONG' && '开多'}
                              {rec.action === 'OPEN_SHORT' && '开空'}
                              {rec.action === 'PARTIAL_CLOSE_LONG' && (rec.managementAction === 'REDUCE' ? '转弱减多' : '🛡️ 落袋平多(50%)')}
                              {rec.action === 'PARTIAL_CLOSE_SHORT' && (rec.managementAction === 'REDUCE' ? '转弱减空' : '🛡️ 落袋平空(50%)')}
                              {rec.action === 'CLOSE_LONG' && '平多'}
                              {rec.action === 'CLOSE_SHORT' && '平空'}
                            </span>
                            <span className="text-[10px] text-muted-foreground/80">
                              ({rec.source === 'AI_AGENT' ? '🤖 AI' : '手动'})
                            </span>
                          </td>
                          <td className="py-2 text-foreground">{formatPrice(rec.price, rec.symbol)}</td>
                          <td className="py-2 text-foreground/80">{rec.size}</td>
                          <td className="py-2">
                            {rec.realizedPnl !== undefined ? (
                              <span
                                className={
                                  rec.realizedPnl >= 0
                                    ? 'text-buy font-semibold tracking-tight'
                                    : 'text-sell font-semibold tracking-tight'
                                }
                              >
                                {formatSignedUsd(rec.realizedPnl)} USDT
                              </span>
                            ) : (
                              <span className="text-muted-foreground/60">--</span>
                            )}
                          </td>
                          <td className={cn('py-2 text-muted-foreground', fullPage ? 'max-w-[34rem] break-words' : 'max-w-[240px] truncate')}>
                            {rec.source === 'AI_AGENT' && rec.action.startsWith('OPEN_') && (
                              <button type="button" onClick={() => showEntry(rec)}
                                className="mr-2 cursor-pointer text-ai hover:underline">查看 AI 开仓依据</button>
                            )}
                            {rec.note ?? '--'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </>
            )}
          </>
        )}
      </div>
      {opening && <AiEntryDetails record={opening} onClose={() => setOpening(undefined)} />}
    </section>
  );
}
