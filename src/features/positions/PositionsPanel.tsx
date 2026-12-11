import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bot, GitBranch, List, User, XCircle } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { SymbolCode } from '@/shared/binance/types';
import { useMarketStore } from '@/shared/binance/marketStore';
import { cn, formatPrice, formatSignedUsd, formatUsd } from '@/shared/lib/cn';
import { listItemVariants } from '@/shared/motion/presets';
import { calcPositionMetrics, usePaperStore } from '@/shared/paper-engine/paperStore';
import { TradeHistoryFlow } from './TradeHistoryFlow';

type BottomTab = 'positions' | 'orders' | 'history';
type HistoryViewMode = 'flow' | 'table';

function BreakevenBadge({
  side,
  symbol,
  entryPrice,
  stopLoss,
}: {
  side: 'LONG' | 'SHORT';
  symbol: SymbolCode;
  entryPrice: number;
  stopLoss?: number;
}) {
  const badgeRef = useRef<HTMLSpanElement>(null);
  const [anchor, setAnchor] = useState<{ x: number; y: number; placeBelow: boolean } | null>(null);

  const openTip = () => {
    const rect = badgeRef.current?.getBoundingClientRect();
    if (!rect) return;
    const centerX = rect.left + rect.width / 2;
    const clampedX = Math.max(140, Math.min(window.innerWidth - 140, centerX));
    setAnchor({
      x: clampedX,
      y: rect.top < 140 ? rect.bottom + 8 : rect.top - 8,
      placeBelow: rect.top < 140,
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
                  className="w-64 rounded-lg border border-border bg-popover p-2.5 text-[11px] leading-relaxed text-popover-foreground shadow-lg"
                >
                  <div className="mb-1 flex items-center gap-1.5 font-semibold text-buy">
                    <span>🛡️</span>
                    <span>已触发 1R 落袋保本</span>
                  </div>
                  <p className="text-muted-foreground">
                    浮盈达到 1 倍止损距离时，系统已自动平仓{' '}
                    <span className="font-medium text-foreground">50%</span> 锁定利润，并将剩余仓位止损
                    {side === 'LONG' ? '上移' : '下移'}至真保本价（开仓价{' '}
                    {side === 'LONG' ? '+' : '-'}0.12%，覆盖双边 0.05% 手续费及资金费率/滑点缓冲）。
                  </p>
                  <div className="mt-1.5 flex items-center justify-between border-t border-border/70 pt-1.5 text-[10px] font-tabular">
                    <span className="text-muted-foreground">
                      成本价 {formatPrice(entryPrice, symbol)}
                    </span>
                    {stopLoss !== undefined && (
                      <span className="font-medium text-buy">
                        保本止损 {formatPrice(stopLoss, symbol)}
                      </span>
                    )}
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

export function PositionsPanel() {
  const [tab, setTab] = useState<BottomTab>('positions');
  const [historyView, setHistoryView] = useState<HistoryViewMode>('flow');
  const tickers = useMarketStore((s) => s.tickers);

  const positions = usePaperStore((s) => s.positions);
  const openOrders = usePaperStore((s) => s.openOrders);
  const tradeHistory = usePaperStore((s) => s.tradeHistory);
  const closePosition = usePaperStore((s) => s.closePosition);
  const cancelOrder = usePaperStore((s) => s.cancelOrder);

  return (
    <section className="flex h-full flex-col rounded-xl border border-border bg-card overflow-hidden">
      {/* 顶部标签页切换（固定高度 h-10，避免切换到历史记录显示视图切换器时高度跳动） */}
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-border px-4">
        <div className="flex items-center gap-2 text-xs font-medium">
          <button
            type="button"
            onClick={() => setTab('positions')}
            className={cn(
              'rounded-md px-2.5 py-1 transition-colors cursor-pointer',
              tab === 'positions'
                ? 'bg-secondary text-foreground font-semibold'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            当前持仓 ({positions.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('orders')}
            className={cn(
              'rounded-md px-2.5 py-1 transition-colors cursor-pointer',
              tab === 'orders'
                ? 'bg-secondary text-foreground font-semibold'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            当前限价委托 ({openOrders.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('history')}
            className={cn(
              'rounded-md px-2.5 py-1 transition-colors cursor-pointer',
              tab === 'history'
                ? 'bg-secondary text-foreground font-semibold'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            历史成交记录 ({tradeHistory.length})
          </button>
        </div>
        <div className="flex items-center gap-3">
          {tab === 'history' && (
            <div className="inline-flex items-center rounded-md border border-border bg-muted/50 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setHistoryView('flow')}
                className={cn(
                  'inline-flex items-center gap-1 rounded px-2 py-0.5 transition-colors cursor-pointer',
                  historyView === 'flow'
                    ? 'bg-card text-foreground font-medium shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <GitBranch className="h-3 w-3" /> 节点视图
              </button>
              <button
                type="button"
                onClick={() => setHistoryView('table')}
                className={cn(
                  'inline-flex items-center gap-1 rounded px-2 py-0.5 transition-colors cursor-pointer',
                  historyView === 'table'
                    ? 'bg-card text-foreground font-medium shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <List className="h-3 w-3" /> 列表视图
              </button>
            </div>
          )}
          <span className="text-[11px] text-muted-foreground/80">基于实时最新成交价动态结算</span>
        </div>
      </div>

      {/* 内容区：节点画布全幅铺满，表格保留内边距 */}
      <div
        className={cn(
          'min-h-0 flex-1 font-tabular',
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
              <table className="w-full min-w-[980px] text-left text-xs">
                <thead>
                  <tr className="border-b border-border text-[11px] text-muted-foreground/80">
                    <th className="pb-2.5 pl-1 pr-4 font-normal whitespace-nowrap">合约 / 来源</th>
                    <th className="pb-2.5 px-3 text-right font-normal whitespace-nowrap">持仓数量</th>
                    <th className="pb-2.5 px-3 text-right font-normal whitespace-nowrap">开仓均价</th>
                    <th className="pb-2.5 px-3 text-right font-normal whitespace-nowrap">当前最新价</th>
                    <th className="pb-2.5 px-3 text-right font-normal whitespace-nowrap">预估强平价</th>
                    <th className="pb-2.5 px-3 text-right font-normal whitespace-nowrap">保证金 (USDT)</th>
                    <th className="pb-2.5 px-4 font-normal whitespace-nowrap">止盈 / 止损</th>
                    <th className="pb-2.5 px-3 text-right font-normal whitespace-nowrap">未实现盈亏 (ROE%)</th>
                    <th className="pb-2.5 pl-3 pr-1 text-right font-normal whitespace-nowrap">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  <AnimatePresence initial={false}>
                    {positions.map((pos) => {
                      const ticker = tickers[pos.symbol];
                      const currentPrice = Number.isFinite(ticker?.lastPrice)
                        ? ticker.lastPrice
                        : Number.isFinite(ticker?.markPrice)
                          ? ticker.markPrice
                          : pos.entryPrice;
                      const { unrealizedPnl, roePercent, liqPrice } = calcPositionMetrics(
                        pos,
                        currentPrice
                      );
                      const isProfit = unrealizedPnl >= 0;

                      return (
                        <motion.tr
                          key={pos.id}
                          variants={listItemVariants}
                          initial="initial"
                          animate="animate"
                          exit="exit"
                          className="hover:bg-muted/40"
                        >
                          <td className="py-3 pl-1 pr-4 whitespace-nowrap">
                            <div className="flex items-center gap-2">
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
                              <span className="font-semibold text-foreground">{pos.symbol}</span>
                              {pos.source === 'AI_AGENT' ? (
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
                          </td>
                          <td className="py-3 px-3 text-right text-foreground whitespace-nowrap">
                            {pos.size}
                          </td>
                          <td className="py-3 px-3 text-right text-foreground/80 whitespace-nowrap">
                            {formatPrice(pos.entryPrice, pos.symbol)}
                          </td>
                          <td className="py-3 px-3 text-right text-foreground whitespace-nowrap">
                            {formatPrice(currentPrice, pos.symbol)}
                          </td>
                          <td className="py-3 px-3 text-right text-warning/90 whitespace-nowrap">
                            {formatPrice(liqPrice, pos.symbol)}
                          </td>
                          <td className="py-3 px-3 text-right text-foreground/80 whitespace-nowrap">
                            {formatUsd(pos.margin)}
                          </td>
                          <td className="py-3 px-4 text-[11px] whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <span className="text-buy">
                                {pos.takeProfit ? formatPrice(pos.takeProfit, pos.symbol) : '--'}
                              </span>
                              <span className="text-muted-foreground/50">/</span>
                              <span className={pos.breakevenMoved ? 'text-buy font-medium' : 'text-sell'}>
                                {pos.stopLoss ? formatPrice(pos.stopLoss, pos.symbol) : '--'}
                              </span>
                              {pos.breakevenMoved && (
                                <BreakevenBadge
                                  side={pos.side}
                                  symbol={pos.symbol}
                                  entryPrice={pos.entryPrice}
                                  stopLoss={pos.stopLoss}
                                />
                              )}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-right whitespace-nowrap">
                            <div
                              className={cn(
                                'inline-flex items-baseline gap-1.5 font-semibold',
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
                          <td className="py-3 pl-3 pr-1 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => closePosition(pos.id, currentPrice, '手动市价平仓')}
                              className="rounded-md bg-secondary px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-sell/20 hover:text-sell transition-colors cursor-pointer"
                            >
                              市价平仓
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
                        <span className="text-foreground">{ord.symbol}</span>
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
            ) : tradeHistory.length === 0 ? (
              <div className="py-8 text-center text-xs text-muted-foreground/80">暂无历史成交流水</div>
            ) : (
              <table className="w-full min-w-[680px] text-left text-xs">
                <thead>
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
                  {tradeHistory.map((rec) => (
                    <tr key={rec.id}>
                      <td className="py-2 text-muted-foreground">
                        {new Date(rec.timestamp).toLocaleTimeString('zh-CN', { hour12: false })}
                      </td>
                      <td className="py-2 font-medium text-foreground">{rec.symbol}</td>
                      <td className="py-2">
                        <span
                          className={cn(
                            'mr-1.5 text-[11px] font-medium',
                            rec.action.includes('LONG') ? 'text-buy' : 'text-sell'
                          )}
                        >
                          {rec.action === 'OPEN_LONG' && '开多'}
                          {rec.action === 'OPEN_SHORT' && '开空'}
                          {rec.action === 'PARTIAL_CLOSE_LONG' && '🛡️ 落袋平多(50%)'}
                          {rec.action === 'PARTIAL_CLOSE_SHORT' && '🛡️ 落袋平空(50%)'}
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
                              rec.realizedPnl >= 0 ? 'text-buy font-medium' : 'text-sell font-medium'
                            }
                          >
                            {formatSignedUsd(rec.realizedPnl)} USDT
                          </span>
                        ) : (
                          <span className="text-muted-foreground/60">--</span>
                        )}
                      </td>
                      <td className="py-2 text-muted-foreground max-w-[240px] truncate">
                        {rec.note ?? '--'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        )}
      </div>
    </section>
  );
}
