import type { MarketTrade } from './types';

export function parseAggregate(data: Record<string, unknown>): MarketTrade | undefined {
  const id = Number(data.a);
  const price = Number(data.p);
  const qty = Number(data.q);
  const time = Number(data.T);
  if (!Number.isSafeInteger(id) || id < 0 || !Number.isFinite(price) || price <= 0 ||
      !Number.isFinite(qty) || qty <= 0 || !Number.isSafeInteger(time) || time <= 0) return;
  return { id: String(id), price, qty, time, isBuyerMaker: Boolean(data.m) };
}

// Only live prints drive paper trading. Never wait for missing IDs.
export function createLiveSequence(deliver: (trade: MarketTrade) => void) {
  let lastId = -1;
  return {
    push(trade: MarketTrade) {
      const id = Number(trade.id);
      if (id <= lastId) return;
      lastId = id;
      deliver(trade);
    },
  };
}
