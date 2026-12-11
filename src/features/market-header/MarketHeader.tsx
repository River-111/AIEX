import { Cpu, RefreshCw, RotateCcw, Wifi } from 'lucide-react';
import { useMarketStore } from '@/shared/binance/marketStore';
import { useLayoutStore } from '@/shared/layout/layoutStore';
import { cn, formatPrice, formatUsd } from '@/shared/lib/cn';
import { calcPositionMetrics, usePaperStore } from '@/shared/paper-engine/paperStore';
import { ModuleManagerPopover } from './ModuleManagerPopover';
import { ThemeSettingsSheet } from './ThemeSettingsSheet';

export function MarketHeader() {
  const activeSymbol = useMarketStore((s) => s.activeSymbol);
  const status = useMarketStore((s) => s.status);
  const tickers = useMarketStore((s) => s.tickers);
  const triggerReconnect = useMarketStore((s) => s.triggerReconnect);

  const availableBalance = usePaperStore((s) => s.availableBalance);
  const positions = usePaperStore((s) => s.positions);
  const resetDemoAccount = usePaperStore((s) => s.resetDemoAccount);

  const activePage = useLayoutStore((s) => s.activePage);

  const currentTicker = tickers[activeSymbol];
  const isPositive = currentTicker.priceChangePercent >= 0;

  // 汇总账户总权益 = 可用余额 + 所有持仓占用保证金 + 总浮动盈亏
  const totalUnrealizedPnl = positions.reduce((acc, pos) => {
    const ticker = tickers[pos.symbol];
    const currentPrice = Number.isFinite(ticker?.lastPrice)
      ? ticker.lastPrice
      : Number.isFinite(ticker?.markPrice)
        ? ticker.markPrice
        : pos.entryPrice;
    return acc + calcPositionMetrics(pos, currentPrice).unrealizedPnl;
  }, 0);
  const totalMargin = positions.reduce((acc, pos) => acc + pos.margin, 0);
  const totalEquity = availableBalance + totalMargin + totalUnrealizedPnl;

  return (
    <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border bg-card px-3.5 py-2">
      {/* 左侧：品牌与实时行情 */}
      <div className="flex shrink-0 items-center gap-3">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-buy/15 text-buy ring-1 ring-buy/30">
            <Cpu className="h-4 w-4" />
          </div>
          <div className="whitespace-nowrap">
            <div className="flex items-center gap-1.5 text-sm font-semibold tracking-tight text-foreground">
              AI Futures
              <span className="rounded bg-ai/20 px-1.5 py-0.5 text-[10px] font-medium text-ai">
                DEMO
              </span>
            </div>
            <p className="hidden text-[11px] text-muted-foreground 2xl:block">永续合约智能演示终端</p>
          </div>
        </div>

        {/* 核心实时行情指标 */}
        <div className="hidden items-center gap-4 lg:flex font-tabular whitespace-nowrap">
          <div>
            <div
              className={cn(
                'text-base font-bold leading-tight',
                isPositive ? 'text-buy' : 'text-sell'
              )}
            >
              {formatPrice(currentTicker.lastPrice, activeSymbol)}
            </div>
            <div
              className={cn(
                'text-[11px] font-medium',
                isPositive ? 'text-buy/90' : 'text-sell/90'
              )}
            >
              {isPositive ? '+' : ''}
              {currentTicker.priceChangePercent.toFixed(2)}%
            </div>
          </div>

          <div className="hidden text-xs xl:block">
            <div className="text-muted-foreground/80">标记价格</div>
            <div className="text-foreground">{formatPrice(currentTicker.markPrice, activeSymbol)}</div>
          </div>

          <div className="hidden text-xs xl:block">
            <div className="text-muted-foreground/80">资金费率</div>
            <div className="text-warning">{(currentTicker.fundingRate * 100).toFixed(4)}%</div>
          </div>

          <div className="hidden text-xs 2xl:block">
            <div className="text-muted-foreground/80">24h 最高 / 最低</div>
            <div className="text-foreground/80">
              {formatPrice(currentTicker.high24h, activeSymbol)} /{' '}
              {formatPrice(currentTicker.low24h, activeSymbol)}
            </div>
          </div>
        </div>
      </div>

      {/* 右侧：虚拟资金概览与数据源状态开关 */}
      <div className="flex min-w-0 flex-wrap items-center gap-2 font-tabular whitespace-nowrap">
        <div className="flex items-center gap-3 rounded-lg bg-muted/80 px-2.5 py-1.5 ring-1 ring-border">
          <div className="text-xs">
            <span className="text-muted-foreground">权益 </span>
            <span className="font-semibold text-foreground">{formatUsd(totalEquity)} U</span>
          </div>
          <div className="h-3.5 w-px bg-secondary" />
          <div className="text-xs">
            <span className="text-muted-foreground">浮盈 </span>
            <span
              className={cn(
                'font-semibold',
                totalUnrealizedPnl >= 0 ? 'text-buy' : 'text-sell'
              )}
            >
              {totalUnrealizedPnl >= 0 ? '+' : ''}
              {formatUsd(totalUnrealizedPnl)}
            </span>
          </div>
          <button
            type="button"
            onClick={resetDemoAccount}
            title="重置虚拟账户至 100,000 USDT"
            className="rounded p-1 text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* 工作台模块管理开关（交易台页面显示） + LCH 主题色抽屉 */}
        {activePage === 'terminal' && <ModuleManagerPopover />}
        <ThemeSettingsSheet />

        {/* 币安直连状态徽章（点击可手动重连） */}
        <button
          type="button"
          onClick={triggerReconnect}
          title="始终直连币安 U 本位合约公开实时行情（点击可立即重连）"
          className={cn(
            'flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium ring-1 transition-colors cursor-pointer',
            status === 'binance-live'
              ? 'bg-buy/10 text-buy ring-buy/30 hover:bg-buy/20'
              : 'bg-warning/10 text-warning ring-warning/30 hover:bg-warning/20'
          )}
        >
          {status === 'binance-live' ? (
            <>
              <Wifi className="h-3.5 w-3.5 text-buy" />
              <span>Binance</span>
            </>
          ) : (
            <>
              <RefreshCw className="h-3.5 w-3.5 animate-spin text-warning" />
              <span>{status === 'reconnecting' ? '币安重连中...' : '连接币安中...'}</span>
            </>
          )}
        </button>
      </div>
    </header>
  );
}
