// The chart picker and the cash ledger must agree on which USD equities can trade.
export const US_STOCKS = [
  ['NVDA', '英伟达', 'NASDAQ'], ['AAPL', '苹果', 'NASDAQ'], ['MSFT', '微软', 'NASDAQ'],
  ['AMZN', '亚马逊', 'NASDAQ'], ['GOOGL', '谷歌', 'NASDAQ'], ['META', 'Meta', 'NASDAQ'],
  ['TSLA', '特斯拉', 'NASDAQ'], ['AVGO', '博通', 'NASDAQ'], ['TSM', '台积电', 'NYSE'],
  ['NFLX', '奈飞', 'NASDAQ'], ['AMD', '超威半导体', 'NASDAQ'],
] as const;

export type CashMarket = 'stock' | 'spot';
export type CashOrder = { symbol: string; side: 'buy' | 'sell'; size: number; price: number };
export type CashFill = CashOrder & { time: number; quotedAt?: number; realizedPnl?: number };
export type CashWallet = {
  cash: number;
  balances: Record<string, number>;
  cost: Record<string, number>;
  fills: CashFill[];
};

export function emptyCashWallet(): CashWallet {
  return { cash: 10_000, balances: {}, cost: {}, fills: [] };
}

// A freshly fetched stock quote can be the previous session's closing price.
// Keep the provider's timestamp separate from the time of the HTTP response.
export function cashQuoteDeadline(market: CashMarket, quotedAt: number, receivedAt: number) {
  return market === 'spot' ? quotedAt + 15_000 : Math.min(receivedAt + 120_000, quotedAt + 7 * 86_400_000);
}

export function cashQuoteValid(market: CashMarket, quotedAt: number, receivedAt: number, now: number) {
  return Number.isSafeInteger(quotedAt) && quotedAt > 0 && Number.isSafeInteger(receivedAt)
    && quotedAt <= receivedAt && receivedAt <= now && now <= cashQuoteDeadline(market, quotedAt, receivedAt);
}

export function cashOrderError(market: CashMarket, order: CashOrder) {
  const { symbol, side, price, size } = order;
  if (market === 'stock' ? !US_STOCKS.some(([code]) => code === symbol) : !/^[A-Z0-9]+USDT$/.test(symbol)) {
    return '不支持该交易标的';
  }
  if (side !== 'buy' && side !== 'sell') return '请选择买入或卖出';
  if (!Number.isFinite(price) || price <= 0) return '报价暂不可用';
  if (market === 'stock' && (!Number.isSafeInteger(size) || size < 1)) return '请输入正整数股数';
  if (!Number.isFinite(size) || size <= 0 || +size.toFixed(8) !== size) return '请输入有效数量，最多 8 位小数';
  if (!Number.isFinite(size * price) || +(size * price).toFixed(8) <= 0) return '请输入有效的成交金额';
}

// Call after checking quote freshness, permissions and buying power.
export function settleCash(wallet: CashWallet, order: CashOrder, quotedAt: number, time: number): CashWallet {
  const { symbol, side, size, price } = order;
  const held = wallet.balances[symbol] ?? 0;
  const buying = side === 'buy';
  const amount = +(size * price).toFixed(8);
  const remaining = +(held + (buying ? size : -size)).toFixed(8);
  const basis = wallet.cost[symbol];
  const cost = { ...wallet.cost };
  let realizedPnl: number | undefined;
  // Legacy spot holdings may have no recorded purchase price.
  if (!held || basis !== undefined) {
    if (buying) cost[symbol] = +((basis ?? 0) + amount).toFixed(8);
    else {
      const released = remaining ? +(basis * size / held).toFixed(8) : basis;
      realizedPnl = +(amount - released).toFixed(8);
      cost[symbol] = +(basis - released).toFixed(8);
    }
  }
  if (!remaining) delete cost[symbol];
  const fill: CashFill = { symbol, side, size, price, quotedAt, time };
  if (realizedPnl !== undefined) fill.realizedPnl = realizedPnl;
  return {
    cash: +(wallet.cash + (buying ? -amount : amount)).toFixed(8),
    balances: { ...wallet.balances, [symbol]: remaining },
    cost,
    fills: [fill, ...wallet.fills].slice(0, 200),
  };
}
