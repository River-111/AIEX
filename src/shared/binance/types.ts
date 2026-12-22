export type SymbolCode = string;

export type FeedConnectionStatus = 'connecting' | 'binance-live' | 'reconnecting';

export interface CandleBar {
  time: number; // Unix timestamp in seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface OrderbookLevel {
  price: number;
  qty: number;
  total: number;
}

export interface MarketTrade {
  id: string;
  price: number;
  qty: number;
  time: number;
  isBuyerMaker: boolean; // true = 主动卖出(红), false = 主动买入(绿)
}

export interface SymbolTicker {
  symbol: SymbolCode;
  /** Exchange timestamps in milliseconds. An uninitialized ticker has none. */
  tradeTime?: number;
  markTime?: number;
  statsTime?: number;
  lastPrice: number;
  markPrice: number;
  priceChangePercent: number;
  high24h: number;
  low24h: number;
  volume24hUsd: number;
  fundingRate: number;
}
