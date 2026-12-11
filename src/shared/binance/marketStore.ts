import { create } from 'zustand';
import type {
  CandleBar,
  FeedConnectionStatus,
  MarketTrade,
  OrderbookLevel,
  SymbolCode,
  SymbolTicker,
} from './types';
import { usePaperStore } from '@/shared/paper-engine/paperStore';
import { fetchBinanceCandles, fetchBinancePublicJson } from './publicRest';

interface MarketState {
  activeSymbol: SymbolCode;
  status: FeedConnectionStatus;
  reconnectNonce: number;
  tickers: Record<SymbolCode, SymbolTicker>;
  candles: CandleBar[];
  /** 每次全量载入币安历史 K 线快照时递增，通知图表执行全量 setData */
  candlesVersion: number;
  bids: OrderbookLevel[];
  asks: OrderbookLevel[];
  recentTrades: MarketTrade[];

  setActiveSymbol: (symbol: SymbolCode) => void;
  triggerReconnect: () => void;
}

const ALL_SYMBOLS: SymbolCode[] = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'];

function parseStreamSymbol(stream: string): SymbolCode | null {
  const upper = stream.split('@')[0]?.toUpperCase();
  if (upper === 'BTCUSDT' || upper === 'ETHUSDT' || upper === 'SOLUSDT') {
    return upper;
  }
  return null;
}

function createEmptyTicker(symbol: SymbolCode): SymbolTicker {
  return {
    symbol,
    lastPrice: Number.NaN,
    markPrice: Number.NaN,
    priceChangePercent: 0,
    high24h: Number.NaN,
    low24h: Number.NaN,
    volume24hUsd: 0,
    fundingRate: 0,
  };
}

export const useMarketStore = create<MarketState>((set) => ({
  activeSymbol: 'BTCUSDT',
  status: 'connecting',
  reconnectNonce: 0,
  tickers: {
    BTCUSDT: createEmptyTicker('BTCUSDT'),
    ETHUSDT: createEmptyTicker('ETHUSDT'),
    SOLUSDT: createEmptyTicker('SOLUSDT'),
  },
  candles: [],
  candlesVersion: 0,
  bids: [],
  asks: [],
  recentTrades: [],

  setActiveSymbol: (symbol) =>
    set((s) => ({
      activeSymbol: symbol,
      status: 'connecting',
      candles: [],
      candlesVersion: s.candlesVersion + 1,
      bids: [],
      asks: [],
      recentTrades: [],
    })),

  triggerReconnect: () =>
    set((s) => ({
      status: 'connecting',
      reconnectNonce: s.reconnectNonce + 1,
    })),
}));

/**
 * 纯币安 U 本位永续合约公开行情订阅器（无任何本地模拟回退）
 * 1. 拉取真实历史 150 根 1m K 线、24h 行情、初始 10 档盘口与初始最近成交快照
 * 2. 按币安合约最新分区规范建立两条 WebSocket 组合流：
 *    - /public/stream: 盘口深度 (@depth10@100ms)
 *    - /market/stream: 逐笔成交 (@aggTrade)、标记价格 (@markPrice@1s)、1m K 线 (@kline_1m)
 */
