import { useEffect, useState } from 'react';
import { SPOT_ASSETS, STOCK_ASSETS, type ChartAsset } from './chartAssets';
import { CashTradeButton, type CashQuote } from './CashTradingPanel';
import { quotePrice } from './quotePrice';

type Snapshot = CashQuote & {
  high24h: number;
  low24h: number;
  priceChangePercent: number;
  volume24hUsd: number;
};
type Quotes = Record<string, Snapshot>;
const spotSymbols = SPOT_ASSETS.map((a) => a.id.slice(5));
async function spotQuotes(signal: AbortSignal) {
  const r = await fetch(
    '/binance-spot/api/v3/ticker/24hr?symbols=' + encodeURIComponent(JSON.stringify(spotSymbols)),
    { signal, cache: 'no-store' },
  );
  if (!r.ok) throw Error();
  const rows: Array<Record<string, string>> = await r.json();
  const quotes: Quotes = {};
  for (const row of rows) {
    if (!spotSymbols.includes(row.symbol) || !Number.isFinite(+row.lastPrice) || !(+row.lastPrice > 0)) continue;
    quotes['SPOT:' + row.symbol] = {
      lastPrice: +row.lastPrice,
      high24h: +row.highPrice,
      low24h: +row.lowPrice,
      priceChangePercent: +row.priceChangePercent,
      volume24hUsd: +row.quoteVolume,
      time: Math.min(Date.now(), Number(row.closeTime)),
      receivedAt: Date.now(),
    };
  }
  return quotes;
}
async function stockQuotes(signal: AbortSignal, publish: (next: Quotes) => void) {
  const quotes: Quotes = {};
  await Promise.allSettled(
    STOCK_ASSETS.map(async ({ id }) => {
      const response = await fetch('/proxy-macro-futures/' + id + '?range=1d&interval=1d', { signal, cache: 'no-store' });
      if (!response.ok) return;
      const meta = (await response.json()).chart?.result?.[0]?.meta;
      if (meta?.symbol !== id || meta.currency !== 'USD' || !Number.isFinite(meta.regularMarketPrice)
          || meta.regularMarketPrice <= 0 || !Number.isFinite(meta.regularMarketTime)) return;
      const lastPrice = meta.regularMarketPrice;
      quotes[id] = {
        lastPrice,
        high24h: meta.regularMarketDayHigh,
        low24h: meta.regularMarketDayLow,
        priceChangePercent: (lastPrice / meta.chartPreviousClose - 1) * 100,
        volume24hUsd: meta.regularMarketVolume,
        time: meta.regularMarketTime * 1000,
        receivedAt: Date.now(),
      };
      if (!signal.aborted) publish({ ...quotes });
    }),
  );
  return quotes;
}
export function useSnapshots(kind: 'stock' | 'spot', enabled: boolean) {
  const [quotes, set] = useState<Quotes>({});
  const [pending, setPending] = useState(true);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!enabled) {
      set({});
      setPending(true);
      return;
    }
    const controller = new AbortController();
    let timer: number;
    async function load() {
      const signal = AbortSignal.any([
        controller.signal,
        AbortSignal.timeout(kind === 'stock' ? 25000 : 10000),
      ]);
      const next = await (kind === 'spot' ? spotQuotes(signal) : stockQuotes(signal, partial => set(prev => ({...prev,...partial})))).catch(() => ({}));
      if (controller.signal.aborted) return;
      set(next);
      setPending(false);
      timer = window.setTimeout(load, kind === 'spot' ? 5000 : 60000);
    }
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [kind, enabled, attempt]);
  return { quotes, pending, refresh: () => retry(n => n + 1) };
}
export function MarketSummary({ asset, q, refresh }: { asset: ChartAsset; q?: Snapshot; refresh: () => void }) {
  const stock = asset.category === 'stock';
  return (
    <div className="p-4 text-xs font-tabular">
      <div className="flex items-baseline gap-2">
        <strong className="text-base">{asset.label}</strong>
        {asset.nameZh}
        <span className="ml-auto text-muted-foreground">
          {stock ? asset.tvSymbol.split(':')[0] : '币安现货'}
        </span>
      </div>
      <div className="my-3 flex flex-wrap items-center justify-between gap-2">
        <div className="text-xl font-semibold">
          {quotePrice(asset.id, q?.lastPrice)}{' '}
          <span className="text-xs text-muted-foreground">{stock ? 'USD' : 'USDT'}</span>
        </div>
        <CashTradeButton key={asset.id} asset={asset} quote={q} refresh={refresh} />
      </div>
      <div className="grid grid-cols-2 gap-3 border-t border-border py-3">
        {[
          [stock ? '日高' : '24h 最高', q?.high24h],
          [stock ? '日低' : '24h 最低', q?.low24h],
        ].map(([label, n]) => (
          <div key={label}>
            <div className="mb-1 text-muted-foreground">{label}</div>
            {quotePrice(asset.id, n as number)}
          </div>
        ))}
      </div>
      <p className="text-muted-foreground">
        {stock ? 'Yahoo Finance · 行情可能延迟' : '现货行情 · 无杠杆'} ·{' '}
        {q?.time ? new Date(q.time).toLocaleString() : '报价暂不可用'}
      </p>
    </div>
  );
}
