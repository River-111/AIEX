import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { useMarketStore } from '@/shared/binance/marketStore';
import { cn, formatPrice, formatQty } from '@/shared/lib/cn';

const DEPTH_LEVELS = 6;
const RECENT_TRADES_LIMIT = 8;

export function OrderbookPanel() {
  const activeSymbol = useMarketStore((s) => s.activeSymbol);
  const ticker = useMarketStore((s) => s.tickers[s.activeSymbol]);
  const bids = useMarketStore((s) => s.bids);
  const asks = useMarketStore((s) => s.asks);
  const recentTrades = useMarketStore((s) => s.recentTrades);

  const visibleAsks = asks.slice(0, DEPTH_LEVELS);
  const visibleBids = bids.slice(0, DEPTH_LEVELS);
  const maxAskTotal = Math.max(...visibleAsks.map((a) => a.total), 1);
  const maxBidTotal = Math.max(...visibleBids.map((b) => b.total), 1);
  const reversedAsks = [...visibleAsks].reverse();
  const visibleTrades = recentTrades.slice(0, RECENT_TRADES_LIMIT);
  const isUp = ticker.priceChangePercent >= 0;

  return (
    <section className="flex h-full flex-col rounded-xl border border-border bg-card overflow-hidden">
      {/* 面板顶部标题栏 */}
      <div className="flex items-center justify-between border-b border-border px-3 py-2">
        <span className="text-xs font-medium text-foreground">盘口深度</span>
        <span className="text-[11px] text-muted-foreground/80">{activeSymbol}</span>
      </div>

      {/* 上半区：买卖盘口深度 */}
      <div className="flex flex-col p-2.5 text-xs font-tabular">
        {/* 表头 */}
        <div className="mb-1 grid grid-cols-3 text-[11px] text-muted-foreground/80 px-1">
          <span>价格 (USDT)</span>
          <span className="text-right">数量</span>
          <span className="text-right">累计</span>
        </div>

        {/* 卖盘 Asks (由高到低靠近中间最新价) */}
        <div className="space-y-0.5">
          {reversedAsks.map((level) => {
            const widthPct = Math.min(100, (level.total / maxAskTotal) * 100);
            return (
              <div
                key={`ask-${level.price}`}
                className="relative grid grid-cols-3 items-center rounded px-1 py-0.5 overflow-hidden"
              >
                <div
                  className="pointer-events-none absolute inset-y-0 right-0 bg-sell/12 transition-all duration-200"
                  style={{ width: `${widthPct}%` }}
                />
                <span className="relative z-10 text-sell">
                  {formatPrice(level.price, activeSymbol)}
                </span>
                <span className="relative z-10 text-right text-foreground">
                  {formatQty(level.qty)}
                </span>
                <span className="relative z-10 text-right text-muted-foreground">
                  {formatQty(level.total)}
                </span>
              </div>
            );
          })}
        </div>

        {/* 中间最新成交价 & 标记价分割栏 */}
        <div className="my-1.5 flex items-center justify-between rounded-lg bg-muted/90 px-2.5 py-1.5 ring-1 ring-border">
          <div
            className={cn(
              'flex items-center gap-1 font-semibold text-sm',
              isUp ? 'text-buy' : 'text-sell'
            )}
          >
            {formatPrice(ticker.lastPrice, activeSymbol)}
            {isUp ? (
              <ArrowUpRight className="h-3.5 w-3.5 text-buy" />
            ) : (
              <ArrowDownRight className="h-3.5 w-3.5 text-sell" />
            )}
          </div>
          <span className="text-[11px] text-muted-foreground">
            标记 {formatPrice(ticker.markPrice, activeSymbol)}
          </span>
        </div>

        {/* 买盘 Bids */}
        <div className="space-y-0.5">
          {visibleBids.map((level) => {
            const widthPct = Math.min(100, (level.total / maxBidTotal) * 100);
            return (
              <div
                key={`bid-${level.price}`}
                className="relative grid grid-cols-3 items-center rounded px-1 py-0.5 overflow-hidden"
              >
                <div
                  className="pointer-events-none absolute inset-y-0 right-0 bg-buy/12 transition-all duration-200"
                  style={{ width: `${widthPct}%` }}
                />
                <span className="relative z-10 text-buy">
                  {formatPrice(level.price, activeSymbol)}
                </span>
                <span className="relative z-10 text-right text-foreground">
                  {formatQty(level.qty)}
                </span>
                <span className="relative z-10 text-right text-muted-foreground">
                  {formatQty(level.total)}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* 下半区：最新逐笔成交 */}
      <div className="flex flex-1 min-h-0 flex-col border-t border-border">
        <div className="flex items-center justify-between px-3 py-1.5 border-b border-border">
          <span className="text-xs font-medium text-foreground">最新成交</span>
          <span className="text-[11px] text-muted-foreground/80">近 {RECENT_TRADES_LIMIT} 笔</span>
        </div>

        <div className="flex-1 overflow-y-auto px-2.5 py-2 text-xs font-tabular">
          <div className="mb-1 grid grid-cols-3 text-[11px] text-muted-foreground/80 px-1">
            <span>成交价</span>
            <span className="text-right">数量</span>
            <span className="text-right">时间</span>
          </div>
          <div className="space-y-0.5">
            {visibleTrades.length === 0 ? (
              <div className="py-4 text-center text-[11px] text-muted-foreground/80">
                等待实时逐笔成交推送...
              </div>
            ) : (
              visibleTrades.map((t) => (
                <div key={t.id} className="grid grid-cols-3 px-1 py-0.5">
                  <span className={t.isBuyerMaker ? 'text-sell' : 'text-buy'}>
                    {formatPrice(t.price, activeSymbol)}
                  </span>
                  <span className="text-right text-foreground">{formatQty(t.qty)}</span>
                  <span className="text-right text-muted-foreground/80">
                    {new Date(t.time).toLocaleTimeString('zh-CN', { hour12: false })}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
