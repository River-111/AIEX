import { useEffect, useState } from 'react';
import { BarChart3, CandlestickChart, ChevronDown, Pencil, RefreshCw, Scan, TrendingUp } from 'lucide-react';
import { useMarketStore } from '@/shared/binance/marketStore';
import type { BinanceChartInterval } from '@/shared/binance/publicRest';
import type { SymbolCode } from '@/shared/binance/types';
import { cn, formatPrice } from '@/shared/lib/cn';
import { usePaperStore } from '@/shared/paper-engine/paperStore';
import { useLayoutStore } from '@/shared/layout/layoutStore';
import { BinanceChart, type ChartStyle } from './BinanceChart';
import { useTradingViewChart } from './useTradingViewChart';

const CHART_STYLE_STORAGE_KEY = 'ai-futures-chart-style';

type ChartInterval = '1' | '5' | '15' | '60' | '240' | 'D';

const INTERVAL_OPTIONS: Array<{ value: ChartInterval; label: string }> = [
  { value: '1', label: '1m' },
  { value: '5', label: '5m' },
  { value: '15', label: '15m' },
  { value: '60', label: '1h' },
  { value: '240', label: '4h' },
  { value: 'D', label: '1D' },
];

const BINANCE_INTERVAL: Record<ChartInterval, BinanceChartInterval> = {
  '1': '1m',
  '5': '5m',
  '15': '15m',
  '60': '1h',
  '240': '4h',
  D: '1d',
};

const TV_SYMBOL_MAP: Record<SymbolCode, string> = {
  BTCUSDT: 'BINANCE:BTCUSDT.P',
  ETHUSDT: 'BINANCE:ETHUSDT.P',
  SOLUSDT: 'BINANCE:SOLUSDT.P',
};

const SYMBOL_OPTIONS = Object.keys(TV_SYMBOL_MAP) as SymbolCode[];

