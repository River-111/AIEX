import type { CandleBar } from './types';

const cooldownKey = 'binance-rest-retry-at';
let retryAt = 0;
let active = 0;
const queue: Array<() => void> = [];

export function restDelay() {
  try { retryAt = Math.max(retryAt, Number(sessionStorage.getItem(cooldownKey)) || 0); } catch { /* memory only */ }
  return Math.max(0, retryAt - Date.now());
}

function checkLimit(response: Response) {
  if (response.status !== 429 && response.status !== 418) return;
  const header = response.headers.get('Retry-After');
  const seconds = Number(header);
  const until = seconds > 0 ? Date.now() + seconds * 1000 : Date.parse(header ?? '');
  retryAt = Math.max(retryAt, until > Date.now() ? until : Date.now() + 60_000);
  try { sessionStorage.setItem(cooldownKey, String(retryAt)); } catch { /* memory only */ }
  throw new Error('Binance REST limited: ' + response.status);
}

export async function fetchBinancePublicJson<T>(pathAndQuery: string, signal?: AbortSignal): Promise<T> {
  // React may immediately dispose the first subscription during mount.
  if (!pathAndQuery.startsWith('/fapi/v1/aggTrades?')) await Promise.resolve();
  signal?.throwIfAborted();
  if (restDelay()) throw new Error('Binance REST cooling down');
  if (active >= 4) {
    await new Promise<void>(resolve => {
      if (/^\/fapi\/v1\/(aggTrades|klines)\?/.test(pathAndQuery)) queue.unshift(resolve);
      else queue.push(resolve);
    });
  } else active++;
  try {
    const request = (base: string) => {
      signal?.throwIfAborted();
      if (restDelay()) throw new Error('Binance REST cooling down');
      const history = pathAndQuery.startsWith('/fapi/v1/klines?');
      const aggregates = pathAndQuery.startsWith('/fapi/v1/aggTrades?');
      const timeout = AbortSignal.timeout(aggregates ? 20_000 : history ? 15_000 : 5_000);
      return fetch(base + pathAndQuery, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    };
    try {
      const direct = await request('https://fapi.binance.com');
      checkLimit(direct);
      if (direct.ok) return await direct.json() as T;
    } catch (error) {
      if (signal?.aborted || restDelay()) throw error;
    }
    const proxied = await request('/binance-fapi');
    checkLimit(proxied);
    if (!proxied.ok) throw new Error('Binance REST failed: ' + proxied.status);
    return await proxied.json() as T;
  } finally {
    const next = queue.shift();
    if (next) next();
    else active--;
  }
}

export type BinanceChartInterval = '1m' | '5m' | '15m' | '1h' | '4h' | '1d';

export async function fetchBinanceCandles(
  symbol: string,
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