export function startMarketFeed(symbol: SymbolCode): () => void {
  let disposed = false;
  let publicWs: WebSocket | null = null;
  let marketWs: WebSocket | null = null;
  let publicReconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let marketReconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let restHistoryLoaded = false;

  const loadRestSnapshots = async () => {
    try {
      const [parsedCandles, rawTicker, rawDepth, rawTrades] = await Promise.all([
        fetchBinanceCandles(symbol, '1m', 150),
        fetchBinancePublicJson<{
          lastPrice: string;
          priceChangePercent: string;
          highPrice: string;
          lowPrice: string;
          quoteVolume: string;
        }>(`/fapi/v1/ticker/24hr?symbol=${symbol}`),
        fetchBinancePublicJson<{
          bids: Array<[string, string]>;
          asks: Array<[string, string]>;
        }>(`/fapi/v1/depth?symbol=${symbol}&limit=10`),
        fetchBinancePublicJson<
          Array<{
            id: number;
            price: string;
            qty: string;
            time: number;
            isBuyerMaker: boolean;
          }>
        >(`/fapi/v1/trades?symbol=${symbol}&limit=20`).catch(() => []),
      ]);

      if (disposed) return;

      let bSum = 0;
      const bids: OrderbookLevel[] = (rawDepth.bids || []).slice(0, 10).map(([p, q]) => {
        const qty = parseFloat(q);
        bSum = +(bSum + qty).toFixed(3);
        return { price: parseFloat(p), qty, total: bSum };
      });

      let aSum = 0;
      const asks: OrderbookLevel[] = (rawDepth.asks || []).slice(0, 10).map(([p, q]) => {
        const qty = parseFloat(q);
        aSum = +(aSum + qty).toFixed(3);
        return { price: parseFloat(p), qty, total: aSum };
      });

      const initialTrades: MarketTrade[] = (Array.isArray(rawTrades) ? rawTrades : [])
        .map((t) => ({
          id: `rest-${t.id}`,
          price: parseFloat(t.price),
          qty: parseFloat(t.qty),
          time: Number(t.time),
          isBuyerMaker: Boolean(t.isBuyerMaker),
        }))
        .reverse();

      restHistoryLoaded = true;
      const lastPrice = parseFloat(rawTicker.lastPrice);

      useMarketStore.setState((cur) => ({
        candles: parsedCandles,
        candlesVersion: cur.candlesVersion + 1,
        bids: cur.bids.length > 0 ? cur.bids : bids,
        asks: cur.asks.length > 0 ? cur.asks : asks,
        recentTrades: cur.recentTrades.length > 0 ? cur.recentTrades : initialTrades,
        tickers: {
          ...cur.tickers,
          [symbol]: {
            ...cur.tickers[symbol],
            lastPrice: Number.isFinite(cur.tickers[symbol].lastPrice)
              ? cur.tickers[symbol].lastPrice
              : lastPrice,
            markPrice: Number.isFinite(cur.tickers[symbol].markPrice)
              ? cur.tickers[symbol].markPrice
              : lastPrice,
            priceChangePercent: parseFloat(rawTicker.priceChangePercent),
            high24h: parseFloat(rawTicker.highPrice),
            low24h: parseFloat(rawTicker.lowPrice),
            volume24hUsd: parseFloat(rawTicker.quoteVolume),
          },
        },
      }));
    } catch {
      // REST 失败时，3 秒后重试拉取历史 K 线快照
      if (!disposed && !restHistoryLoaded) {
        setTimeout(() => {
          if (!disposed && !restHistoryLoaded) void loadRestSnapshots();
        }, 3000);
      }
    }
  };

  const handleStreamPacket = (raw: string) => {
    if (disposed) return;
    try {
      const packet = JSON.parse(raw) as {
        stream: string;
        data: Record<string, unknown>;
      };
      const { stream, data } = packet;
      if (!stream || !data) return;
      const msgSymbol = parseStreamSymbol(stream);
      if (!msgSymbol) return;
      const cur = useMarketStore.getState();

      if (stream.endsWith('@aggTrade')) {
        const price = parseFloat(data.p as string);
        const qty = parseFloat(data.q as string);
        const prevTicker = cur.tickers[msgSymbol];
        const nextTicker: SymbolTicker = {
          ...prevTicker,
          lastPrice: price,
          markPrice: Number.isFinite(prevTicker.markPrice) ? prevTicker.markPrice : price,
        };

        if (msgSymbol === symbol) {
          const trade: MarketTrade = {
            id: String(data.a),
            price,
            qty,
            time: Number(data.T),
            isBuyerMaker: Boolean(data.m),
          };
          useMarketStore.setState({
            recentTrades: [trade, ...cur.recentTrades].slice(0, 24),
            tickers: {
              ...cur.tickers,
              [msgSymbol]: nextTicker,
            },
          });
        } else {
          useMarketStore.setState({
            tickers: {
              ...cur.tickers,
              [msgSymbol]: nextTicker,
            },
          });
        }
        usePaperStore.getState().onPriceTick(msgSymbol, price);
      } else if (stream.endsWith('@depth10@100ms') && msgSymbol === symbol) {
        const rawBids = (data.b as Array<[string, string]>) || [];
        const rawAsks = (data.a as Array<[string, string]>) || [];
        let bSum = 0;
        const bids: OrderbookLevel[] = rawBids.slice(0, 10).map(([p, q]) => {
          const qty = parseFloat(q);
          bSum = +(bSum + qty).toFixed(3);
          return { price: parseFloat(p), qty, total: bSum };
        });
        let aSum = 0;
        const asks: OrderbookLevel[] = rawAsks.slice(0, 10).map(([p, q]) => {
          const qty = parseFloat(q);
          aSum = +(aSum + qty).toFixed(3);
          return { price: parseFloat(p), qty, total: aSum };
        });
        useMarketStore.setState({ bids, asks });
      } else if (stream.endsWith('@markPrice@1s')) {
        const markPrice = parseFloat(data.p as string);
        const fundingRate = parseFloat(data.r as string);
        const prevTicker = cur.tickers[msgSymbol];
        useMarketStore.setState({
          tickers: {
            ...cur.tickers,
            [msgSymbol]: {
              ...prevTicker,
              markPrice,
              lastPrice: Number.isFinite(prevTicker.lastPrice) ? prevTicker.lastPrice : markPrice,
              fundingRate,
            },
          },
        });
      } else if (stream.endsWith('@kline_1m') && msgSymbol === symbol) {
        const k = data.k as Record<string, string | number>;
        const bar: CandleBar = {
          time: Math.floor(Number(k.t) / 1000),
          open: parseFloat(k.o as string),
          high: parseFloat(k.h as string),
          low: parseFloat(k.l as string),
          close: parseFloat(k.c as string),
          volume: parseFloat(k.v as string),
        };

        if (!restHistoryLoaded && cur.candles.length === 0) {
          useMarketStore.setState((s) => ({
            candles: [bar],
            candlesVersion: s.candlesVersion + 1,
          }));
          return;
        }

        const candles = [...cur.candles];
        const last = candles[candles.length - 1];
        if (last && last.time === bar.time) {
          candles[candles.length - 1] = bar;
        } else if (!last || bar.time > last.time) {
          candles.push(bar);
          if (candles.length > 200) candles.shift();
        }
        useMarketStore.setState({ candles });
      }
    } catch {
      // 忽略单帧解析异常
    }
  };

  const connectPublicWebSocket = () => {
    if (disposed) return;

    const lower = symbol.toLowerCase();
    publicWs = new WebSocket(
      `wss://fstream.binance.com/public/stream?streams=${lower}@depth10@100ms`
    );

    publicWs.onmessage = (event) => handleStreamPacket(event.data as string);
    publicWs.onerror = () => {
      publicWs?.close();
    };
    publicWs.onclose = () => {
      if (disposed) return;
      publicReconnectTimer = setTimeout(() => {
        connectPublicWebSocket();
      }, 2000);
    };
  };

  const connectMarketWebSocket = () => {
    if (disposed) return;

    const lower = symbol.toLowerCase();
    const activeStreams = [`${lower}@aggTrade`, `${lower}@markPrice@1s`, `${lower}@kline_1m`];
    // 同步订阅其余币种的逐笔成交与标记价，确保切币后所有持仓盈亏与止盈止损仍实时更新
    const backgroundStreams = ALL_SYMBOLS.filter((s) => s !== symbol).flatMap((s) => {
      const l = s.toLowerCase();
      return [`${l}@aggTrade`, `${l}@markPrice@1s`];
    });
    const streams = [...activeStreams, ...backgroundStreams].join('/');
    marketWs = new WebSocket(`wss://fstream.binance.com/market/stream?streams=${streams}`);

    marketWs.onopen = () => {
      if (disposed) return;
      useMarketStore.setState({ status: 'binance-live' });
    };

    marketWs.onmessage = (event) => handleStreamPacket(event.data as string);

    marketWs.onerror = () => {
      marketWs?.close();
    };

    marketWs.onclose = () => {
      if (disposed) return;
      useMarketStore.setState({ status: 'reconnecting' });
      marketReconnectTimer = setTimeout(() => {
        connectMarketWebSocket();
      }, 2000);
    };
  };

  void loadRestSnapshots();
  connectPublicWebSocket();
  connectMarketWebSocket();

  return () => {
    disposed = true;
    if (publicReconnectTimer) clearTimeout(publicReconnectTimer);
    if (marketReconnectTimer) clearTimeout(marketReconnectTimer);
    if (publicWs) {
      publicWs.onclose = null;
      publicWs.close();
    }
    if (marketWs) {
      marketWs.onclose = null;
      marketWs.close();
    }
  };
}
