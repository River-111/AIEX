import type { CandleBar, SymbolCode } from './types';

export async function fetchBinancePublicJson<T>(pathAndQuery: string, signal?: AbortSignal): Promise<T> {
  const request = (url: string) => fetch(url, {
    signal: signal && AbortSignal.any([signal, AbortSignal.timeout(5000)]),
  });

  // 优先从浏览器直连，以复用用户环境的系统网络代理。
  try {
    const direct = await request(`https://fapi.binance.com${pathAndQuery}`);
    if (direct.ok) return (await direct.json()) as T;
  } catch {
    signal?.throwIfAborted();
  }

  const proxied = await request(`/binance-fapi${pathAndQuery}`);
  if (!proxied.ok) throw new Error(`Binance REST failed: ${proxied.status}`);
  return (await proxied.json()) as T;
}

export type BinanceChartInterval = '1m' | '5m' | '15m' | '1h' | '4h' | '1d';

export async function fetchBinanceCandles(
  symbol: SymbolCode,
  interval: BinanceChartInterval,
  limit: number,
  signal?: AbortSignal,
): Promise<CandleBar[]> {
  const rows = await fetchBinancePublicJson<Array<[number, string, string, string, string, string]>>(
    `/fapi/v1/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`,
    signal,
  );
  if (!Array.isArray(rows)) throw new Error('Invalid Binance candles');

  const candles: CandleBar[] = [];
  for (const [openTime, open, high, low, close, volume] of rows) {
    const bar = {
      time: Math.floor(openTime / 1000),
      open: Number(open),
      high: Number(high),
      low: Number(low),
      close: Number(close),
      volume: Number(volume),
    };
    if (Object.values(bar).every(Number.isFinite) && bar.time > (candles.at(-1)?.time ?? 0)) {
      candles.push(bar);
    }
  }
  if (candles.length === 0) throw new Error('Empty Binance candles');
  return candles;
}
