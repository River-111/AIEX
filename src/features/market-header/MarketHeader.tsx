import { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useMarketStore } from '@/shared/binance/marketStore';
import { calcOrderMargin, calcPositionMetrics, subAccountCash, usePaperStore } from '@/shared/paper-engine/paperStore';
import { EquityPnlPopover } from './EquityPnlPopover';

export function MarketHeader({ compact = false }: { compact?: boolean }) {
  const availableBalance = usePaperStore((s) => s.availableBalance);
  const reservedCash = usePaperStore(subAccountCash);
  const positions = usePaperStore((s) => s.positions);
  const openOrders = usePaperStore((s) => s.openOrders);

  const positionPrices = useMarketStore(useShallow((state) => positions.map((position) => {
    const ticker = state.tickers[position.symbol];
    return Number.isFinite(ticker?.lastPrice) ? ticker.lastPrice
      : Number.isFinite(ticker?.markPrice) ? ticker.markPrice : position.entryPrice;
  })));
  const totalUnrealizedPnl = useMemo(
    () => positions.reduce((sum, position, index) =>
      sum + calcPositionMetrics(position, positionPrices[index]).unrealizedPnl, 0),
    [positions, positionPrices],
  );
  const totalMargin = positions.reduce((acc, pos) => acc + pos.margin, 0);
  const frozenOrderMargin = openOrders.reduce((acc, order) => acc + calcOrderMargin(order), 0);
  const totalEquity = availableBalance + reservedCash + totalMargin + frozenOrderMargin + totalUnrealizedPnl;

  return (
    <div className="flex shrink-0 items-center font-tabular whitespace-nowrap">
      <EquityPnlPopover
        compact={compact}
        hasPositions={positions.length > 0}
        totalEquity={totalEquity}
        frozenOrderMargin={frozenOrderMargin}
        totalUnrealizedPnl={totalUnrealizedPnl}
      />
    </div>
  );
}
