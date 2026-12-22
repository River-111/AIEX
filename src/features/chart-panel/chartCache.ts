import { subscribeCandles } from '@/shared/binance/candleFeed';
import type { CandleBar } from '@/shared/binance/types';

import { readSnapshot } from '@/shared/binance/displayCache';

// Only the chart receives cached history. Trading and indicators in marketStore use the live feed.
export const subscribeChartCandles: typeof subscribeCandles = (symbol, interval, listener) => {
  const key = 'chart-history:' + symbol + ':' + interval;
  let saved = readSnapshot<CandleBar[]>(key);
  if (!Array.isArray(saved) || !saved.length || !saved.every((b, i, bars) =>
    b && [b.time, b.open, b.high, b.low, b.close, b.volume].every(Number.isFinite)
    && (!i || b.time > bars[i - 1].time))) saved = undefined;
  if (saved) listener(saved, 'stale');
  return subscribeCandles(symbol, interval, (bars, event) => {
    if (event === 'snapshot' || bars.length >= (saved?.length ?? 0)) saved = undefined;
    if (saved && bars.length < saved.length && event !== 'snapshot') {
      const first = bars[0]?.time ?? Infinity;
      listener([...saved.filter(b => b.time < first), ...bars].slice(-200),
        event === 'update' ? event : 'stale');
      return;
    }
    listener(bars, event);
  });
};
