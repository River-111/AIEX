import type { Sample } from './heatModel';
import type { MarketTrade } from '@/shared/binance/types';

type Side = 'buy' | 'sell';
export type Change = {
  time: number; side: Side; price: number; before: number; after: number;
  matched: number; kind: '大单出现' | '大单加挂' | '疑似撤单' | '伴随成交' | '挂量减少';
};
export type Snapshot = {
  ms: number; rows: Sample[]; changes: Change[]; share: number;
  levels: Record<Side, Map<number,number>>; edge: Record<Side,number>;
};

export function quantity(book: Snapshot, side: Side, price: number) {
  // A price beyond the last visible level may still have resting orders.
  if (side === 'buy' ? price < book.edge.buy : price > book.edge.sell) return undefined;
  return book.levels[side].get(price) ?? 0;
}

export function snapshot(ms: number, rows: Sample[], previous: Snapshot | undefined, trades: MarketTrade[]): Snapshot {
  const levels = { buy: new Map<number,number>(), sell: new Map<number,number>() };
  let buy = 0, sell = 0;
  for (const r of rows) {
    if (r.buy) levels.buy.set(r.price,r.buy);
    if (r.sell) levels.sell.set(r.price,r.sell);
    buy += r.buy;
    sell += r.sell;
  }
  const book: Snapshot = { ms, rows, levels, share:buy/(buy+sell), changes:[],
    edge:{buy:Math.min(...levels.buy.keys()),sell:Math.max(...levels.sell.keys())} };
  if (!previous || ms <= previous.ms || ms-previous.ms > 25000) return book;
  const fills = { buy:new Map<number,number>(), sell:new Map<number,number>() };
  let active = false;
  for (const t of trades) {
    if (t.time <= previous.ms || t.time > ms) continue;
    active = true;
    const map = t.isBuyerMaker ? fills.buy : fills.sell;
    map.set(t.price,(map.get(t.price) ?? 0)+t.qty);
  }
  for (const side of ['buy','sell'] as const) {
    const old = previous.levels[side];
    const sizes = [...old.values()].sort((a,b)=>a-b);
    const threshold = sizes[Math.floor(sizes.length/2)]*5;
    for (const price of new Set([...old.keys(),...levels[side].keys()])) {
      const before = quantity(previous,side,price), after = quantity(book,side,price);
      if (before == null || after == null || before === after) continue;
      const diff = after-before;
      const matched = fills[side].get(price) ?? 0;
      if (diff > 0 ? diff < threshold : before < threshold || -diff < before/2) continue;
      const kind = diff>0 ? (before ? '大单加挂' : '大单出现')
        : matched>0 ? '伴随成交' : active ? '疑似撤单' : '挂量减少';
      book.changes.push({time:ms,side,price,before,after,matched,kind});
    }
  }
  book.changes.sort((a,b)=>Math.abs(b.after-b.before)-Math.abs(a.after-a.before));
  return book;
}
