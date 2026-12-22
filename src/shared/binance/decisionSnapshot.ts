import { liveCandles } from './candleFeed';
import { fetchDepth, useMarketStore } from './marketStore';
import { fetchBinanceCandles, fetchBinancePublicJson } from './publicRest';
import type { CandleBar, OrderbookLevel, SymbolCode } from './types';

const MAX_AGE = 5_000;
const CACHE_MS = 1_000;
const MIN_BARS = 20;
type Market = ReturnType<typeof useMarketStore.getState>;
type Book = Pick<Market, 'bids' | 'asks' | 'depthTime'>;

export interface DecisionSnapshot extends Book {
  symbol: SymbolCode;
  candles: CandleBar[];
  lastPrice: number;
  tradeTime: number;
  fetchedAt: number;
  feedVersion: number;
  priceChangePercent?: number;
  fundingRate?: number;
}

const pending = new Map<string, Promise<DecisionSnapshot | null>>();
const cache = new Map<string, DecisionSnapshot>();

function recent(time: number | undefined, now: number, maxAge = MAX_AGE): time is number {
  return time !== undefined && Number.isSafeInteger(time) && time > 0 && now - time <= maxAge && time <= now + 1000;
}

function validBars(bars: CandleBar[] | undefined, now: number): bars is CandleBar[] {
  if (!bars || bars.length < MIN_BARS) return false;
  const minute = Math.floor(now / 60_000) * 60;
  return bars.slice(-MIN_BARS).every(({ time, open, high, low, close, volume }, i) =>
    time === minute - (MIN_BARS - 1 - i) * 60 &&
    [open, high, low, close, volume].every(Number.isFinite) &&
    volume >= 0 && low > 0 && low <= Math.min(open, close) && high >= Math.max(open, close)
  );
}

function validSide(levels: OrderbookLevel[], direction: 1 | -1) {
  return levels.length > 0 && levels.every(({ price, qty }, i) =>
    Number.isFinite(price) && price > 0 && Number.isFinite(qty) && qty > 0 &&
    (i === 0 || direction * (price - levels[i - 1].price) > 0)
  );
}

function validBook({ bids, asks, depthTime }: Book, now: number) {
  return recent(depthTime, now) && validSide(bids, -1) && validSide(asks, 1) && bids[0].price < asks[0].price;
}

function connected(market: Market) {
  return market.status === 'binance-live' && (typeof navigator === 'undefined' || navigator.onLine !== false);
}

// Recheck just before execution, especially after awaiting a model response.
export function isDecisionSnapshotFresh(snapshot: DecisionSnapshot, now = Date.now()): boolean {
  const market = useMarketStore.getState();
  return connected(market) && snapshot.feedVersion === market.feedVersion && market.contracts.includes(snapshot.symbol) &&
    recent(snapshot.fetchedAt, now) && recent(snapshot.tradeTime, now) &&
    Number.isFinite(snapshot.lastPrice) && snapshot.lastPrice > 0 &&
    validBook(snapshot, now) && validBars(snapshot.candles, now);
}

async function fetchPrice(symbol: SymbolCode, signal: AbortSignal) {
  const quote = await fetchBinancePublicJson<{ symbol: string; price: string; time: number }>(
    '/fapi/v2/ticker/price?symbol=' + encodeURIComponent(symbol), signal,
  );
  if (quote.symbol !== symbol) throw new Error('Unexpected quote symbol');
  return { lastPrice: Number(quote.price), tradeTime: quote.time };
}

async function readSnapshot(symbol: SymbolCode): Promise<DecisionSnapshot | null> {
  const market = useMarketStore.getState();
  const now = Date.now();
  const ticker = market.tickers[symbol];
  const trade = ticker?.symbol === symbol && recent(ticker.tradeTime, now) &&
    Number.isFinite(ticker.lastPrice) && ticker.lastPrice > 0
    ? { lastPrice: ticker.lastPrice, tradeTime: ticker.tradeTime } : null;
  // Without a current trade, even an on-time candle could have a stale close.
  const localBars = trade ? liveCandles(symbol, '1m') : undefined;
  const signal = AbortSignal.timeout(MAX_AGE);
  // Capture each input against the requested symbol. Never fall back to another
  // instrument's chart after an async load or write REST prices to the trade stream.
  const [bars, book, price] = await Promise.all([
    validBars(localBars, now) ? localBars : fetchBinanceCandles(encodeURIComponent(symbol), '1m', 30, signal),
    market.activeSymbol === symbol && validBook(market, now) ? market : fetchDepth(symbol, signal),
    trade ?? fetchPrice(symbol, signal),
  ]);
  if (signal.aborted) return null;
  const fetchedAt = Date.now();
  const snapshot: DecisionSnapshot = {
    symbol, fetchedAt, feedVersion: market.feedVersion, ...price,
    candles: bars.slice(-MIN_BARS),
    bids: book.bids, asks: book.asks, depthTime: book.depthTime,
  };
  // The 24h endpoint is polled every 30 seconds. No initialized zero values
  // or previous-symbol stats are supplied to the model as if measured.
  if (ticker?.symbol === symbol) {
    if (recent(ticker.statsTime, fetchedAt, 60_000) && Number.isFinite(ticker.priceChangePercent)) {
      snapshot.priceChangePercent = ticker.priceChangePercent;
    }
    if (recent(ticker.markTime, fetchedAt) && Number.isFinite(ticker.fundingRate)) {
      snapshot.fundingRate = ticker.fundingRate;
    }
  }
  return isDecisionSnapshotFresh(snapshot, fetchedAt) ? snapshot : null;
}

/** Coalesce signals for the same contract. Missing or expired inputs mean no decision. */
export async function getDecisionSnapshot(symbol: SymbolCode): Promise<DecisionSnapshot | null> {
  const market = useMarketStore.getState();
  if (!connected(market) || !market.contracts.includes(symbol)) return null;

  const previous = cache.get(symbol);
  if (previous && Date.now() - previous.fetchedAt < CACHE_MS && isDecisionSnapshotFresh(previous)) return previous;
  const shared = pending.get(symbol);
  if (shared) return shared;
  const request = readSnapshot(symbol).catch(() => null);
  pending.set(symbol, request);
  try {
    const snapshot = await request;
    if (snapshot) {
      for (const [key, value] of cache) if (snapshot.fetchedAt - value.fetchedAt >= CACHE_MS) cache.delete(key);
      cache.set(symbol, snapshot);
    }
    return snapshot;
  } finally {
    pending.delete(symbol);
  }
}