export function ChartPanel() {
  const [interval, setInterval] = useState<ChartInterval>('15');
  const [chartStyle, setChartStyle] = useState<ChartStyle>(() => {
    if (typeof window === 'undefined') return 'candles';
    return localStorage.getItem(CHART_STYLE_STORAGE_KEY) === 'area' ? 'area' : 'candles';
  });
  const [showDrawingTools, setShowDrawingTools] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [resetNonce, setResetNonce] = useState(0);

  const selectChartStyle = (next: ChartStyle) => {
    setChartStyle(next);
    if (typeof window !== 'undefined') {
      localStorage.setItem(CHART_STYLE_STORAGE_KEY, next);
    }
  };

  const activeSymbol = useMarketStore((s) => s.activeSymbol);
  const setActiveSymbol = useMarketStore((s) => s.setActiveSymbol);
  const positions = usePaperStore((s) => s.positions);
  const active = useLayoutStore((s) => s.activePage === 'terminal');
  const symbolPositions = positions.filter((p) => p.symbol === activeSymbol);
  const { hostRef, colors, status, reload } = useTradingViewChart(
    TV_SYMBOL_MAP[activeSymbol], interval, showDrawingTools,
  );

  // 数字键 1~6 按位置快捷切换 K 线周期（1→1m, 2→5m, 3→15m, 4→1h, 5→4h, 6→1D）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      if (!active) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      const idx = Number(e.key) - 1;
      if (Number.isInteger(idx) && idx >= 0 && idx < INTERVAL_OPTIONS.length) {
        setInterval(INTERVAL_OPTIONS[idx].value);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active]);

  const handleRefresh = () => {
    setRefreshNonce((nonce) => nonce + 1);
    if (showDrawingTools) reload();
  };

  const handleResetView = () => {
    setResetNonce((nonce) => nonce + 1);
    if (showDrawingTools) reload();
  };

  return (
    <section className="@container flex h-full flex-col overflow-hidden rounded-xl border border-border bg-card">
      {/* 顶部工具栏：交易对 + K 线周期切换 + 持仓均价 + 纯图标画线/刷新/重置 */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="relative inline-flex items-center">
            <BarChart3 className="pointer-events-none absolute left-2 size-4 text-buy" aria-hidden="true" />
            <select
              aria-label="切换交易对"
              value={activeSymbol}
              onChange={(event) => {
                const symbol = SYMBOL_OPTIONS[event.currentTarget.selectedIndex];
                if (symbol && symbol !== activeSymbol) setActiveSymbol(symbol);
              }}
              className="cursor-pointer appearance-none rounded-md bg-muted py-1.5 pr-7 pl-7 font-semibold text-foreground scheme-dark hover:bg-secondary focus-visible:outline-2 focus-visible:outline-ring"
            >
              {SYMBOL_OPTIONS.map((symbol) => (
                <option key={symbol} value={symbol}>{symbol.replace('USDT', '/USDT')}</option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-2 size-3.5 text-muted-foreground" aria-hidden="true" />
          </div>

          {/* K 线周期切换条 */}
          <div className="flex items-center rounded-md bg-muted/90 p-0.5 ring-1 ring-border">
            {INTERVAL_OPTIONS.map((opt, idx) => (
              <button
                key={opt.value}
                type="button"
                title={`切换到 ${opt.label} 周期 (快捷键 ${idx + 1})`}
                aria-pressed={interval === opt.value}
                onClick={() => setInterval(opt.value)}
                className={cn(
                  'cursor-pointer rounded px-1 py-0.5 text-[11px] font-medium transition-colors font-tabular @min-[340px]:px-1.5 @min-[440px]:px-2',
                  interval === opt.value
                    ? 'bg-secondary text-buy'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* 图表类型切换：蜡烛图 / 平滑曲线图 */}
          <div className="flex items-center rounded-md bg-muted/90 p-0.5 ring-1 ring-border">
            <button
              type="button"
              title="蜡烛图 (K 线)"
              aria-label="切换为蜡烛图"
              aria-pressed={chartStyle === 'candles'}
              onClick={() => selectChartStyle('candles')}
              className={cn(
                'cursor-pointer rounded p-1 transition-colors',
                chartStyle === 'candles'
                  ? 'bg-secondary text-buy'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <CandlestickChart className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              title="曲线图 (平滑面积)"
              aria-label="切换为曲线图"
              aria-pressed={chartStyle === 'area'}
              onClick={() => selectChartStyle('area')}
              className={cn(
                'cursor-pointer rounded p-1 transition-colors',
                chartStyle === 'area'
                  ? 'bg-secondary text-buy'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <TrendingUp className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5 text-[11px] font-tabular">
          {symbolPositions.map((pos) => (
            <span
              key={pos.id}
              className={
                pos.side === 'LONG'
                  ? 'rounded bg-buy/15 px-2 py-0.5 text-buy ring-1 ring-buy/30'
                  : 'rounded bg-sell/15 px-2 py-0.5 text-sell ring-1 ring-sell/30'
              }
            >
              {pos.source === 'AI_AGENT' ? '🤖 ' : ''}
              {pos.side === 'LONG' ? '多均价' : '空均价'}{' '}
              {formatPrice(pos.entryPrice, activeSymbol)} ({pos.leverage}x)
            </span>
          ))}

          {/* 纯图标：按需展开/收起 TradingView 左侧画线工具栏 */}
          <button
            type="button"
            onClick={() => setShowDrawingTools((v) => !v)}
            title={showDrawingTools ? '返回币安 K 线图' : '打开 TradingView 画线工具'}
            aria-pressed={showDrawingTools}
            aria-label="切换画线工具栏"
            className={cn(
              'rounded-md p-1.5 transition-colors cursor-pointer disabled:cursor-default disabled:opacity-50',
              showDrawingTools
                ? 'bg-secondary text-ai'
                : 'text-muted-foreground hover:bg-secondary hover:text-foreground'
            )}
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>

          {/* 纯图标：刷新 K 线 */}
          <button
            type="button"
            onClick={handleRefresh}
            title="刷新 K 线数据"
            aria-label="刷新 K 线数据"
            className="rounded-md p-1.5 text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>

          {/* 纯图标：重置图表视图 */}
          <button
            type="button"
            onClick={handleResetView}
            title="重置图表视图"
            aria-label="重置图表视图"
            className="rounded-md p-1.5 text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors cursor-pointer"
          >
            <Scan className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="relative min-h-0 flex-1 w-full overflow-hidden bg-card">
        <BinanceChart
          symbol={activeSymbol}
          interval={BINANCE_INTERVAL[interval]}
          chartStyle={chartStyle}
          active={active}
          colors={colors}
          refreshNonce={refreshNonce}
          resetNonce={resetNonce}
          onRetry={handleRefresh}
        />
        {showDrawingTools && (
          <>
            {/* 向外扩 1px，裁掉 TradingView iframe 文档自带的边框 */}
            <div
              ref={hostRef}
              inert={status !== 'ready'}
              className={cn('absolute -inset-px bg-card', status !== 'ready' && 'invisible')}
            />
            {status !== 'ready' && (
              <div role="status" className="pointer-events-none absolute right-3 bottom-8 rounded-md border border-border bg-popover px-2 py-1 text-xs text-muted-foreground">
                {status === 'fallback' ? '画线工具暂不可用，正在重连' : '正在连接 TradingView 画线工具…'}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
