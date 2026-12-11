import type { CandleBar, SymbolCode } from '@/shared/binance/types';

export type BacktestInterval = '15m' | '1h' | '4h';

export interface HistoricalFundingPoint {
  fundingTime: number;
  fundingRate: number;
}

export interface HistoricalDataset {
  symbol: SymbolCode;
  interval: BacktestInterval;
  candles: CandleBar[];
  fundingRates: HistoricalFundingPoint[];
}

const INTERVAL_MS: Record<BacktestInterval, number> = {
  '15m': 15 * 60_000,
  '1h': 60 * 60_000,
  '4h': 4 * 60 * 60_000,
};

async function fetchBinanceJson<T>(pathAndQuery: string): Promise<T> {
  try {
    const direct = await fetch(`https://fapi.binance.com${pathAndQuery}`, {
      signal: AbortSignal.timeout(8000),
    });
    if (direct.ok) return (await direct.json()) as T;
  } catch {
    // fallback to local vite proxy
  }
  const proxy = await fetch(`/binance-fapi${pathAndQuery}`, {
    signal: AbortSignal.timeout(8000),
  });
  if (!proxy.ok) throw new Error(`Binance API ${proxy.status}`);
  return (await proxy.json()) as T;
}

/**
 * 分页拉取币安 U 本位永续合约真实历史 K 线与资金费率（无任何模拟数据）
 */
export async function fetchBinanceHistoricalDataset(
  symbol: SymbolCode,
  interval: BacktestInterval,
  days: number,
  onProgress?: (pct: number, label: string) => void
): Promise<HistoricalDataset> {
  const stepMs = INTERVAL_MS[interval];
  const now = Date.now();
  const startTime = now - days * 24 * 60 * 60_000;
  const totalBarsNeeded = Math.ceil((now - startTime) / stepMs);
  const maxBatches = Math.min(8, Math.ceil(totalBarsNeeded / 1000));

  const allCandles: CandleBar[] = [];
  let cursor = startTime;

  for (let b = 0; b < maxBatches; b++) {
    onProgress?.(
      Math.round(((b + 0.5) / (maxBatches + 1)) * 100),
      `拉取币安真实 K 线 (${b + 1}/${maxBatches})...`
    );

    const raw = await fetchBinanceJson<Array<Array<string | number>>>(
      `/fapi/v1/klines?symbol=${symbol}&interval=${interval}&startTime=${cursor}&limit=1000`
    );
    if (!Array.isArray(raw) || raw.length === 0) break;

    for (const row of raw) {
      const openTimeMs = Number(row[0]);
      if (openTimeMs > now) continue;
      allCandles.push({
        time: Math.floor(openTimeMs / 1000),
        open: parseFloat(String(row[1])),
        high: parseFloat(String(row[2])),
        low: parseFloat(String(row[3])),
        close: parseFloat(String(row[4])),
        volume: parseFloat(String(row[5])),
      });
    }

    const lastOpenMs = Number(raw[raw.length - 1][0]);
    if (raw.length < 1000 || lastOpenMs + stepMs >= now) break;
    cursor = lastOpenMs + stepMs;
  }

  // 去重并按时间升序
  const dedupMap = new Map<number, CandleBar>();
  for (const c of allCandles) {
    dedupMap.set(c.time, c);
  }
  const candles = Array.from(dedupMap.values()).sort((a, b) => a.time - b.time);

  onProgress?.(92, '拉取币安真实历史资金费率...');
  let fundingRates: HistoricalFundingPoint[] = [];
  try {
    const rawFunding = await fetchBinanceJson<
      Array<{ fundingTime: number; fundingRate: string }>
    >(`/fapi/v1/fundingRate?symbol=${symbol}&startTime=${startTime}&limit=1000`);
    fundingRates = rawFunding
      .map((f) => ({
        fundingTime: Number(f.fundingTime),
        fundingRate: parseFloat(f.fundingRate) || 0,
      }))
      .sort((a, b) => a.fundingTime - b.fundingTime);
  } catch {
    fundingRates = [];
  }

  onProgress?.(100, '历史数据就绪');
  return { symbol, interval, candles, fundingRates };
}
