import { RefreshCw, Sparkles, TrendingDown, TrendingUp } from 'lucide-react';
import { useMarketStore } from '@/shared/binance/marketStore';
import type { SymbolCode } from '@/shared/binance/types';
import { cn, formatPrice } from '@/shared/lib/cn';
import { useNewsStore } from '@/shared/news-feed/newsStore';
import {
  type SmartMoneyPosition,
  type SmartMoneyTrader,
  type SymbolConsensus,
  useSmartMoneyStore,
} from '@/shared/smart-money/smartMoneyStore';

function formatCompactUsd(val: number): string {
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(1)}K`;
  return `${sign}$${abs.toFixed(0)}`;
}

export function SmartMoneySection({ onSignalPicked }: { onSignalPicked?: () => void }) {
  const traders = useSmartMoneyStore((s) => s.traders);
  const consensus = useSmartMoneyStore((s) => s.consensus);
  const loading = useSmartMoneyStore((s) => s.loading);
  const error = useSmartMoneyStore((s) => s.error);
  const lastUpdatedAt = useSmartMoneyStore((s) => s.lastUpdatedAt);
  const fetchSmartMoney = useSmartMoneyStore((s) => s.fetchSmartMoney);

  const setActiveSymbol = useMarketStore((s) => s.setActiveSymbol);
  const injectSignalEvent = useNewsStore((s) => s.injectSignalEvent);

  const pushConsensusToAi = (c: SymbolConsensus) => {
    if (c.dominantSide === 'NEUTRAL') return;
    setActiveSymbol(c.symbol);
    const isLong = c.dominantSide === 'LONG';
    const totalUsd = c.longNotionalUsd + c.shortNotionalUsd;
    injectSignalEvent({
      title: `[🐋 聪明钱共识] Hyperliquid 顶级交易员 ${c.consensusPct}% ${
        isLong ? '做多' : '做空'
      } ${c.symbol.replace('USDT', '')}（${c.longCount}多/${c.shortCount}空 · 合计 ${formatCompactUsd(totalUsd)}）`,
      sentiment: isLong ? 'BULLISH' : 'BEARISH',
      importance: Math.min(95, Math.max(74, c.consensusPct + 12)),
      breakdown: `Hyperliquid 链上实时持仓聚合 · 主力代表：${c.topTradersSummary}`,
      symbols: [c.symbol],
    });
    onSignalPicked?.();
  };

  const pushTraderPosToAi = (trader: SmartMoneyTrader, pos: SmartMoneyPosition) => {
    setActiveSymbol(pos.symbol);
    const isLong = pos.side === 'LONG';
    injectSignalEvent({
      title: `[🐋 巨鲸动向] ${trader.displayName} (30d +${trader.monthRoiPct}%) 持有 ${pos.coin} ${
        isLong ? '多单' : '空单'
      } ${pos.leverage}x · ${formatCompactUsd(pos.notionalUsd)}`,
      sentiment: isLong ? 'BULLISH' : 'BEARISH',
      importance: 84,
      breakdown: `Hyperliquid 地址 ${trader.address.slice(0, 8)}… · 开仓均价 ${formatPrice(
        pos.entryPrice,
        pos.symbol
      )} · 浮盈 ${formatCompactUsd(pos.unrealizedPnl)}`,
      symbols: [pos.symbol],
    });
    onSignalPicked?.();
  };

  const symbols: SymbolCode[] = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'];

  return (
    <div className="flex h-full flex-col overflow-hidden font-tabular">
      {/* 顶部栏：Hyperliquid 标识 + 刷新 */}
      <div className="flex items-center justify-between border-b border-border px-3 py-2 text-[10px]">
        <div className="flex items-center gap-1.5 text-muted-foreground">
          <span className="font-semibold text-foreground">Hyperliquid 链上聪明钱</span>
          {lastUpdatedAt && (
            <span>
              {new Date(lastUpdatedAt).toLocaleTimeString('zh-CN', { hour12: false })}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => void fetchSmartMoney(true)}
          disabled={loading}
          title="重新拉取 Hyperliquid 排行榜与实时持仓"
          className="rounded p-1 text-muted-foreground hover:bg-secondary hover:text-foreground cursor-pointer"
        >
          <RefreshCw className={cn('h-3 w-3', loading && 'animate-spin')} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto">
        {/* 1. 三大币种聪明钱多空共识汇总条 */}
        <div className="space-y-2 border-b border-border bg-muted/25 p-2.5">
          <div className="flex items-center justify-between text-[10px] text-muted-foreground">
            <span>顶级地址实时持仓共识</span>
            <span>点击同步至 AI 推演</span>
          </div>

          {symbols.map((sym) => {
            const c = consensus[sym];
            const totalUsd = c.longNotionalUsd + c.shortNotionalUsd;
            const longPct = totalUsd > 0 ? Math.round((c.longNotionalUsd / totalUsd) * 100) : 50;
            const shortPct = 100 - longPct;
            const hasActive = totalUsd > 0;

            return (
              <button
                key={sym}
                type="button"
                disabled={!hasActive}
                onClick={() => pushConsensusToAi(c)}
                className={cn(
                  'w-full rounded-lg border border-border/80 bg-card/80 p-2 text-left transition-colors',
                  hasActive
                    ? 'hover:border-ai/50 hover:bg-secondary/40 cursor-pointer'
                    : 'opacity-60 cursor-default'
                )}
              >
                <div className="mb-1 flex items-center justify-between text-[11px]">
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-foreground">
                      {sym.replace('USDT', '')}
                    </span>
                    <span className="text-[10px] text-muted-foreground">
                      {c.longCount}多 / {c.shortCount}空
                    </span>
                  </div>
                  {hasActive ? (
                    <span
                      className={cn(
                        'inline-flex items-center gap-0.5 text-[10px] font-semibold',
                        c.dominantSide === 'LONG' ? 'text-buy' : 'text-sell'
                      )}
                    >
                      {c.dominantSide === 'LONG' ? (
                        <TrendingUp className="h-3 w-3" />
                      ) : (
                        <TrendingDown className="h-3 w-3" />
                      )}
                      {c.consensusPct}% {c.dominantSide === 'LONG' ? '偏多' : '偏空'}
                    </span>
                  ) : (
                    <span className="text-[10px] text-muted-foreground">暂无持仓</span>
                  )}
                </div>

                {/* 多空真金白银比例条 */}
                <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                  {hasActive && (
                    <>
                      <div className="h-full bg-buy transition-all" style={{ width: `${longPct}%` }} />
                      <div
                        className="h-full bg-sell transition-all"
                        style={{ width: `${shortPct}%` }}
                      />
                    </>
                  )}
                </div>

                {hasActive && (
                  <div className="mt-1 flex items-center justify-between text-[10px] text-muted-foreground">
                    <span>多 {formatCompactUsd(c.longNotionalUsd)}</span>
                    <span>空 {formatCompactUsd(c.shortNotionalUsd)}</span>
                  </div>
                )}
              </button>
            );
          })}
        </div>

        {/* 2. 月度盈利前排真实巨鲸持仓列表 */}
        {loading && traders.length === 0 ? (
          <div className="py-10 text-center text-[11px] text-muted-foreground">
            正在同步 Hyperliquid 月度盈利前排地址与链上持仓...
          </div>
        ) : error && traders.length === 0 ? (
          <div className="p-4 text-center text-[11px] text-sell">{error}</div>
        ) : (
          <div className="divide-y divide-border/70">
            {traders.map((trader) => (
              <div key={trader.address} className="px-3 py-2.5">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-foreground">
                      {trader.displayName}
                    </div>
                    <div className="text-[10px] text-muted-foreground">
                      权益 {formatCompactUsd(trader.accountValue)}
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="text-[11px] font-semibold text-buy">
                      +{formatCompactUsd(trader.monthPnl)}
                    </div>
                    <div className="text-[10px] text-muted-foreground">
                      30d +{trader.monthRoiPct}%
                    </div>
                  </div>
                </div>

                {trader.positions.length === 0 ? (
                  <div className="text-[10px] text-muted-foreground/70">
                    当前 BTC / ETH / SOL 空仓观望中
                  </div>
                ) : (
                  <div className="space-y-1">
                    {trader.positions.map((pos) => {
                      const isLong = pos.side === 'LONG';
                      const isProfit = pos.unrealizedPnl >= 0;
                      return (
                        <button
                          key={`${trader.address}-${pos.symbol}`}
                          type="button"
                          onClick={() => pushTraderPosToAi(trader, pos)}
                          className="group flex w-full items-center justify-between rounded-md bg-muted/60 px-2 py-1 text-[10px] ring-1 ring-border/70 hover:ring-ai/50 transition-colors cursor-pointer"
                        >
                          <div className="flex items-center gap-1.5">
                            <span
                              className={cn(
                                'rounded px-1 py-px font-semibold',
                                isLong ? 'bg-buy/15 text-buy' : 'bg-sell/15 text-sell'
                              )}
                            >
                              {isLong ? '多' : '空'} {pos.leverage}x
                            </span>
                            <span className="font-medium text-foreground">{pos.coin}</span>
                            <span className="text-muted-foreground">
                              {formatCompactUsd(pos.notionalUsd)}
                            </span>
                          </div>
                          <div className="flex items-center gap-1">
                            <span className={isProfit ? 'text-buy' : 'text-sell'}>
                              {isProfit ? '+' : ''}
                              {formatCompactUsd(pos.unrealizedPnl)}
                            </span>
                            <Sparkles className="h-2.5 w-2.5 text-ai opacity-0 group-hover:opacity-100 transition-opacity" />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
