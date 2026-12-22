import type { DecisionSnapshot } from '@/shared/binance/decisionSnapshot';
import type { DeepSeekContextInput } from '@/shared/llm/deepseekStore';
import { measureAtr } from './aiSignalEngine';

type Snapshot = Pick<DecisionSnapshot,
  'symbol' | 'lastPrice' | 'priceChangePercent' | 'fundingRate' | 'candles' | 'bids' | 'asks'
>;
type ModelMarket = Omit<DeepSeekContextInput, 'symbolPositions' | 'smartMoney' | 'activeNews'>;

// Use the same 14 true ranges and ten levels for the local evaluator and the model.
export function modelMarket(snapshot: Snapshot): ModelMarket | null {
  const { symbol, lastPrice, candles, bids, asks, priceChangePercent, fundingRate } = snapshot;
  const atr = measureAtr(candles, lastPrice);
  if (!atr || candles.length < 20) return null;
  const mean = (length: number) => candles.slice(-length).reduce((sum, c) => sum + c.close, 0) / length;
  const volume = (side: typeof bids) => side.slice(0, 10).reduce((sum, b) => sum + b.qty, 0);
  const buy = volume(bids);
  const sell = volume(asks);
  if (!(buy > 0 && sell > 0 && Number.isFinite(buy + sell))) return null;
  return {
    symbol, lastPrice, priceChange24hPct: priceChangePercent, fundingRate,
    rawAtrPct: +atr.rawAtrPct.toFixed(6),
    atrSwingPct: +atr.atrSwingPct.toFixed(4),
    bidImbalancePct: Math.round(buy / (buy + sell) * 100),
    avg5: mean(5), avg20: mean(20),
  };
}
